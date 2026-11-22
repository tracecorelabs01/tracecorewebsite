// What an order pays for shipping (Settings > Shipping): free from a subtotal up, otherwise by the parcel's weight
// when weight tiers are set, or the flat rate when they aren't. Checkout, the product pages, structured data and the
// admin's previews all price with this, so they always agree. No zod or server code here: client components import it.

import { formatPrice } from "@/lib/utils";

/** Parcels up to this weight cost this much (dollars, like the flat rate). */
export type ShippingTier = { upToGrams: number; price: number };

export const MAX_SHIPPING_TIERS = 12;

export type ShippingSettings = { freeShippingThreshold: number; flatShipping: number; shippingTiers: ShippingTier[] };

/** "500 g", "1 kg", "1.25 kg". */
export const formatWeight = (grams: number) => (grams < 1000 ? `${grams} g` : `${Number((grams / 1000).toFixed(2))} kg`);

/**
 * How a parcel of `grams` is charged by weight: the lightest tier that holds it. A parcel heavier than the heaviest
 * tier is charged that tier for each full one it fills, plus the tier that holds what is left over. With tiers up to
 * 500 g and up to 1 kg, 1.5 kg is charged as 1 kg + 500 g. A parcel with no weight takes the lightest tier.
 */
export function tieredShipping(tiers: ShippingTier[], grams: number): { cents: number; parts: { tier: ShippingTier; count: number }[] } {
  const sorted = [...tiers].sort((a, b) => a.upToGrams - b.upToGrams);
  const top = sorted.at(-1);
  if (!top) return { cents: 0, parts: [] };
  const weight = Math.max(0, grams);
  const full = weight > top.upToGrams ? Math.floor(weight / top.upToGrams) : 0;
  const rest = weight - full * top.upToGrams;
  const parts = full ? [{ tier: top, count: full }] : [];
  if (rest > 0 || !full) {
    const tier = sorted.find((t) => rest <= t.upToGrams)!;
    const same = parts.find((p) => p.tier === tier);
    if (same) same.count++;
    else parts.push({ tier, count: 1 });
  }
  return { cents: parts.reduce((sum, p) => sum + Math.round(p.tier.price * 100) * p.count, 0), parts };
}

/** Shipping on an order, in cents. */
export function shippingCents(s: ShippingSettings, order: { subtotalCents: number; weightGrams: number }) {
  if (order.subtotalCents >= s.freeShippingThreshold * 100) return 0;
  return s.shippingTiers.length ? tieredShipping(s.shippingTiers, order.weightGrams).cents : Math.round(s.flatShipping * 100);
}

/** What orders below the free-shipping amount pay, for a sentence: "a flat rate of $40" or "a rate based on the parcel's weight, from $12". */
export function shippingRateText(s: ShippingSettings) {
  if (!s.shippingTiers.length) return `a flat rate of ${formatPrice(s.flatShipping)}`;
  return `a rate based on the parcel's weight, from ${formatPrice(Math.min(...s.shippingTiers.map((t) => t.price)))}`;
}
