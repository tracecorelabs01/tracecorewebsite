import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, isDbConfigured, settings } from "@/db";
import { TAGS } from "@/lib/catalog/server";
import { findPlaceholders } from "@/lib/markdown";

// The store's policies (/legal/[slug]), edited in the admin under Legal pages. Each is a plain-text document saved
// in `settings` as legal:<slug>; until it's saved, the draft below is shown. Payment providers (Razorpay) ask for
// terms, a refund and cancellation policy, a privacy policy and a shipping policy before approving a site.
//
// Format: GitHub-flavoured Markdown (src/components/content/Markdown.tsx): "## " starts a section, "- " a bullet,
// a blank line a new paragraph, **bold**, [text](https://link), tables and > [!NOTE] callouts. Tokens such as
// {{supportEmail}}, {{freeShippingThreshold}}, {{flatShipping}} and {{shippingRate}} are filled in from Settings (src/lib/tokens.ts).

export const LEGAL_DOCS = {
  terms: "Terms of service",
  refunds: "Return, refund & cancellation policy",
  shipping: "Shipping & delivery policy",
  privacy: "Privacy policy",
  affiliate: "Partner program terms",
  warranty: "Warranty policy",
} as const;
export type LegalSlug = keyof typeof LEGAL_DOCS;
export const isLegalSlug = (s: string): s is LegalSlug => Object.hasOwn(LEGAL_DOCS, s);
export const legalKey = (slug: LegalSlug) => `legal:${slug}`;

/**
 * Bracketed text the owner must replace, e.g. "[Registered business name]" or "[your address]", and ___ blanks.
 * Markdown's own brackets (links, [!NOTE] alerts, [ ] task items, [^1] footnotes) don't count. The check itself is
 * findPlaceholders (src/lib/markdown.ts), shared with guides and tested by scripts/self-check.ts.
 */
export const placeholdersIn = findPlaceholders;

const CONTACT = `## Contact

Questions about this policy? Email {{supportEmail}}, use the form on our [support page](/support), or open a ticket in our Discord server. Please include your order number if it's about an order.`;

const AFFILIATE_DRAFT = `## About the program

The TraceCore Lab partner program pays partners for orders they refer. These terms apply to everyone in it, together with our [terms of service](/legal/terms). By applying, you agree to them.

## Joining

You apply by signing in with Discord: your Discord account is your partner login, and it has to stay linked to your partner account. We review every application by hand and may approve or decline it at our discretion. Your partner account is personal: don't share it or let anyone else use your link or code.

## Your link, your code and partner prices

- Your partner portal has your referral link and your partner code. Customers who visit through your link, or type your code at checkout, are referred by you for the referral window shown in your portal. If they later use another partner's link or code, that partner gets the order.
- Customers you refer pay our regular prices less the discount you choose in your portal, up to the limit we set for you. You can't offer a bigger discount than that limit, or any other discount.
- One partner gets each order. Orders you place yourself never earn a commission and don't get partner prices.

## Commissions

- You earn on the products shown in your portal, at the rate shown there: a percentage of the product's price after any discount, or a fixed amount per unit. Shipping, taxes and products not shown in your portal don't earn a commission.
- A commission is pending once the order is paid. It's approved a set number of days after the order is delivered, as shown in your portal, and can then be paid out.
- If an order is cancelled or refunded, its commission is reversed. If it had already been paid out, the amount comes off your next payout.
- We may withhold or reverse commissions on orders that look fraudulent or that break these terms.

## Payouts

- **Store credit:** turn your available balance into a single-use code worth that amount, straight away. It works on one order of at least that value and can't be exchanged for cash.
- **PayPal:** once your available balance reaches the minimum shown in your portal, you can ask for it to be sent to your PayPal account. We send payouts by hand, usually within a few business days.
- You're responsible for any taxes on what you earn.

## How you may promote us

- Be honest and accurate about our products, prices and policies. Don't promise anything we don't, such as different warranty terms or refunds.
- Say clearly that your links and code are affiliate links, as advertising rules require where you and your audience are.
- Our products are sold for education and research. Never present them as cheats, "undetected", or a way to get around anti-cheat systems, and don't promote them in places built for cheating.
- No spam, no fake reviews, no misleading ads, and no paid search ads on our brand name.
- Don't use our name or logo in a way that suggests you are TraceCore Lab or speak for us.

## Ending the partnership

You can leave the program at any time by contacting us. We may suspend or end a partnership at any time, for example if these terms are broken. When a partnership ends, approved commissions are still paid out unless they come from orders that break these terms.

## Changes to these terms

We may update these terms. The latest version is always on this page, and we'll tell active partners about important changes.

${CONTACT}`;

