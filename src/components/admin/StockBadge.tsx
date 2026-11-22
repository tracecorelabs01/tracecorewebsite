import type { StockStatus } from "@/lib/catalog/types";
import { Badge } from "./ui";

type Props = {
  trackInventory: boolean;
  allowBackorder: boolean;
  stockQty: number;
  lowStockThreshold: number;
  /** Set for a bundle: how many its items' stock can make right now (no `maxQty`: no limit). Shown in place of the row's own stock. */
  bundle?: { status: StockStatus; maxQty?: number } | null;
};

export function StockBadge({ trackInventory, allowBackorder, stockQty, lowStockThreshold, bundle }: Props) {
  if (bundle) {
    if (bundle.status === "sold-out") return <Badge className="normal-case" tone="danger">Sold out</Badge>;
    if (bundle.status === "preorder") return <Badge className="normal-case" tone="info">Pre-order</Badge>;
    if (bundle.maxQty === undefined) return <span className="text-xs text-dim">No limit</span>;
    if (bundle.status === "low-stock") return <Badge className="normal-case" tone="warn">{bundle.maxQty} left</Badge>;
    return <span className="font-mono text-sm tabular-nums text-fg/90">{bundle.maxQty}</span>;
  }
  if (!trackInventory) return <span className="text-xs text-dim">Not tracked</span>;
  if (stockQty <= 0) return <Badge className="normal-case" tone={allowBackorder ? "info" : "danger"}>{allowBackorder ? `Pre-order (${stockQty})` : "Sold out"}</Badge>;
  if (stockQty <= lowStockThreshold) return <Badge className="normal-case" tone="warn">{stockQty} left</Badge>;
  return <span className="font-mono text-sm tabular-nums text-fg/90">{stockQty}</span>;
}
