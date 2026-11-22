import type { Metadata } from "next";
import { saveProduct } from "@/actions/admin/products";
import { ProductForm } from "@/components/admin/ProductForm";
import { PageHeader } from "@/components/admin/ui";
import { productCostSetup } from "@/lib/admin/costs";
import { param } from "@/lib/admin/format";
import { listBundleChoices, listCategories } from "@/lib/admin/products";
import { requireAdmin } from "@/lib/auth/session";

export const metadata: Metadata = { title: "New product" };
// Admin pages read the session and live data on every request.
export const instant = false;

export default async function NewProductPage({ searchParams }: PageProps<"/admin/products/new">) {
  await requireAdmin("admin");
  const [categories, costs, choices, sp] = await Promise.all([listCategories(), productCostSetup(), listBundleChoices(), searchParams]);
  // "New bundle" on the Products page: the same form, opened on its Bundle tab and filed under Bundles.
  const asBundle = Boolean(param(sp.bundle));
  return (
    <>
      <PageHeader
        title={asBundle ? "New bundle" : "New product"}
        description={asBundle ? "Pick the products it holds and set its price on the Bundle tab, then name it on the Details tab. Photos can be added after the first save." : "Photos can be added after the first save."}
        back={{ href: "/admin/products", label: "Products" }}
      />
      <ProductForm
        action={saveProduct.bind(null, null)}
        categories={categories}
        defaultCategoryId={asBundle ? categories.find((c) => c.slug === "bundle")?.id : undefined}
        costs={costs}
        bundle={{ choices, items: [], inBundles: [] }}
      />
    </>
  );
}
