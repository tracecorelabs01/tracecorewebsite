"use client";

import { useState } from "react";
import Link from "next/link";
import { money, parseCents } from "@/lib/admin/format";
import { bundleCostLines, COST_KIND_HINTS, costInput, formatCost, parseCost, saleCosts, totalCost, type CostField, type CostValues } from "@/lib/costs";
import { feesTotal, orderFees, type CheckoutFee } from "@/lib/fees";
import { formatWeight, shippingCents, type ShippingSettings } from "@/lib/shipping";
import { cn } from "@/lib/utils";
import { Field, Input } from "./forms";
import { Card } from "./ui";

export type ProductCostSetup = {
  fields: CostField[];
  /** This product's own values (none for a new product). */
  values: CostValues;
  /** Store shipping and checkout fees, to work out what a customer pays for one of these on its own. */
  shipping: ShippingSettings;
  fees: CheckoutFee[];
};

type Props = ProductCostSetup & {
  price: string;
  /** The packed weight as it stands on the form: shipping by weight is charged on it. */
  weightGrams: number;
  /** For a bundle: its items, each with its own costs. A bundle costs what they cost, so it has no cost fields to fill in. */
  parts?: { quantity: number; priceCents: number; costs: CostValues }[];
};

/** The product's costs (Expenses > Product costs) and the profit on one sold on its own, worked out as you type. */
export function ProductCosts({ price, weightGrams, parts, fields, values, shipping, fees }: Props) {
  const [inputs, setInputs] = useState<Record<number, string>>(() => Object.fromEntries(fields.map((f) => [f.id, costInput(values[f.id])])));
  const bundle = Boolean(parts?.length);

  if (!fields.length) {
    return (
      <Card title="Costs">
        <p className="text-sm text-muted">
          First add your cost fields (supplier price, postage, payment fee…) once in{" "}
          <Link href="/admin/expenses/costs" className="text-fg underline underline-offset-4 hover:text-amber">
            Expenses → Cost fields
          </Link>
          . They then show up here to fill in, and every order&apos;s profit is worked out from them automatically.
        </p>
      </Card>
    );
  }

  const own: CostValues = {};
  for (const f of fields) {
    const v = parseCost(f.kind, inputs[f.id] ?? "");
    if (v !== null && !Number.isNaN(v)) own[f.id] = v;
  }
  const priceCents = parseCents(price) || 0;
  const shippingCharged = shippingCents(shipping, { subtotalCents: priceCents, weightGrams });
  const feeLines = orderFees(fees, priceCents + shippingCharged);
  const paid = priceCents + shippingCharged + feesTotal(feeLines);
  const lines = bundle ? bundleCostLines(parts!, 1, priceCents).map((l) => ({ values: l.part.costs, qty: l.qty, lineTotalCents: l.lineTotalCents })) : [{ values: own, qty: 1, lineTotalCents: priceCents }];
  const costs = saleCosts(fields, { totalCents: paid, lines });
  const profit = paid - totalCost(costs);

  return (
    <Card
      title="Costs"
      description={
        bundle
          ? "A bundle costs what its items cost, so there is nothing to fill in here: set the costs on each item. The profit below follows the bundle's price and items as you change them."
          : "Fill these in once. Every order of this product then has its costs and profit worked out automatically. Leave one blank to use its default."
      }
    >
      {/* Not drawn for a bundle, so saving leaves any costs it had before it became one untouched. */}
      {!bundle && (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <Field
              key={f.id}
              label={`${f.name} (${f.kind === "percent" ? "%" : "USD"})`}
              name={`cost:${f.id}`}
              hint={`${COST_KIND_HINTS[f.kind]}${f.defaultValue != null ? ` Default: ${formatCost(f.kind, f.defaultValue)}.` : ""}`}
            >
              <Input
                name={`cost:${f.id}`}
                inputMode="decimal"
                value={inputs[f.id] ?? ""}
                onChange={(e) => setInputs({ ...inputs, [f.id]: e.target.value })}
                placeholder={f.defaultValue != null ? costInput(f.defaultValue) : "0.00"}
                autoComplete="off"
                className="tabular-nums"
              />
            </Field>
          ))}
        </div>
      )}
      <div className={cn("rounded-xl border border-line bg-ink-950/60 p-4 text-sm", !bundle && "mt-5")}>
        <p className="mb-3 text-xs text-dim">One of these ordered on its own</p>
        <dl className="space-y-1.5 tabular-nums">
          <Row label="Price" value={money(priceCents)} />
          <Row
            label={!shippingCharged ? "Shipping charged (free over the threshold)" : shipping.shippingTiers.length ? `Shipping charged (${formatWeight(weightGrams)})` : "Shipping charged"}
            value={money(shippingCharged)}
          />
          {feeLines.map((f, i) => (
            <Row key={i} label={`${f.name} charged`} value={money(f.cents)} />
          ))}
          <Row label="Customer pays" value={money(paid)} strong />
          {costs.map((c) => (
            <Row key={c.name} label={c.name} value={`−${money(c.cents)}`} muted />
          ))}
          <div className="border-t border-line pt-2">
            <Row
              label="Profit"
              value={`${money(profit)}${paid > 0 ? ` · ${((profit / paid) * 100).toFixed(1)}%` : ""}`}
              strong
              tone={profit < 0 ? "text-warn" : profit > 0 ? "text-ok" : undefined}
            />
          </div>
        </dl>
      </div>
    </Card>
  );
}

function Row({ label, value, strong, muted, tone }: { label: string; value: string; strong?: boolean; muted?: boolean; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={cn(muted ? "text-dim" : "text-muted")}>{label}</dt>
      <dd className={cn("font-mono", strong && "font-semibold text-fg", muted && "text-muted", tone)}>{value}</dd>
    </div>
  );
}
