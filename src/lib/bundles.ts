// Bundles: a product made of other products (product_bundle_items). A bundle has no stock, weight or costs of its
// own: they all come from its items, so the numbers can never disagree with what is on the shelf. The storefront,
// checkout and the admin all work them out with this. No server code here: the admin's bundle editor imports it.
//
// Not the Setup Builder: that is the customers' configurator (src/lib/setup-builder.ts), with its own questions and
// its own discount. A bundle is a fixed listing the admin makes, and may hold any products.

import type { StockStatus } from "@/lib/catalog/types";

/** One item of a bundle, with what the sums need from its product. */
export type BundlePart = {
  quantity: number;
  priceCents: number;
  weightGrams: number | null;
  trackInventory: boolean;
  allowBackorder: boolean;
  stockQty: number;
  lowStockThreshold: number;
};

/** What the items cost bought one by one. */
export const partsPriceCents = (parts: Pick<BundlePart, "quantity" | "priceCents">[]) => parts.reduce((sum, p) => sum + p.priceCents * p.quantity, 0);

/** The bundle's packed weight: its items' weights added up (an item with no weight set counts as 0). */
export const partsWeightGrams = (parts: Pick<BundlePart, "quantity" | "weightGrams">[]) => parts.reduce((sum, p) => sum + (p.weightGrams ?? 0) * p.quantity, 0);

/**
 * Whether a bundle can be bought, and how many: as many as its scarcest item allows. Items that aren't counted, or
 * that take pre-orders, never limit it. `maxQty` undefined: no limit.
 */
export function bundleStock(parts: BundlePart[]): { status: StockStatus; maxQty?: number } {
  const limits = parts.filter((p) => p.trackInventory && !p.allowBackorder).map((p) => Math.floor(Math.max(0, p.stockQty) / p.quantity));
  const maxQty = limits.length ? Math.min(...limits) : undefined;
  if (maxQty === 0) return { status: "sold-out", maxQty };
  if (parts.some((p) => p.trackInventory && p.allowBackorder && p.stockQty < p.quantity)) return { status: "preorder", maxQty };
  // Low when an item that can run out is low; one on pre-order can't run out.
  if (parts.some((p) => p.trackInventory && !p.allowBackorder && p.stockQty <= p.lowStockThreshold)) return { status: "low-stock", maxQty };
  return { status: "in-stock", maxQty };
}
