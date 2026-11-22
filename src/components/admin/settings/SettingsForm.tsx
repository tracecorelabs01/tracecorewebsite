"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { MAX_CHECKOUT_FEES, type CheckoutFee } from "@/lib/fees";
import type { StoreSettings } from "@/lib/settings-defaults";
import { formatWeight, MAX_SHIPPING_TIERS, tieredShipping, type ShippingTier } from "@/lib/shipping";
import { ActionForm, Field, FormStatus, Input, Select, SubmitButton, Textarea, Toggle, type ActionState } from "@/components/admin/forms";
import { TabPanel, Tabs } from "@/components/admin/Tabs";
import { buttonClass, Card } from "@/components/admin/ui";
import { cn, formatPrice } from "@/lib/utils";

const LINKS = [
  { key: "discord", label: "Discord invite", placeholder: "https://discord.gg/…" },
  { key: "x", label: "X", placeholder: "https://x.com/…" },
  { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@…" },
  { key: "tiktok", label: "TikTok", placeholder: "https://tiktok.com/@…" },
] as const;

/** Exactly four counters — the homepage grid is laid out for four. */
const STAT_ROWS = 4;

/** The checkout fees, one row each. Rows are numbered in order on the form: checkoutFees.0.name, .kind, .value… */
function FeeRows({ fees }: { fees: CheckoutFee[] }) {
  // Each row keeps an id, so removing one doesn't shuffle what's typed in the others.
  const [rows, setRows] = useState(() => fees.map((fee, id) => ({ id, ...fee, value: String(fee.value) })));
  const nextId = useRef(fees.length);
  return (
    <div className="space-y-3">
      {rows.length === 0 && <p className="text-sm text-dim">No fees. Customers pay for their items and shipping only.</p>}
      {rows.map((row, i) => (
        <div key={row.id} className="grid gap-3 rounded-xl border border-line bg-ink-950/40 p-4 sm:grid-cols-[minmax(0,1fr)_190px_110px_auto] sm:items-start">
          <Field label="Name customers see" name={`checkoutFees.${i}.name`}>
            <Input name={`checkoutFees.${i}.name`} defaultValue={row.name} maxLength={40} placeholder="Handling fee" autoComplete="off" />
          </Field>
          <Field label="Charged as" name={`checkoutFees.${i}.kind`}>
            <Select name={`checkoutFees.${i}.kind`} defaultValue={row.kind}>
              <option value="amount">A set amount (USD)</option>
              <option value="percent">A percent of the order</option>
            </Select>
          </Field>
          <Field label="Value" name={`checkoutFees.${i}.value`}>
            <Input name={`checkoutFees.${i}.value`} defaultValue={row.value} inputMode="decimal" placeholder="2.50" autoComplete="off" className="tabular-nums" />
          </Field>
          <button type="button" onClick={() => setRows(rows.filter((r) => r.id !== row.id))} aria-label={`Remove fee ${i + 1}`} className={cn(buttonClass("danger", "sm"), "sm:mt-7")}>
            <Trash2 className="size-3.5" /> Remove
          </button>
        </div>
      ))}
      {rows.length < MAX_CHECKOUT_FEES && (
        <button type="button" onClick={() => setRows([...rows, { id: nextId.current++, name: "", kind: "amount", value: "" }])} className={buttonClass("secondary", "sm")}>
          <Plus className="size-3.5" /> Add a fee
        </button>
      )}
    </div>
  );
}

/** The weight tiers, one row each (shippingTiers.0.weight, .unit, .price…), and a weight to try them on before saving. */
function ShippingTierRows({ tiers }: { tiers: ShippingTier[] }) {
  const [rows, setRows] = useState(() =>
    tiers.map((t, id) => ({ id, price: String(t.price), ...(t.upToGrams % 1000 ? { weight: String(t.upToGrams), unit: "g" } : { weight: String(t.upToGrams / 1000), unit: "kg" }) })),
  );
  const nextId = useRef(tiers.length);
  const [tryKg, setTryKg] = useState("1.5");
  const edit = (id: number, change: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  // The rows as typed so far, so the example follows them before they're saved.
  const typed = rows.flatMap((r) => {
    const upToGrams = Math.round(Number(r.weight) * (r.unit === "kg" ? 1000 : 1));
    const price = Number(r.price);
    return upToGrams > 0 && r.price.trim() && price >= 0 ? [{ upToGrams, price }] : [];
  });
  const grams = Math.round(Number(tryKg) * 1000);
  const example = typed.length && tryKg.trim() && grams >= 0 ? tieredShipping(typed, grams) : null;
  return (
    <div className="space-y-3">
      {rows.length === 0 && <p className="text-sm text-dim">No tiers. Every order below the free-shipping amount pays the flat rate.</p>}
      {rows.map((row, i) => (
        <div key={row.id} className="grid gap-3 rounded-xl border border-line bg-ink-950/40 p-4 sm:grid-cols-[minmax(0,1fr)_90px_minmax(0,1fr)_auto] sm:items-start">
          <Field label="Parcels up to" name={`shippingTiers.${i}.weight`}>
            <Input name={`shippingTiers.${i}.weight`} value={row.weight} onChange={(e) => edit(row.id, { weight: e.target.value })} inputMode="decimal" placeholder="500" autoComplete="off" className="tabular-nums" />
          </Field>
          <Field label="Unit" name={`shippingTiers.${i}.unit`}>
            <Select name={`shippingTiers.${i}.unit`} value={row.unit} onChange={(e) => edit(row.id, { unit: e.target.value })}>
              <option value="g">g</option>
              <option value="kg">kg</option>
            </Select>
          </Field>
          <Field label="Shipping price (USD)" name={`shippingTiers.${i}.price`}>
            <Input name={`shippingTiers.${i}.price`} value={row.price} onChange={(e) => edit(row.id, { price: e.target.value })} inputMode="decimal" placeholder="12.00" autoComplete="off" className="tabular-nums" />
          </Field>
          <button type="button" onClick={() => setRows(rows.filter((r) => r.id !== row.id))} aria-label={`Remove tier ${i + 1}`} className={cn(buttonClass("danger", "sm"), "sm:mt-7")}>
            <Trash2 className="size-3.5" /> Remove
          </button>
        </div>
      ))}
      {rows.length < MAX_SHIPPING_TIERS && (
        <button type="button" onClick={() => setRows([...rows, { id: nextId.current++, weight: "", unit: "g", price: "" }])} className={buttonClass("secondary", "sm")}>
          <Plus className="size-3.5" /> Add a weight tier
        </button>
      )}
      {typed.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-ink-950/60 p-4 text-sm">
          <label htmlFor="try-weight" className="text-muted">
            Check a parcel of
          </label>
          <Input id="try-weight" value={tryKg} onChange={(e) => setTryKg(e.target.value)} inputMode="decimal" autoComplete="off" aria-label="Parcel weight in kg" className="h-8 w-20 tabular-nums" />
          <span className="text-muted">kg:</span>
          {example ? (
            <span data-shipping-example className="text-fg">
              charged as {example.parts.map((p) => `${p.count > 1 ? `${p.count} × ` : ""}${formatWeight(p.tier.upToGrams)}`).join(" + ")} = <span className="font-mono font-semibold">{formatPrice(example.cents / 100)}</span>
            </span>
          ) : (
            <span className="text-dim">enter a weight</span>
          )}
        </div>
      )}
    </div>
  );
}

function DollarInput(props: { name: string; defaultValue: number }) {
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-dim">$</span>
      <Input type="number" min={0} step={0.01} inputMode="decimal" className="pl-7 tabular-nums" {...props} />
    </span>
  );
}

