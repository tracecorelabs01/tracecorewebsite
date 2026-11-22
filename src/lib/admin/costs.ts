import "server-only";
import { asc, eq, inArray, ne } from "drizzle-orm";
import { costFields, getDb, orderCosts, orderItems, productCosts, products } from "@/db";
import { partsWeightGrams } from "@/lib/bundles";
import { loadBundles } from "@/lib/catalog/bundles";
import { getStoreSettings } from "@/lib/catalog/server";
import { bundleCostLines, saleCosts, totalCost, type CostField, type CostLine, type CostValues } from "@/lib/costs";
import { feesTotal, orderFees } from "@/lib/fees";
import { shippingCents, type ShippingSettings } from "@/lib/shipping";

export function listCostFields(): Promise<CostField[]> {
  return getDb().select({ id: costFields.id, name: costFields.name, kind: costFields.kind, defaultValue: costFields.defaultValue }).from(costFields).orderBy(asc(costFields.id));
}

/** Each product's own cost values, by product id: all products, or only the given ones. */
export async function productCostValues(productIds?: number[]) {
  const map = new Map<number, CostValues>();
  if (productIds && !productIds.length) return map;
  const rows = await getDb()
    .select()
    .from(productCosts)
    .where(productIds ? inArray(productCosts.productId, productIds) : undefined);
  for (const r of rows) map.set(r.productId, { ...map.get(r.productId), [r.costFieldId]: r.value });
  return map;
}

/** What checkout adds to the items: how shipping is charged (src/lib/shipping.ts) and the checkout fees. */
export async function checkoutCharges() {
  const s = await getStoreSettings();
  const shipping: ShippingSettings = { freeShippingThreshold: s.freeShippingThreshold, flatShipping: s.flatShipping, shippingTiers: s.shippingTiers };
  return { shipping, fees: s.checkoutFees };
}

/** What the product form's Costs card needs: the cost fields, the product's own values and what checkout adds. */
export async function productCostSetup(productId?: number) {
  const [fields, values, charges] = await Promise.all([listCostFields(), productCostValues(productId ? [productId] : []), checkoutCharges()]);
  return { fields, values: (productId && values.get(productId)) || {}, ...charges };
}

/**
 * The Product costs page: the cost fields, how many products set their own value for each, and the profit on one of
 * each product (archived ones left out) ordered on its own.
 */
export async function getCostOverview() {
  const [fields, values, { shipping, fees }, rows, bundles] = await Promise.all([
    listCostFields(),
    productCostValues(),
    checkoutCharges(),
    getDb()
      .select({ id: products.id, name: products.name, status: products.status, priceCents: products.priceCents, weightGrams: products.weightGrams })
      .from(products)
      .where(ne(products.status, "archived"))
      .orderBy(asc(products.sortOrder), asc(products.name)),
    loadBundles(),
  ]);
  const usage = new Map<number, number>();
  for (const own of values.values()) for (const id of Object.keys(own)) usage.set(Number(id), (usage.get(Number(id)) ?? 0) + 1);
  const profits = rows.map((p) => {
    // A bundle weighs and costs what its items do.
    const parts = bundles.get(p.id);
    const weightGrams = parts ? partsWeightGrams(parts) : (p.weightGrams ?? 0);
    const beforeFees = p.priceCents + shippingCents(shipping, { subtotalCents: p.priceCents, weightGrams });
    const paidCents = beforeFees + feesTotal(orderFees(fees, beforeFees));
    const lines = parts ? bundleCostLines(parts, 1, p.priceCents).map((l) => ({ ...l, values: values.get(l.part.productId) })) : [{ values: values.get(p.id), qty: 1, lineTotalCents: p.priceCents }];
    const costCents = totalCost(saleCosts(fields, { totalCents: paidCents, lines }));
    const costsSet = parts ? parts.every((i) => values.has(i.productId)) : values.has(p.id);
    return { id: p.id, name: p.name, status: p.status, priceCents: p.priceCents, paidCents, costCents, profitCents: paidCents - costCents, costsSet };
  });
  return { fields, usage, profits };
}

type SaleLine = { productId: number | null; qty: number; lineTotalCents: number; components?: { productId: number; quantity: number; priceCents: number }[] };

/** What a new order costs, for checkout to record with it. Null while no cost fields are set up. A bundle costs what its items cost. */
export async function costsForSale(sale: { totalCents: number; lines: SaleLine[] }) {
  const fields = await listCostFields();
  if (!fields.length) return null;
  const lines = sale.lines.flatMap((l) =>
    l.components?.length ? bundleCostLines(l.components, l.qty, l.lineTotalCents).map((c) => ({ productId: c.part.productId as number | null, qty: c.qty, lineTotalCents: c.lineTotalCents })) : [{ productId: l.productId, qty: l.qty, lineTotalCents: l.lineTotalCents }],
  );
  const values = await productCostValues(lines.flatMap((l) => (l.productId ? [l.productId] : [])));
  return saleCosts(fields, { totalCents: sale.totalCents, lines: lines.map((l) => ({ ...l, values: l.productId ? values.get(l.productId) : undefined })) });
}

/**
 * The costs of these orders, by order id: what each recorded when it was placed, or for orders placed before costs
 * were set up, what they come to at the products' current costs.
 */
export async function costsOfOrders(orders: { id: number; totalCents: number }[]) {
  const result = new Map<number, CostLine[]>();
  if (!orders.length) return result;
  const db = getDb();
  // ponytail: loads every order in the range in one go; fine for tens of thousands, aggregate in SQL beyond that.
  const recorded = await db
    .select()
    .from(orderCosts)
    .where(
      inArray(
        orderCosts.orderId,
        orders.map((o) => o.id),
      ),
    );
  for (const r of recorded) result.set(r.orderId, r.costs);
  const missing = orders.filter((o) => !result.has(o.id));
  const fields = missing.length ? await listCostFields() : [];
  if (!fields.length) return result;

  const [items, values] = await Promise.all([
    db
      .select({ orderId: orderItems.orderId, productId: orderItems.productId, qty: orderItems.quantity, lineTotalCents: orderItems.lineTotalCents })
      .from(orderItems)
      .where(
        inArray(
          orderItems.orderId,
          missing.map((o) => o.id),
        ),
      ),
    productCostValues(),
  ]);
  const itemsBy = new Map<number, typeof items>();
  for (const i of items) itemsBy.set(i.orderId, [...(itemsBy.get(i.orderId) ?? []), i]);
  for (const o of missing) {
    const lines = (itemsBy.get(o.id) ?? []).map((i) => ({ ...i, values: i.productId ? values.get(i.productId) : undefined }));
    result.set(o.id, saleCosts(fields, { totalCents: o.totalCents, lines }));
  }
  return result;
}

/** One order's costs, and whether it recorded them when placed (if not, they're the products' current costs). */
export async function orderCostsOf(order: { id: number; totalCents: number }) {
  const [costs, recorded] = await Promise.all([costsOfOrders([order]), getDb().select({ id: orderCosts.orderId }).from(orderCosts).where(eq(orderCosts.orderId, order.id)).limit(1)]);
  return { costs: costs.get(order.id) ?? [], recorded: recorded.length > 0 };
}

/** Order costs added up by cost field, largest first. */
export function costsByField(costs: Iterable<CostLine[]>) {
  const by = new Map<string, number>();
  for (const lines of costs) for (const c of lines) by.set(c.name, (by.get(c.name) ?? 0) + c.cents);
  return [...by].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents);
}
