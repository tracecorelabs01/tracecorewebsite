"use server";

import { revalidateTag } from "next/cache";
import { and, count, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { categories, customers, discountCodes, getDb, isDbConfigured, messages, orderCosts, orderEvents, orderItems, orders, products, subscribers } from "@/db";
import type { OrderedComponent } from "@/db/schema";
import { costsForSale } from "@/lib/admin/costs";
import { addressSchema, rememberAddress } from "@/lib/address";
import { bundleStock, partsWeightGrams } from "@/lib/bundles";
import { loadBundles } from "@/lib/catalog/bundles";
import { shippingCents } from "@/lib/shipping";
import { shipCountryNames } from "@/lib/countries";
import { currentPartner, getProgram, partnerByCode, partnerPriceMap, partnerTerms, rememberPartner, type Partner } from "@/lib/affiliates";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { getCatalog, getSetupBuilder, getStoreSettings, TAGS } from "@/lib/catalog/server";
import { MAX_QTY } from "@/lib/catalog/types";
import { isCompleteSetup, setupDiscountCode } from "@/lib/setup-builder";
import { sendContactAlert, sendNewsletterWelcome } from "@/lib/emails/account";
import { emailOrder } from "@/lib/emails/orders";
import { feesTotal, orderFees, type FeeLine } from "@/lib/fees";
import { listNames, withProductNames } from "@/lib/loyalty";
import { isRazorpayConfigured, PAID_NOTE } from "@/lib/razorpay";
import { getClientIp } from "@/lib/request";

/* ───────────── shared ───────────── */

const lineSchema = z.object({
  slug: z.string().trim().min(1).max(120),
  option: z.string().trim().max(80).optional(),
  qty: z.number().int().min(1).max(MAX_QTY),
});

type CartInput = z.infer<typeof lineSchema>[];

interface PricedLine {
  productId: number | null;
  slug: string;
  name: string;
  option?: string;
  qty: number;
  unitCents: number;
  lineTotalCents: number;
  /** A bundle's items as ordered (quantities per bundle), each with its own price for sharing out the bundle's costs. */
  components?: (OrderedComponent & { priceCents: number })[];
}

/** Units this order takes out of one product's stock: its own lines plus every bundle holding it. Guarded: never below zero. */
interface StockMove {
  productId: number;
  name: string;
  qty: number;
  guarded: boolean;
}

interface CartIssue {
  slug: string;
  message: string;
  maxQty?: number;
}

interface Discount {
  id: number | null;
  code: string;
  cents: number;
}

type Priced =
  | { ok: true; lines: PricedLine[]; stock: StockMove[]; weightGrams: number; subtotalCents: number; shippingCents: number; discount: Discount | null; fees: FeeLine[]; totalCents: number }
  | { ok: false; error: string; cartIssues?: CartIssue[] };

const now = () => new Date();

function discountError(row: typeof discountCodes.$inferSelect | undefined, subtotalCents: number) {
  if (!row || !row.isActive) return "That code isn't valid.";
  const t = now();
  // Same answer as an unknown code, so scheduled promos can't be discovered early.
  if (row.startsAt && row.startsAt > t) return "That code isn't valid.";
  if (row.endsAt && row.endsAt <= t) return "That code has expired.";
  if (row.maxUses != null && row.usedCount >= row.maxUses) return "That code has been fully redeemed.";
  if (subtotalCents < row.minSubtotalCents) return `That code needs a subtotal of at least $${(row.minSubtotalCents / 100).toFixed(2)}.`;
  return null;
}

/** Re-prices the cart from the database (client prices are never trusted), at the referring partner's prices if any. */
async function priceCart(lines: CartInput, code?: string, partner?: Partner | null): Promise<Priced> {
  const settings = await getStoreSettings();

  if (!isDbConfigured()) {
    // Demo mode: price from the static catalogue so the flow still works.
    const { products: catalog } = await getCatalog();
    const priced: PricedLine[] = [];
    let weightGrams = 0;
    for (const l of lines) {
      const p = catalog.find((c) => c.slug === l.slug);
      if (!p) return { ok: false, error: "Some items are no longer available.", cartIssues: [{ slug: l.slug, message: "No longer available" }] };
      const unitCents = Math.round(p.price * 100);
      priced.push({ productId: null, slug: p.slug, name: p.name, option: l.option, qty: l.qty, unitCents, lineTotalCents: unitCents * l.qty });
      weightGrams += (p.weightGrams ?? 0) * l.qty;
    }
    const subtotalCents = priced.reduce((n, l) => n + l.lineTotalCents, 0);
    const shipping = shippingCents(settings, { subtotalCents, weightGrams });
    if (code) return { ok: false, error: "Discount codes need a connected database." };
    const fees = orderFees(settings.checkoutFees, subtotalCents + shipping);
    return { ok: true, lines: priced, stock: [], weightGrams, subtotalCents, shippingCents: shipping, discount: null, fees, totalCents: subtotalCents + shipping + feesTotal(fees) };
  }

  const db = getDb();
  const slugs = [...new Set(lines.map((l) => l.slug))];
  const rows = await db.select().from(products).where(and(inArray(products.slug, slugs), eq(products.status, "active")));
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  // What each bundle in the cart holds: its stock and weight are its items'.
  const bundles = await loadBundles(
    db,
    rows.map((r) => r.id),
  );
  const terms = partner ? await partnerTerms(partner.id, db) : null;
  const unitPrice = (p: (typeof rows)[number]) => {
    const t = terms?.get(p.id);
    return t?.visible ? t.priceCents : p.priceCents;
  };

  // Combine quantities per product for stock checks (same product, different options).
  const wanted = new Map<string, number>();
  for (const l of lines) wanted.set(l.slug, (wanted.get(l.slug) ?? 0) + l.qty);

  const issues: CartIssue[] = [];
  const priced: PricedLine[] = [];
  // Units to take from each counted product, across the whole cart, and the cart lines that take them.
  const takes = new Map<number, StockMove & { stockQty: number; slugs: Set<string> }>();
  let weightGrams = 0;
  for (const l of lines) {
    const p = bySlug.get(l.slug);
    if (!p) {
      issues.push({ slug: l.slug, message: "No longer available" });
      continue;
    }
    const values = p.optionValues ?? [];
    if (p.optionName && values.length && (!l.option || !values.includes(l.option))) {
      issues.push({ slug: l.slug, message: `Choose a ${p.optionName.toLowerCase()}` });
      continue;
    }
    const want = wanted.get(l.slug) ?? 0;
    if (want > MAX_QTY) {
      issues.push({ slug: l.slug, message: `Limit ${MAX_QTY} per order`, maxQty: MAX_QTY });
      continue;
    }
    const parts = bundles.get(p.id);
    // How many can be bought right now (undefined: no limit). A bundle goes by its scarcest item.
    const left = parts ? bundleStock(parts).maxQty : p.trackInventory && !p.allowBackorder ? Math.max(0, p.stockQty) : undefined;
    if (left !== undefined && want > left) {
      issues.push({ slug: l.slug, message: left > 0 ? `Only ${left} left` : "Sold out", maxQty: left });
      continue;
    }
    for (const item of parts ?? [{ ...p, productId: p.id, quantity: 1 }]) {
      if (!item.trackInventory) continue;
      const take = takes.get(item.productId) ?? { productId: item.productId, name: item.name, qty: 0, guarded: !item.allowBackorder, stockQty: item.stockQty, slugs: new Set<string>() };
      take.qty += item.quantity * l.qty;
      take.slugs.add(l.slug);
      takes.set(item.productId, take);
    }
    weightGrams += (parts ? partsWeightGrams(parts) : (p.weightGrams ?? 0)) * l.qty;
    priced.push({
      productId: p.id,
      slug: p.slug,
      name: p.name,
      option: p.optionName && values.length ? l.option : undefined,
      qty: l.qty,
      unitCents: unitPrice(p),
      lineTotalCents: unitPrice(p) * l.qty,
      components: parts?.map((i) => ({ productId: i.productId, name: i.name, option: i.option ?? undefined, quantity: i.quantity, priceCents: i.priceCents })),
    });
  }
  // Each line fits on its own, but a bundle and its items bought alongside it can still want more than there is.
  for (const take of takes.values()) {
    if (!take.guarded || take.qty <= take.stockQty) continue;
    for (const slug of take.slugs) if (!issues.some((i) => i.slug === slug)) issues.push({ slug, message: `Not enough ${take.name} in stock for everything in your cart` });
  }
  if (issues.length) return { ok: false, error: "Some items in your cart need attention.", cartIssues: issues };
  // In id order, so two orders placed at once always lock the same products in the same order.
  const stock: StockMove[] = [...takes.values()].map(({ productId, name, qty, guarded }) => ({ productId, name, qty, guarded })).sort((a, b) => a.productId - b.productId);

  const subtotalCents = priced.reduce((n, l) => n + l.lineTotalCents, 0);
  let discount: Discount | null = null;
  if (code) {
    const [row] = await db.select().from(discountCodes).where(eq(discountCodes.code, code.toUpperCase())).limit(1);
    const err = discountError(row, subtotalCents);
    if (err) return { ok: false, error: err };
    // A code limited to some products only discounts those lines.
    const only = row!.productIds?.length ? new Set(row!.productIds) : null;
    const base = only ? priced.filter((l) => l.productId != null && only.has(l.productId)).reduce((n, l) => n + l.lineTotalCents, 0) : subtotalCents;
    if (only && base === 0) {
      const [{ productNames }] = await withProductNames([row!]);
      return { ok: false, error: productNames.length ? `That code only works on ${listNames(productNames)}. Add it to your cart to use it.` : "That code is for a product that's no longer sold." };
    }
    const cents = row!.kind === "percent" ? Math.round((base * Math.min(100, row!.value)) / 100) : Math.min(row!.value, base);
    discount = { id: row!.id, code: row!.code, cents };
  } else if (settings.setupDiscountPercent > 0) {
    // No code: a complete setup (a product from each category the Setup Builder requires) gets the automatic setup discount.
    const categoryIds = [...new Set(rows.map((r) => r.categoryId).filter((id): id is number => id != null))];
    const [cats, builder] = await Promise.all([
      categoryIds.length ? db.select({ slug: categories.slug }).from(categories).where(inArray(categories.id, categoryIds)) : [],
      getSetupBuilder(),
    ]);
    if (isCompleteSetup(cats.map((c) => c.slug), builder.discountCategories)) {
      discount = { id: null, code: setupDiscountCode(settings.setupDiscountPercent), cents: Math.round((subtotalCents * settings.setupDiscountPercent) / 100) };
    }
  }
  const shipping = shippingCents(settings, { subtotalCents, weightGrams });
  // Checkout fees (Settings) on the items after discounts plus shipping.
  const beforeFees = Math.max(0, subtotalCents - (discount?.cents ?? 0)) + shipping;
  const fees = orderFees(settings.checkoutFees, beforeFees);
  return { ok: true, lines: priced, stock, weightGrams, subtotalCents, shippingCents: shipping, discount, fees, totalCents: beforeFees + feesTotal(fees) };
}

/* ───────────── discount preview ───────────── */

export type CodePreview =
  | { ok: true; code: string; discountCents: number }
  /** A partner's code: their prices from now on, no discount. */
  | { ok: true; partner: { prices: Record<string, number> } }
  | { ok: false; error: string };

export async function previewDiscount(code: string, lines: CartInput): Promise<CodePreview> {
  const parsedCode = z.string().trim().min(2).max(40).safeParse(code);
  const parsedLines = z.array(lineSchema).min(1).max(50).safeParse(lines);
  if (!parsedCode.success || !parsedLines.success) return { ok: false, error: "Enter a valid code." };
  const me = await getCurrentCustomer();
  const partner = await partnerByCode(parsedCode.data);
  if (partner) {
    if (me && me.email.toLowerCase() === partner.email.toLowerCase()) return { ok: false, error: "That's your own partner code: it doesn't apply to your orders." };
    await rememberPartner(partner.id, "code", (await getProgram()).cookieDays);
    return { ok: true, partner: { prices: await partnerPriceMap(partner.id) } };
  }
  const priced = await priceCart(parsedLines.data, parsedCode.data, await currentPartner({ buyerEmail: me?.email }));
  if (!priced.ok) return { ok: false, error: priced.error };
  return { ok: true, code: priced.discount!.code, discountCents: priced.discount!.cents };
}

/**
 * What this cart costs with no code: its shipping (by weight when tiers are set, so only the server can say) and the
 * automatic setup discount it earns, if any. Null when the cart can't be priced (an item sold out or was removed).
 */
export async function quoteCart(lines: CartInput): Promise<{ shippingCents: number; discount: { code: string; cents: number } | null } | null> {
  const parsed = z.array(lineSchema).min(1).max(50).safeParse(lines);
  if (!parsed.success) return null;
  const me = await getCurrentCustomer();
  const priced = await priceCart(parsed.data, undefined, await currentPartner({ buyerEmail: me?.email }));
  if (!priced.ok) return null;
  return { shippingCents: priced.shippingCents, discount: priced.discount ? { code: priced.discount.code, cents: priced.discount.cents } : null };
}

/** The automatic setup discount this cart earns, or null. The cart drawer shows it. */
export async function previewSetupDiscount(lines: CartInput): Promise<{ code: string; cents: number } | null> {
  return (await quoteCart(lines))?.discount ?? null;
}

/* ───────────── place order ───────────── */

const orderSchema = addressSchema.extend({
  email: z.email("Enter a valid email").max(191),
  // The courier needs it to arrange delivery and clear customs.
  phone: z
    .string()
    .trim()
    .max(40)
    .refine((v) => (v.match(/\d/g)?.length ?? 0) >= 6, "Enter a phone number the courier can reach you on"),
  paymentMethod: z.enum(["card", "paypal", "crypto"]),
  discountCode: z.string().trim().max(40).optional(),
  // A partner's code applied at checkout (kept apart from discountCode, which is a discount code). The server re-resolves
  // the partner from it so a referral is credited even if the referral cookie didn't stick.
  partnerCode: z.string().trim().max(40).optional(),
  note: z.string().trim().max(1000).optional(),
  company: z.string().max(0).optional(), // honeypot — must stay empty
  // "Create an account and continue" at checkout. Guests (false) never get an account; they track orders with an email code.
  createAccount: z.boolean().optional(),
  lines: z.array(lineSchema).min(1, "Your cart is empty").max(50),
});

export type PlaceOrderInput = z.input<typeof orderSchema>;

export type PlaceOrderResult =
  | {
      ok: true;
      order: {
        number: string;
        email: string;
        lines: { name: string; option?: string; qty: number; lineTotalCents: number }[];
        subtotalCents: number;
        discountCents: number;
        shippingCents: number;
        fees: FeeLine[];
        totalCents: number;
        note: string;
        demo: boolean;
        /** Card through Razorpay: checkout opens payment next, and `note` is what shows once it's paid. */
        payOnline: boolean;
        /** The email has an account (just created, or already open); otherwise it's a guest order. */
        account: boolean;
      };
    }
  | { ok: false; error: string; fieldErrors?: Record<string, string>; cartIssues?: CartIssue[] };

class CheckoutError extends Error {}

function orderNumber() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return "TCL-" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export async function placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      fieldErrors[key] ??= issue.message;
    }
    return { ok: false, error: fieldErrors.lines ?? "Please check the highlighted fields.", fieldErrors };
  }
  const data = parsed.data;
  const settings = await getStoreSettings();
  // Only countries the store ships to (Settings > countries we don't ship to; embargoed ones by default).
  if (!shipCountryNames(settings.shipExcluded).includes(data.country)) {
    return { ok: false, error: "We can't ship to that country. Please choose another.", fieldErrors: { country: "We don't ship to this country." } };
  }
  if (data.paymentMethod !== "card" && !settings.manualPayments[data.paymentMethod]) {
    return { ok: false, error: "That payment method isn't available any more. Please choose another." };
  }
  // The partner who referred the buyer (never the buyer themselves): their prices, and the order is theirs. The code
  // typed at checkout wins over the referral cookie, so a partner code always credits the right partner.
  const partner = await currentPartner({ code: data.partnerCode, buyerEmail: data.email });
  const priced = await priceCart(data.lines, data.discountCode || undefined, partner);
  if (!priced.ok) return { ok: false, error: priced.error, cartIssues: priced.cartIssues };

  const summary = {
    lines: priced.lines.map((l) => ({ name: l.name, option: l.option, qty: l.qty, lineTotalCents: l.lineTotalCents })),
    subtotalCents: priced.subtotalCents,
    discountCents: priced.discount?.cents ?? 0,
    shippingCents: priced.shippingCents,
    fees: priced.fees,
    totalCents: priced.totalCents,
  };

  if (!isDbConfigured()) {
    return { ok: true, order: { number: orderNumber().replace("TCL", "DEMO"), email: data.email, ...summary, note: settings.orderNote, demo: true, payOnline: false, account: false } };
  }

  const db = getDb();
  const ip = await getClientIp();
  const [recent] = await db
    .select({ n: count() })
    .from(orders)
    .where(and(eq(orders.ip, ip), gt(orders.createdAt, sql`UTC_TIMESTAMP() - INTERVAL 1 HOUR`)));
  if ((recent?.n ?? 0) >= 10) return { ok: false, error: "Too many orders from your network. Please try again later or contact support." };

  const email = data.email.toLowerCase();
  const me = await getCurrentCustomer();
  let number = "";
  let placedId = 0;
  let account = false;
  // The account whose address book keeps this address (0: none).
  let rememberFor = 0;
  try {
    await db.transaction(async (tx) => {
      // A bundle takes its items out of stock: it has none of its own.
      for (const move of priced.stock) {
        const [res] = await tx
          .update(products)
          .set({ stockQty: sql`${products.stockQty} - ${move.qty}` })
          .where(move.guarded ? and(eq(products.id, move.productId), gte(products.stockQty, move.qty)) : eq(products.id, move.productId));
        if (move.guarded && res.affectedRows === 0) throw new CheckoutError(`${move.name} just sold out. Please update your cart.`);
      }

      if (priced.discount?.id) {
        const [res] = await tx
          .update(discountCodes)
          .set({ usedCount: sql`${discountCodes.usedCount} + 1` })
          .where(and(eq(discountCodes.id, priced.discount.id), or(isNull(discountCodes.maxUses), lt(discountCodes.usedCount, discountCodes.maxUses))));
        if (res.affectedRows === 0) throw new CheckoutError("That discount code was just fully redeemed.");
      }

      const [existing] = await tx
        .select({
          id: customers.id,
          firstName: customers.firstName,
          lastName: customers.lastName,
          phone: customers.phone,
          country: customers.country,
          accountCreatedAt: customers.accountCreatedAt,
          discordId: customers.discordId,
          discordUsername: customers.discordUsername,
        })
        .from(customers)
        .where(eq(customers.email, email))
        .limit(1);
      let customerId: number;
      const profile = { firstName: data.firstName, lastName: data.lastName, phone: data.phone || null, country: data.country, lastOrderAt: now() };
      // Signing in still needs a code sent to this email, so an account opened here is only usable by its owner.
      const opened = data.createAccount ? { accountCreatedAt: existing?.accountCreatedAt ?? now() } : {};
      account = Boolean(data.createAccount || existing?.accountCreatedAt);
      if (existing) {
        customerId = existing.id;
        // Anyone can check out with any email, so only fill in blanks: never overwrite a customer's details.
        await tx
          .update(customers)
          .set({
            firstName: existing.firstName || profile.firstName,
            lastName: existing.lastName || profile.lastName,
            phone: existing.phone || profile.phone,
            country: existing.country || profile.country,
            lastOrderAt: profile.lastOrderAt,
            ordersCount: sql`${customers.ordersCount} + 1`,
            ...opened,
          })
          .where(eq(customers.id, customerId));
      } else {
        [{ id: customerId }] = await tx.insert(customers).values({ email, ...profile, ordersCount: 1, ...opened }).$returningId();
      }
      // Only the account's own order (signed in) or an account this checkout opens: typing someone else's email at
      // checkout mustn't add addresses to their account.
      if (me?.id === customerId || (data.createAccount && !existing?.accountCreatedAt)) rememberFor = customerId;

      let orderId = 0;
      for (let attempt = 0; attempt < 5 && !orderId; attempt++) {
        number = orderNumber();
        const [dupe] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.number, number)).limit(1);
        if (dupe) continue;
        [{ id: orderId }] = await tx
          .insert(orders)
          .values({
            number,
            customerId,
            paymentMethod: data.paymentMethod,
            email,
            phone: data.phone || null,
            firstName: data.firstName,
            lastName: data.lastName,
            address1: data.address1,
            address2: data.address2 || null,
            city: data.city,
            region: data.region || null,
            postalCode: data.postalCode,
            country: data.country,
            subtotalCents: summary.subtotalCents,
            shippingCents: summary.shippingCents,
            weightGrams: priced.weightGrams,
            discountCents: summary.discountCents,
            fees: summary.fees.length ? summary.fees : null,
            totalCents: summary.totalCents,
            discountCode: priced.discount?.code ?? null,
            customerNote: data.note || null,
            ip,
            affiliateId: partner?.id ?? null,
            affiliateSource: partner?.source ?? null,
            discordId: existing?.discordId ?? null,
            discordUsername: existing?.discordUsername ?? null,
          })
          .$returningId();
      }
      if (!orderId) throw new CheckoutError("Couldn't create your order. Please try again.");
      placedId = orderId;

      await tx.insert(orderItems).values(
        priced.lines.map((l) => ({
          orderId,
          productId: l.productId,
          productSlug: l.slug,
          productName: l.name,
          optionValue: l.option ?? null,
          unitPriceCents: l.unitCents,
          quantity: l.qty,
          lineTotalCents: l.lineTotalCents,
          components: l.components?.map((c) => ({ productId: c.productId, name: c.name, option: c.option, quantity: c.quantity })) ?? null,
        })),
      );
      await tx.insert(orderEvents).values({ orderId, type: "created", message: `Order placed at checkout · ${data.paymentMethod}` });
    });
  } catch (err) {
    if (err instanceof CheckoutError) return { ok: false, error: err.message };
    console.error("[checkout] order failed", err);
    return { ok: false, error: "Something went wrong placing your order. You haven't been charged — please try again." };
  }

  // Stock changed: refresh the storefront catalogue in the background.
  revalidateTag(TAGS.catalog, "max");
  // What the sale cost (Expenses > Product costs), kept so later cost changes don't rewrite its profit. The order
  // stands without it: reports then use the products' current costs.
  await costsForSale({ totalCents: summary.totalCents, lines: priced.lines })
    .then((costs) => costs && getDb().insert(orderCosts).values({ orderId: placedId, costs }))
    .catch((err) => console.error("[checkout] recording the order's costs failed", err));
  // Kept for next time; the order stands even if this fails.
  if (rememberFor) await rememberAddress(rememberFor, addressSchema.parse(data)).catch((err) => console.error("[checkout] saving the address failed", err));
  // Card orders paid online are confirmed by email once the payment is in (src/lib/razorpay.ts).
  const payOnline = data.paymentMethod === "card" && isRazorpayConfigured();
  if (!payOnline) await emailOrder(placedId, "received", { note: settings.orderNote });

  return { ok: true, order: { number, email, ...summary, note: payOnline ? PAID_NOTE : settings.orderNote, demo: false, payOnline, account } };
}