export function SettingsForm({
  action,
  settings,
  lastSaved,
  aside,
  productsWithoutWeight,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  settings: StoreSettings;
  lastSaved: string | null;
  aside?: ReactNode;
  /** Products on sale or in draft (bundles aside) with no weight set: they count as 0 g when shipping goes by weight. */
  productsWithoutWeight: number;
}) {
  const stats = Array.from({ length: STAT_ROWS }, (_, i) => settings.stats[i] ?? { value: 0, suffix: "", label: "" });

  return (
    <ActionForm action={action} showStatus={false}>
      <Tabs
        tabs={[
          { id: "storefront", label: "Storefront" },
          { id: "shipping", label: "Shipping" },
          { id: "checkout", label: "Checkout & payments" },
          { id: "contact", label: "Contact & links" },
        ]}
      >
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2">
            <TabPanel id="storefront" className="space-y-4">
              <Card title="Announcement bar" description="Scrolls across the top of every page.">
                <Field
                  label="Messages"
                  name="announcements"
                  hint="One per line, up to 8 (140 characters each). Write {{freeShippingThreshold}}, {{flatShipping}} or {{supportEmail}} to show the values below, so the bar always matches them. Leave empty to hide the bar."
                >
                  <Textarea
                    name="announcements"
                    defaultValue={settings.announcements.join("\n")}
                    rows={5}
                    placeholder={"Free worldwide shipping on orders over {{freeShippingThreshold}}\nEvery unit is tested in our lab before dispatch"}
                  />
                </Field>
              </Card>

              <Card title="Homepage stats" description="The four counters in the “Why TraceCoreLab” section. Use real, current numbers.">
                <div className="grid gap-3 md:grid-cols-2">
                  {stats.map((s, i) => (
                    <div key={i} className="grid grid-cols-3 gap-3 rounded-xl border border-line bg-ink-950/40 p-4">
                      <p className="col-span-3 font-mono text-[10.5px] uppercase tracking-[0.16em] text-dim">Stat {i + 1}</p>
                      <Field label="Label" name={`stats.${i}.label`} className="col-span-3">
                        <Input name={`stats.${i}.label`} defaultValue={s.label} maxLength={40} placeholder="Orders shipped" />
                      </Field>
                      <Field label="Number" name={`stats.${i}.value`}>
                        <Input name={`stats.${i}.value`} type="number" step="any" inputMode="decimal" defaultValue={s.value} className="tabular-nums" />
                      </Field>
                      <Field label="Suffix" name={`stats.${i}.suffix`}>
                        <Input name={`stats.${i}.suffix`} defaultValue={s.suffix} maxLength={8} placeholder="+" />
                      </Field>
                      <Field label="Decimals" name={`stats.${i}.decimals`}>
                        <Select name={`stats.${i}.decimals`} defaultValue={String(s.decimals ?? 0)}>
                          <option value="0">0</option>
                          <option value="1">1</option>
                          <option value="2">2</option>
                        </Select>
                      </Field>
                    </div>
                  ))}
                </div>
              </Card>

              <Card title="Setup builder" description="The bundle discount, the builder's questions and the products it recommends.">
                <p className="text-sm text-muted">
                  The setup discount is {settings.setupDiscountPercent > 0 ? `${settings.setupDiscountPercent}%` : "off"}. Change it, and everything else in the builder, on the{" "}
                  <Link href="/admin/setup-builder" className="text-amber underline-offset-4 hover:underline">
                    Setup builder page
                  </Link>
                  .
                </p>
              </Card>
            </TabPanel>
            <TabPanel id="shipping" className="space-y-4">
              <Card title="Shipping" description="Applied to the cart, product pages and checkout. Amounts in USD.">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Free shipping from" name="freeShippingThreshold" hint="Orders with a subtotal at or above this ship free. Use 0 to always ship free.">
                    <DollarInput name="freeShippingThreshold" defaultValue={settings.freeShippingThreshold} />
                  </Field>
                  <Field label="Flat shipping rate" name="flatShipping" hint="Charged on orders below the free-shipping amount, unless weight tiers are set below.">
                    <DollarInput name="flatShipping" defaultValue={settings.flatShipping} />
                  </Field>
                  <Field
                    label="Countries we don't ship to"
                    name="shipExcluded"
                    hint="Two-letter country codes, separated by commas. Every other country can be chosen at checkout and is listed as a shipping destination for search engines. Default: the embargoed countries BY, CU, IR, KP, RU, SY."
                    className="sm:col-span-2"
                  >
                    <Input name="shipExcluded" defaultValue={settings.shipExcluded.join(", ")} className="font-mono uppercase" />
                  </Field>
                </div>
              </Card>

              <Card
                title="Shipping by weight"
                description="Charge shipping by the weight of the order instead of the flat rate. Each product's weight is set on its Stock & options tab; a bundle weighs what its items weigh."
              >
                <ShippingTierRows tiers={settings.shippingTiers} />
                <p className="mt-4 text-xs text-dim">
                  An order pays the lightest tier that holds it. An order heavier than your heaviest tier pays that tier for each full one it fills, plus the tier for what&apos;s left: with tiers up to 500 g and up to 1 kg, 1.5 kg pays the 1 kg price plus the 500 g
                  price. Orders at or above the free-shipping amount still ship free.
                </p>
                {settings.shippingTiers.length > 0 && productsWithoutWeight > 0 && (
                  <p className="mt-3 rounded-lg border border-warn/30 bg-warn/[0.06] px-3 py-2 text-xs text-fg/85">
                    {productsWithoutWeight} product{productsWithoutWeight === 1 ? " has" : "s have"} no weight yet and count{productsWithoutWeight === 1 ? "s" : ""} as 0 g, so orders of {productsWithoutWeight === 1 ? "it" : "them"} pay the lightest tier.{" "}
                    <Link href="/admin/inventory" className="text-amber underline-offset-4 hover:underline">
                      Set weights on the Inventory page
                    </Link>
                    .
                  </p>
                )}
                <p className="mt-3 text-xs text-dim">
                  In your own text, write <code>{"{{shippingRate}}"}</code> where the shipping cost is mentioned. It reads “a flat rate of …” or “a rate based on the parcel&apos;s weight, from …”, whichever is in use.
                </p>
              </Card>
            </TabPanel>
            <TabPanel id="checkout" className="space-y-4">
              <Card
                title="Payment methods"
                description="What checkout offers. The payment logos in the footer, on the shop page and at checkout follow these automatically."
              >
                <p className="text-sm text-muted">
                  Cards are paid through Razorpay. Their logos match the card networks switched on in your Razorpay account, so a network shows up once Razorpay enables it.
                </p>
                <div className="mt-4 space-y-3">
                  <Toggle name="paypal" label="PayPal" description="Customers get payment instructions after placing the order." defaultChecked={settings.manualPayments.paypal} />
                  <Toggle name="crypto" label="Crypto (BTC, ETH, USDT, LTC)" description="Customers get payment instructions after placing the order." defaultChecked={settings.manualPayments.crypto} />
                </div>
              </Card>

              <Card
                title="Checkout fees"
                description="Extra charges added to every order. Customers see each one, by name, when they open the order overview at checkout, and the total includes them."
              >
                <FeeRows fees={settings.checkoutFees} />
                <p className="mt-4 text-xs text-dim">A percent is taken of the items after discounts plus shipping. Fees count as revenue on the Expenses page; they don&apos;t earn loyalty points or partner commission.</p>
              </Card>

              <Card title="Order note" description="Shown to customers right after checkout and included in their order confirmation email.">
                <Field label="Message" name="orderNote" hint="Explain what happens next, e.g. how and when to pay. Up to 600 characters.">
                  <Textarea name="orderNote" defaultValue={settings.orderNote} rows={4} maxLength={600} />
                </Field>
                <Field
                  label="Hold unpaid orders for (hours)"
                  name="reservationHours"
                  hint="An unpaid order keeps its stock reserved this long, then it's cancelled automatically and the stock goes back on sale. Use 0 to hold stock until you cancel the order yourself. Up to 720 (30 days)."
                >
                  <Input name="reservationHours" type="number" min={0} max={720} step={1} inputMode="numeric" defaultValue={settings.reservationHours} className="tabular-nums" />
                </Field>
              </Card>
            </TabPanel>
            <TabPanel id="contact" className="space-y-4">
              <Card title="Support & social links" description="Used in the header, footer, support page and checkout.">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Support email" name="supportEmail" className="sm:col-span-2" hint="Shown on the support page as the email contact.">
                    <Input name="supportEmail" type="email" defaultValue={settings.supportEmail} maxLength={191} placeholder="support@example.com" />
                  </Field>
                  {LINKS.map((l) => (
                    <Field key={l.key} label={l.label} name={`links.${l.key}`}>
                      <Input name={`links.${l.key}`} type="url" defaultValue={settings.links[l.key]} maxLength={300} placeholder={l.placeholder} />
                    </Field>
                  ))}
                </div>
              </Card>
            </TabPanel>
          </div>

          <div className="space-y-4 xl:sticky xl:top-24 xl:self-start">
            <Card title="Publish">
              <p className="text-sm text-muted">Saving updates the storefront straight away.</p>
              <SubmitButton className="mt-4 w-full" pendingText="Saving…">
                Save settings
              </SubmitButton>
              <FormStatus />
              <p className="mt-3 text-xs text-dim">{lastSaved ? `Last saved ${lastSaved}` : "Using the built-in defaults — not saved yet."}</p>
            </Card>
            {aside}
          </div>
        </div>
      </Tabs>
    </ActionForm>
  );
}
