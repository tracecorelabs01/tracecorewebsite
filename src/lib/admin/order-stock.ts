// Order stock helpers shared by the admin order actions and the unpaid-order sweep.
// Kept out of the "use server" file: every export there becomes a public endpoint.

import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, orderEvents, orderItems, products } from "@/db";

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
export type NewEvent = { type: string; message: string };

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function wasRestocked(tx: Tx, orderId: number) {
  const [row] = await tx
    .select({ id: orderEvents.id })
    .from(orderEvents)
    .where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.type, "restock")))
    .limit(1);
  return Boolean(row);
}

/** Put the order's tracked items back in stock. Runs at most once per order — reopening an order doesn't deduct stock again. */
export async function restockItems(tx: Tx, orderId: number): Promise<{ units: number; event?: NewEvent; skipped?: string }> {
  if (await wasRestocked(tx, orderId)) return { units: 0, skipped: "Its items were already restocked earlier." };
  const items = await tx
    .select({ productId: orderItems.productId, name: orderItems.productName, quantity: orderItems.quantity, components: orderItems.components })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
  // What the order took out of stock: a bundle took its items (as they were when ordered), anything else took itself.
  const taken = items.flatMap((i) => (i.components ? i.components.map((c) => ({ productId: c.productId as number | null, name: c.name, quantity: c.quantity * i.quantity })) : [i]));
  const ids = [...new Set(taken.flatMap((t) => (t.productId ? [t.productId] : [])))];
  const tracked = new Set(ids.length ? (await tx.select({ id: products.id }).from(products).where(and(inArray(products.id, ids), eq(products.trackInventory, true)))).map((p) => p.id) : []);
  const lines = taken.filter((t) => t.productId && tracked.has(t.productId));
  if (!lines.length) return { units: 0, skipped: "No tracked items to restock." };

  const perProduct = new Map<number, number>();
  for (const l of lines) perProduct.set(l.productId!, (perProduct.get(l.productId!) ?? 0) + l.quantity);
  for (const [productId, qty] of perProduct) {
    await tx
      .update(products)
      .set({ stockQty: sql`${products.stockQty} + ${qty}` })
      .where(eq(products.id, productId));
  }
  const units = lines.reduce((n, l) => n + l.quantity, 0);
  return { units, event: { type: "restock", message: `Restocked ${plural(units, "unit")}: ${lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")}`.slice(0, 500) } };
}
