import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { getDb, productBundleItems, products } from "@/db";
import type { BundlePart } from "@/lib/bundles";

/** One item of a bundle, with its product as it is now. */
export type BundleItem = BundlePart & {
  productId: number;
  slug: string;
  name: string;
  status: "active" | "draft" | "archived";
  /** Which of the item's options the bundle ships with (null: not fixed). */
  option: string | null;
};

/** What each bundle holds, by bundle id, in the order set in the admin: every bundle, or only those among `bundleIds`. */
export async function loadBundles(db: Pick<ReturnType<typeof getDb>, "select"> = getDb(), bundleIds?: number[]) {
  const bundles = new Map<number, BundleItem[]>();
  if (bundleIds && !bundleIds.length) return bundles;
  const rows = await db
    .select({
      bundleId: productBundleItems.bundleId,
      productId: products.id,
      slug: products.slug,
      name: products.name,
      status: products.status,
      option: productBundleItems.optionValue,
      quantity: productBundleItems.quantity,
      priceCents: products.priceCents,
      weightGrams: products.weightGrams,
      trackInventory: products.trackInventory,
      allowBackorder: products.allowBackorder,
      stockQty: products.stockQty,
      lowStockThreshold: products.lowStockThreshold,
    })
    .from(productBundleItems)
    .innerJoin(products, eq(productBundleItems.productId, products.id))
    .where(bundleIds ? inArray(productBundleItems.bundleId, bundleIds) : undefined)
    .orderBy(asc(productBundleItems.sortOrder), asc(productBundleItems.id));
  for (const { bundleId, ...item } of rows) bundles.set(bundleId, [...(bundles.get(bundleId) ?? []), item]);
  return bundles;
}
