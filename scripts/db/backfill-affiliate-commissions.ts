// Back-fills affiliate commissions for paid orders that have a referring partner but no commission row yet
// (for example, orders placed before every product was in the program by default). Idempotent: it only creates
// commissions that don't exist, and revives reversed ones back to pending, matching syncOrderCommission.
//
//   npm run db:backfill-affiliates      (reads DATABASE_URL from .env.local)

import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { createDb, createPool } from "../../src/db/client";
import { affiliateCommissions, affiliateGroups, affiliateRules, affiliates, orderItems, orders, products, settings } from "../../src/db/schema";
import { resolveTerms, type LevelTerms, type ProgramTerms } from "../../src/lib/affiliate-terms";

const KEY = "affiliate";

async function getProgram(db: ReturnType<typeof createDb>): Promise<ProgramTerms & { enabled: boolean }> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, KEY)).limit(1);
  const value = row?.value && typeof row.value === "object" ? (row.value as Record<string, unknown>) : {};
  return {
    enabled: value.enabled !== false,
    commissionKind: value.commissionKind === "fixed" ? "fixed" : "percent",
    commissionValue: typeof value.commissionValue === "number" ? value.commissionValue : 1000,
    maxDiscount: typeof value.maxDiscount === "number" ? value.maxDiscount : 0,
  };
}

async function defaultGroupId(db: ReturnType<typeof createDb>) {
  const [g] = await db.select({ id: affiliateGroups.id }).from(affiliateGroups).where(eq(affiliateGroups.isDefault, true)).limit(1);
  return g?.id ?? null;
}

/** The partner's commission terms for every active product, mirroring partnerTerms() in src/lib/affiliates.ts. */
async function partnerTerms(db: ReturnType<typeof createDb>, affiliateId: number) {
  const [partner] = await db
    .select({ commissionKind: affiliates.commissionKind, commissionValue: affiliates.commissionValue, maxDiscount: affiliates.maxDiscount, groupId: affiliates.groupId, discount: affiliates.customerDiscount })
    .from(affiliates)
    .where(eq(affiliates.id, affiliateId))
    .limit(1);
  const program = await getProgram(db);
  const groupId = partner?.groupId ?? (await defaultGroupId(db));
  const [group] = groupId
    ? await db.select({ commissionKind: affiliateGroups.commissionKind, commissionValue: affiliateGroups.commissionValue, maxDiscount: affiliateGroups.maxDiscount }).from(affiliateGroups).where(eq(affiliateGroups.id, groupId)).limit(1)
    : [];
  const keys = [`partner:${affiliateId}`, ...(groupId ? [`group:${groupId}`] : []), "program"];
  const generals: (LevelTerms | null | undefined)[] = [partner, ...(groupId ? [group] : []), undefined];
  const [rows, rules] = await Promise.all([
    db.select({ id: products.id, slug: products.slug, name: products.name, priceCents: products.priceCents }).from(products).where(eq(products.status, "active")).orderBy(products.sortOrder, products.name),
    db.select().from(affiliateRules).where(inArray(affiliateRules.scope, keys)),
  ]);
  const byLevel = keys.map((key) => new Map(rules.filter((r) => r.scope === key).map((r) => [r.productId, r])));
  const discount = partner?.discount ?? null;
  return new Map(rows.map((p) => [p.id, resolveTerms(p, byLevel.map((rulesMap, i) => ({ rule: rulesMap.get(p.id), general: generals[i] })), program, discount)]));
}

function commissionLines(items: { productId: number | null; name: string; qty: number; lineCents: number }[], subtotalCents: number, discountCents: number, terms: Map<number, ReturnType<typeof resolveTerms>>) {
  return items.flatMap((i) => {
    const t = i.productId != null ? terms.get(i.productId) : undefined;
    if (!t?.visible) return [];
    const baseCents = Math.max(0, i.lineCents - (subtotalCents > 0 ? Math.round((discountCents * i.lineCents) / subtotalCents) : 0));
    const cents = t.commission.kind === "percent" ? Math.round((baseCents * t.commission.value) / 10_000) : Math.min(t.commission.value * i.qty, baseCents);
    return cents > 0 ? [{ productId: i.productId, name: i.name, qty: i.qty, baseCents, kind: t.commission.kind, value: t.commission.value, cents }] : [];
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("✗ DATABASE_URL is not set (add it to .env.local).");
    process.exit(1);
  }
  const pool = createPool(url);
  const db = createDb(pool);
  try {
    if (!(await getProgram(db)).enabled) return console.log("Affiliate program is off; nothing to back-fill.");

    // Paid orders with a partner, that are not cancelled or refunded.
    const rows = await db
      .select({ id: orders.id, number: orders.number, affiliateId: orders.affiliateId })
      .from(orders)
      .where(and(eq(orders.paymentStatus, "paid"), ne(orders.status, "cancelled"), ne(orders.status, "refunded"), isNotNull(orders.affiliateId)));

    const missing: { order: (typeof rows)[number]; affiliateId: number; reviving: boolean }[] = [];
    for (const o of rows) {
      if (o.affiliateId == null) continue;
      const existing = await db.select({ id: affiliateCommissions.id, status: affiliateCommissions.status }).from(affiliateCommissions).where(eq(affiliateCommissions.orderId, o.id)).limit(1);
      if (existing.length && existing[0].status !== "reversed") continue;
      missing.push({ order: o, affiliateId: o.affiliateId, reviving: existing.length > 0 });
    }

    const cache = new Map<number, Map<number, ReturnType<typeof resolveTerms>>>();
    const termsFor = async (affiliateId: number) => {
      if (!cache.has(affiliateId)) cache.set(affiliateId, await partnerTerms(db, affiliateId));
      return cache.get(affiliateId)!;
    };

    let created = 0;
    let revived = 0;
    for (const { order, affiliateId, reviving } of missing) {
      const partnerTermsMap = await termsFor(affiliateId);
      const [o, items] = await Promise.all([
        db.select({ number: orders.number, subtotalCents: orders.subtotalCents, discountCents: orders.discountCents }).from(orders).where(eq(orders.id, order.id)).limit(1),
        db.select({ productId: orderItems.productId, name: orderItems.productName, qty: orderItems.quantity, lineCents: orderItems.lineTotalCents }).from(orderItems).where(eq(orderItems.orderId, order.id)),
      ]);
      const lines = commissionLines(items, o[0]?.subtotalCents ?? 0, o[0]?.discountCents ?? 0, partnerTermsMap);
      const amountCents = lines.reduce((n, l) => n + l.cents, 0);
      if (amountCents <= 0) continue;
      if (reviving) {
        await db.update(affiliateCommissions).set({ status: "pending" as const }).where(eq(affiliateCommissions.orderId, order.id));
        revived++;
      } else {
        await db.insert(affiliateCommissions).values({ affiliateId, orderId: order.id, amountCents, lines, note: `Order ${o[0]?.number ?? order.number}` });
        created++;
      }
    }

    console.log(`✓ Back-fill complete: ${created} commission(s) created, ${revived} reversed commission(s) revived, out of ${missing.length} order(s) to fix.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("✗ Back-fill failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