/* ───────────── newsletter ───────────── */

export type FormState = { ok: boolean; message: string } | null;

export async function subscribe(_prev: FormState, formData: FormData): Promise<FormState> {
  if (formData.get("company")) return { ok: true, message: "You're on the list." };
  const parsed = z.email().max(191).safeParse(String(formData.get("email") ?? "").trim().toLowerCase());
  if (!parsed.success) return { ok: false, message: "Enter a valid email address." };
  if (isDbConfigured()) {
    try {
      await getDb().insert(subscribers).values({ email: parsed.data, source: "footer" });
      await sendNewsletterWelcome(parsed.data);
    } catch (err) {
      const dup = (err as { cause?: { code?: string }; code?: string }).cause?.code ?? (err as { code?: string }).code;
      if (dup !== "ER_DUP_ENTRY") {
        console.error("[subscribe]", err);
        return { ok: false, message: "Couldn't subscribe right now. Please try again." };
      }
    }
  }
  return { ok: true, message: "You're on the list. We'll only email for drops and restocks." };
}

/* ───────────── contact form ───────────── */

const messageSchema = z.object({
  name: z.string().trim().min(1, "Required").max(120),
  email: z.email("Enter a valid email").max(191),
  order: z.string().trim().max(40).optional(),
  topic: z.string().trim().min(1).max(60),
  message: z.string().trim().min(10, "Tell us a little more (10+ characters)").max(5000),
});

export async function sendMessage(_prev: FormState, formData: FormData): Promise<FormState> {
  if (formData.get("company")) return { ok: true, message: "Message sent." };
  const parsed = messageSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Please check the form." };
  if (isDbConfigured()) {
    const db = getDb();
    const ip = await getClientIp();
    const [recent] = await db
      .select({ n: count() })
      .from(messages)
      .where(and(eq(messages.ip, ip), gt(messages.createdAt, sql`UTC_TIMESTAMP() - INTERVAL 1 HOUR`)));
    if ((recent?.n ?? 0) >= 5) return { ok: false, message: "You've sent several messages recently — we'll get back to you soon." };
    const d = parsed.data;
    const [{ id }] = await db.insert(messages).values({ name: d.name, email: d.email.toLowerCase(), orderNumber: d.order || null, topic: d.topic, body: d.message, ip }).$returningId();
    await sendContactAlert({ id, name: d.name, email: d.email.toLowerCase(), topic: d.topic, body: d.message, orderNumber: d.order || null });
  }
  return { ok: true, message: "Message sent." };
}