export const LEGAL_DRAFTS: Record<LegalSlug, string> = {
  affiliate: AFFILIATE_DRAFT,
  // The warranty on its own page, so product pages and guides can link it. Returns in the first 48 hours are the refund policy's.
  warranty: `## How long the warranty lasts

Every product from TraceCoreLab has a 3-month warranty, counted from the purchase date on your order.

## What it covers

The warranty covers products that develop a fault in normal use within those 3 months. A warranty claim is a replacement: if the product is defective, we replace it.

In the first 48 hours after delivery our [return policy](/legal/refunds) applies as well: a defective or damaged product can be returned for a refund or a replacement, with an unboxing video of the parcel being opened.

## How to make a claim

1. Contact us within 3 months of the purchase date with your order number and a photo or short description of the problem.
2. We'll help you troubleshoot first. Many problems are a cable, a port or a setting, and our [setup guides](/guides) cover the common ones.
3. If the item is defective or damaged, we'll tell you how to return it. Contact us before sending anything back: parcels sent without asking us may not be accepted.
4. For a confirmed defect or damage, we cover the shipping of the replacement.

## What the warranty doesn't cover

- Damage from accidents, liquid, misuse or physical modification after delivery.
- Claims made more than 3 months after the purchase date.
- Digital items, such as licence keys, once delivered. If one doesn't work as described, we replace it.

Damage that happened in transit isn't a warranty claim: it is handled under our [return policy](/legal/refunds), which asks you to report it within 48 hours of delivery.

## Returns

Returns and refunds are only accepted for defective or damaged products, reported within 48 hours of delivery with an unboxing video. We don't accept returns or give refunds for products that have no fault. Our [return policy](/legal/refunds) has the details. Orders can be cancelled for a full refund before they ship.

${CONTACT}`,
  terms: `## About us

TraceCoreLab ("we", "us") runs the online store at tracecorelab.com. The store is operated by [Registered business name], [Registered business address]. By placing an order or using this site, you agree to these terms.

## Products

We sell PCIe DMA cards, input devices, accessories and related hardware. Every unit is tested in our lab before it ships. We describe products as accurately as we can; small differences from the photos (colour, labels, packaging) can happen and don't affect how the product works.

## Acceptable use

You're responsible for using our products lawfully and in line with the terms of any software, game or service you use them with. We don't support using our products to break those terms, to access systems without permission, or to harm others, and we may refuse or cancel an order we believe is meant for that.

## Prices and payment

- Prices are shown in US dollars. Import duties, taxes and customs fees in your country aren't included and are paid by you.
- Card payments are processed securely by Razorpay. We never see or store your card number.
- An order is confirmed once it's paid. Unpaid orders are released after the reservation time shown at checkout.
- If a product is listed at a clearly wrong price, or turns out to be out of stock, we'll contact you and may cancel the order with a full refund.

## Orders and cancellations

You can cancel an order for a full refund until it ships: contact us with your order number. Once it has shipped, our [return policy](/legal/refunds) applies.

## Shipping

How and when we ship is explained in our [shipping policy](/legal/shipping).

## Warranty

Every product has a 3-month warranty from the purchase date: if a product develops a fault in normal use, we replace it. The warranty doesn't cover damage from accidents, liquid, misuse or physical modification. See our [warranty policy](/legal/warranty) for how to make a claim.

## Returns and refunds

Returns and refunds are only accepted for defective or damaged products, reported within 48 hours of delivery with an unboxing video. We don't accept returns or give refunds for products that have no fault. Our [return policy](/legal/refunds) explains how to ask and when refunds are paid.

## Accounts

You can sign in with a code we email you, or with Discord or Google. Keep access to that email or account secure: anyone who can read it can sign in. We may suspend accounts used for fraud or abuse.

## Limitation of liability

As far as the law allows, our total liability for any order is limited to the amount you paid for it. We aren't liable for indirect or consequential losses, including lost data, lost profits, or the suspension of accounts on third-party services. Nothing in these terms limits rights you have under consumer law that can't be excluded.

## Changes to these terms

We may update these terms from time to time. The version on this page when you place an order applies to that order.

## Governing law

These terms are governed by the laws of [Country and state whose laws apply], and disputes go to its courts.

${CONTACT}`,

  refunds: `## Returns at a glance

Every product we sell is new and is tested in our lab before it ships. Returns and refunds are only accepted for defective or damaged products, and only with video proof: one clear unboxing video of the parcel being opened. You have 48 hours from delivery to tell us. If the product has no fault, we don't accept a return or give a refund.

## Unboxing video (required)

Please record one continuous, clear video while opening the sealed parcel exactly as it was delivered, showing the shipping label and the product being taken out. This protects both you and us.

For any return, refund, replacement, damage or missing-item claim, this unboxing video is mandatory. Without it, we can't approve a return or a refund.

## What can be returned

You can request a return, a refund or a replacement within 48 hours of delivery if the product is:

- damaged, for example in transit, or
- defective: it doesn't work, or doesn't work as described.

If we sent the wrong item, or something is missing from the parcel, tell us the same way, with the unboxing video, and we'll put it right.

The product must come back with all accessories, manuals and its original box, and unused beyond checking that it works.

## What is not returnable

- Products with no defect or damage. We don't accept returns or give refunds for a change of mind, an order placed by mistake, or a product you no longer need. Our support team and [setup guides](/guides) can help with any product question.
- Claims without an unboxing video, or reported more than 48 hours after delivery.
- Minor cosmetic marks that don't affect how the product works.
- Damage that happens after delivery: accidents, liquid, misuse, wrong installation or modification.
- Products with an accessory missing (for example a cable, bracket or adapter), and used consumables.
- Digital items, such as licence keys, can't be returned once delivered. If one doesn't work as described, we replace it.

## How to request a return or replacement

Email {{supportEmail}} within 48 hours of delivery about a defective or damaged product. Include your order number, the product name and the reason, and attach your unboxing video. Items sent back without an approved request are not accepted.

If your request is approved, we'll tell you how to send the item back: we either arrange a courier pickup or ask you to ship it to our returns address. Every returned item is inspected for quality and functionality before a refund, replacement or exchange is decided.

## Refunds and timing

Once the returned item is received and passes inspection, we refund your original payment method, or give you store credit if you prefer.

Refunds are processed within 15 to 30 days of the return or cancellation being approved and are credited to your original payment source. For a parcel that was refused or couldn't be delivered and came back to us, this window begins once the parcel reaches us. How long the refund takes to show in your account depends on your bank or payment provider.

With an approved refund for a defective or damaged product, any delivery charge you paid is refunded too.

## Damages and issues

Please inspect your order on delivery. If the product is damaged or not working, contact us at {{supportEmail}} within 48 hours with your unboxing video and photos, so we can check it and put it right quickly. Claims reported later than that are not accepted as returns.

## Cancelling an order

You can cancel any order before it ships and get a full refund. Contact us with your order number as soon as possible. Once an order has shipped it can't be cancelled, and it can only be returned or refunded if it arrives defective or damaged.

## After the first 48 hours

A fault that shows up after the 48-hour return window is covered by our [3-month warranty](/legal/warranty), which replaces defective products.

## Consumer rights

This policy is in addition to, and does not limit, the rights that consumer protection law gives you.

${CONTACT}`,

  shipping: `## Where we ship

We ship worldwide to the countries listed at checkout.

## When your order ships

Paid orders are tested and usually leave our lab within 1 business day. Orders placed on weekends or public holidays ship the next business day.

## Delivery times

Orders ship by tracked express courier and usually arrive within 3 to 7 business days, depending on the destination. Customs checks can add a few days, and we can't control those delays.

## Shipping costs

Shipping is free on orders over {{freeShippingThreshold}}. Below that, {{shippingRate}} applies. The exact cost is always shown at checkout before you pay.

## Customs and import duties

Orders shipped outside the country we ship from may be charged import duties, taxes or customs fees. These are set by your country, aren't included in our prices, and are paid by you when the parcel arrives.

## Tracking your order

We email you a tracking link as soon as your order ships. You can also follow it in your account, on our [track your order](/track) page, or with /track in our Discord server.

## Address changes

Please check your shipping address at checkout. To change it, contact us before your order ships. We can't redirect a parcel once it's with the courier.

## Lost or damaged parcels

If your parcel arrives damaged, record the unboxing and contact us within 48 hours of delivery: our [return policy](/legal/refunds) covers items damaged in transit. If your tracking hasn't moved for 7 days, contact us and we'll give you the tracking details and invoice you need, and help you file a claim with the courier.

${CONTACT}`,

  privacy: `## Who we are

This policy explains how TraceCoreLab, operated by [Registered business name], [Registered business address], handles your personal information when you use tracecorelab.com or our Discord server.

## What we collect

- **When you order:** your name, email, phone number, shipping address and what you ordered.
- **When you sign in:** we email you a one-time code; we don't use passwords. If you sign in with Discord or Google, we store your Discord user ID and username, or your Google account ID, to recognise you.
- **When you contact us:** what you send us through the contact form, email or a support ticket in our Discord.
- **Technical information:** your IP address, to prevent fraud and limit repeated sign-in attempts.
- **Payments:** card payments are handled by Razorpay. We receive the payment status and a payment reference, never your card number.

## How we use it

- To process, ship and support your orders, and to email you order updates and sign-in codes.
- To run your account, loyalty points and reviews.
- To answer your questions and support tickets.
- To prevent fraud and keep the store secure.
- To send our newsletter, only if you subscribe. You can unsubscribe at any time.

## Who we share it with

We share only what each service needs to do its job:

- Razorpay, to take payments.
- Shipping couriers, to deliver your order.
- Our email provider, to send you emails.
- Our hosting provider, which stores the store's data.
- In our Discord server, the AI assistant sends your ticket messages and questions to our AI provider to write its answers.

We don't sell your information.

## Cookies

We use only the cookies the store needs to work: they keep you signed in. Your cart is saved in your browser. We don't use advertising or analytics cookies.

## How long we keep it

We keep order records for as long as we need them for accounting, tax and warranty purposes. You can ask us to delete your account at any time; we'll keep only what the law requires us to.

## Your rights

You can ask to see the information we hold about you, correct it, or have it deleted. Email us and we'll reply within 30 days.

## Changes to this policy

We may update this policy. The latest version is always on this page.

${CONTACT}`,
};

/** A policy as saved in the admin, or its draft. Cached for the storefront; saving refreshes it. */
export async function getLegalDoc(slug: LegalSlug): Promise<{ body: string; updatedAt: Date | null }> {
  if (!isDbConfigured()) return { body: LEGAL_DRAFTS[slug], updatedAt: null };
  return loadLegalDoc(slug);
}

async function loadLegalDoc(slug: LegalSlug) {
  "use cache";
  cacheTag(TAGS.settings);
  cacheLife("minutes");
  return readLegalDoc(slug);
}

/** Uncached, for the editor. */
export async function readLegalDoc(slug: LegalSlug) {
  const [row] = await getDb().select().from(settings).where(eq(settings.key, legalKey(slug))).limit(1);
  const body = (row?.value as { body?: unknown } | undefined)?.body;
  return { body: typeof body === "string" ? body : LEGAL_DRAFTS[slug], updatedAt: row?.updatedAt ?? null };
}
