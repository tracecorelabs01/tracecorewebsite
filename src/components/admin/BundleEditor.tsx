"use client";

import Link from "next/link";
import { Trash2 } from "lucide-react";
import { money, parseCents } from "@/lib/admin/format";
import type { BundleChoice } from "@/lib/admin/products";
import { bundleStock, partsPriceCents, partsWeightGrams } from "@/lib/bundles";
import { formatWeight } from "@/lib/shipping";
import { cn } from "@/lib/utils";
import { Input, Select, useActionForm } from "./forms";
import { buttonClass, Card } from "./ui";

/** One product in the bundle, as the form sends it ("bundleItems", JSON). */
export type BundleRow = { productId: number; quantity: number; option: string | null };

/** How one item's own stock reads next to it. */
function stockNote(p: BundleChoice) {
  if (!p.trackInventory) return "Stock not counted";
  if (p.stockQty <= 0) return p.allowBackorder ? "On pre-order" : "Out of stock";
  return `${p.stockQty} in stock`;
}

/**
 * What a bundle holds: products picked from the catalogue, each with a quantity. Everything below the list is worked
 * out from the items as they are right now: what they cost bought one by one against the bundle's price, how many
 * bundles their stock can make, and the bundle's weight.
 */
export function BundleEditor({
  choices,
  items,
  onChange,
  price,
  onPrice,
  inBundles,
}: {
  choices: BundleChoice[];
  items: BundleRow[];
  onChange: (items: BundleRow[]) => void;
  /** The bundle's price as typed on the form, and its setter: it can be changed here next to the items' total. */
  price: string;
  onPrice: (price: string) => void;
  /** Bundles this product is an item of. A product in a bundle can't be a bundle itself. */
  inBundles: { id: number; name: string }[];
}) {
  const { state } = useActionForm();
  const error = state?.fieldErrors?.bundleItems;
  const byId = new Map(choices.map((c) => [c.id, c]));
  const rows = items.flatMap((item) => {
    const product = byId.get(item.productId);
    return product ? [{ ...item, product }] : [];
  });
  const unused = choices.filter((c) => !items.some((i) => i.productId === c.id));
  const edit = (productId: number, change: Partial<BundleRow>) => onChange(items.map((i) => (i.productId === productId ? { ...i, ...change } : i)));

  if (inBundles.length) {
    return (
      <Card title="Bundle">
        <input type="hidden" name="bundleItems" value="[]" />
        <p className="text-sm text-muted">
          This product is an item of{" "}
          {inBundles.map((b, i) => (
            <span key={b.id}>
              {i > 0 && ", "}
              <Link href={`/admin/products/${b.id}#bundle`} className="text-fg underline underline-offset-4 hover:text-amber">
                {b.name}
              </Link>
            </span>
          ))}
          , so it can&apos;t be a bundle itself. Orders of {inBundles.length === 1 ? "that bundle" : "those bundles"} take this product out of stock.
        </p>
      </Card>
    );
  }

  const parts = rows.map((r) => ({ ...r.product, quantity: r.quantity }));
  const separately = partsPriceCents(parts);
  const priceCents = parseCents(price) || 0;
  const saving = separately - priceCents;
  const stock = bundleStock(parts);
  // The item the bundle runs out of first.
  const scarcest = rows.filter((r) => r.product.trackInventory && !r.product.allowBackorder).sort((a, b) => Math.floor(a.product.stockQty / a.quantity) - Math.floor(b.product.stockQty / b.quantity))[0];
  const unweighed = rows.filter((r) => r.product.weightGrams == null).length;

  return (
    <div className="space-y-4">
      <Card
        title="Products in this bundle"
        description="Add any products to sell them together at one price. A bundle has no stock of its own: it is in stock while every product in it is, and each order of it takes those products out of stock. Customers buy it as listed; the Setup Builder, where they put their own set together, is separate."
      >
        <input type="hidden" name="bundleItems" value={JSON.stringify(items)} />
        {rows.length === 0 ? (
          <p className="text-sm text-dim">Not a bundle yet. Add the first product below.</p>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {rows.map(({ product: p, quantity, option }) => (
              <li key={p.id} data-bundle-item className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-center">
                <div className="min-w-0">
                  <Link href={`/admin/products/${p.id}`} target="_blank" className="font-medium text-fg hover:text-amber">
                    {p.name}
                  </Link>
                  <p className="mt-0.5 text-xs text-dim">
                    {money(p.priceCents)} each · {stockNote(p)} · {p.weightGrams == null ? "no weight set" : formatWeight(p.weightGrams)}
                    {p.status !== "active" && ` · ${p.status}`}
                  </p>
                  {p.optionName && p.optionValues.length > 0 && (
                    <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                      {p.optionName}
                      <Select value={option ?? ""} onChange={(e) => edit(p.id, { option: e.target.value || null })} aria-label={`${p.optionName} of ${p.name}`} className="h-8 w-auto text-xs">
                        <option value="">Not fixed</option>
                        {p.optionValues.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs text-muted">
                  Qty
                  <Input
                    type="number"
                    min={1}
                    max={99}
                    value={quantity}
                    onChange={(e) => edit(p.id, { quantity: Math.max(1, Math.min(99, Math.trunc(Number(e.target.value)) || 1)) })}
                    aria-label={`Quantity of ${p.name}`}
                    className="h-8 w-16 text-xs tabular-nums"
                  />
                </label>
                <span className="font-mono text-sm tabular-nums text-fg/90 sm:w-24 sm:text-right">{money(p.priceCents * quantity)}</span>
                <button type="button" onClick={() => onChange(items.filter((i) => i.productId !== p.id))} aria-label={`Remove ${p.name}`} className={buttonClass("danger", "sm")}>
                  <Trash2 className="size-3.5" /> Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {unused.length > 0 && items.length < 20 && (
          <Select
            value=""
            onChange={(e) => {
              const product = byId.get(Number(e.target.value));
              if (product) onChange([...items, { productId: product.id, quantity: 1, option: null }]);
            }}
            aria-label="Add a product to the bundle"
            className="mt-3"
          >
            <option value="">Add a product…</option>
            {unused.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {money(c.priceCents)}
                {c.status !== "active" ? ` (${c.status})` : ""}
              </option>
            ))}
          </Select>
        )}
        {error && (
          <p data-field-error className="mt-3 text-sm text-[#ff6b5e]" role="alert">
            {error}
          </p>
        )}
      </Card>

      {rows.length > 0 && (
        <Card title="Bundle price" description="Worked out from the products above as they are right now.">
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted">These products bought one by one</dt>
              <dd data-bundle-separately className="font-mono tabular-nums text-fg">
                {money(separately)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted">
                <label htmlFor="bundle-price">Bundle price (USD)</label>
              </dt>
              <dd>
                {/* The same price as on the Details tab: no name here, so it is sent once. */}
                <Input id="bundle-price" inputMode="decimal" value={price} onChange={(e) => onPrice(e.target.value)} placeholder="0.00" autoComplete="off" className="h-9 w-32 text-right font-mono tabular-nums" />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-t border-line pt-3">
              <dt className="font-medium text-fg">{saving >= 0 ? "Customers save" : "Costs more than buying one by one"}</dt>
              <dd data-bundle-saving className={cn("font-mono text-base font-semibold tabular-nums", saving > 0 ? "text-ok" : "text-warn")}>
                {money(Math.abs(saving))}
                {separately > 0 && <span className="ml-2 text-xs font-normal text-dim">{Math.round((Math.abs(saving) / separately) * 1000) / 10}%</span>}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-dim">
            {saving > 0
              ? "The store shows the one-by-one total crossed out next to the bundle price, with the saving. It follows the products' prices if they change."
              : "Set the bundle price below the one-by-one total to give a bundle discount. The store only shows a saving when there is one."}
          </p>
          <dl className="mt-4 grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-dim">Can be sold right now</dt>
              <dd data-bundle-stock className={cn("mt-0.5", stock.status === "sold-out" ? "text-[#ff6b5e]" : "text-fg")}>
                {stock.maxQty === undefined ? "No limit" : stock.maxQty === 0 ? "None" : stock.maxQty}
                {scarcest && <span className="text-dim"> · limited by {scarcest.product.name}</span>}
                {stock.status === "preorder" && <span className="text-dim"> · some of it on pre-order</span>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-dim">Packed weight</dt>
              <dd className="mt-0.5 text-fg">
                {formatWeight(partsWeightGrams(parts))}
                {unweighed > 0 && <span className="text-warn"> · {unweighed === rows.length ? "no product has a weight yet" : `${unweighed} product${unweighed === 1 ? " has" : "s have"} no weight yet`}</span>}
              </dd>
            </div>
          </dl>
        </Card>
      )}
    </div>
  );
}
