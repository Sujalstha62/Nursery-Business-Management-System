import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { PurchaseForm } from "@/components/purchasing/purchase-form";
import { prisma } from "@/lib/prisma";
import { DEFAULT_REGIONAL_SETTINGS } from "@/lib/regional";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";

export default async function NewPurchasePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const context = await requirePurchasingPageContext("purchases.create");
  const [suppliers, branches, variants] = await Promise.all([
    prisma.supplier.findMany({
      where: { businessId: context.businessId, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.branch.findMany({
      where: { businessId: context.businessId, id: { in: [...context.branchIds] }, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.productVariant.findMany({
      where: { businessId: context.businessId, isActive: true, product: { isActive: true } },
      include: { product: { select: { name: true } } },
      orderBy: [{ product: { name: "asc" } }, { name: "asc" }],
    }),
  ]);
  const params = await searchParams;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_REGIONAL_SETTINGS.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const options = variants.map((variant) => ({
    id: variant.id,
    productId: variant.productId,
    label: `${variant.product.name} · ${variant.name} (${variant.sku})`,
  }));
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-5xl space-y-5">
        <header>
          <Link href="/purchasing" className="text-sm text-emerald-800 underline">Purchases</Link>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Create purchase draft</h1>
          <p className="mt-1 text-sm text-stone-600">Stock and payable are posted only after approval and physical receipt.</p>
        </header>
        {params.error ? (
          <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {params.error === "duplicate"
              ? "This supplier already has a purchase with that invoice number."
              : params.error === "workflow"
              ? "The supplier, branch, products, quantities, prices, or totals are no longer valid. Review the draft and try again."
              : params.error === "date"
                ? "Enter valid invoice and due dates."
                : "Check the required fields, select items from suggestions, and use amounts with up to four decimal places."}
          </p>
        ) : null}
        {!suppliers.length || !branches.length || !variants.length ? (
          <div className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-sm text-stone-700">
            {!suppliers.length ? <>Add an active <Link className="text-emerald-900 underline" href="/purchasing/suppliers">supplier</Link> before creating a purchase. </> : null}
            {!branches.length ? "No accessible active receiving branch is available. " : null}
            {!variants.length ? "Create an active product variant before adding purchase lines." : null}
          </div>
        ) : (
          <PurchaseForm
            suppliers={suppliers.map(({ id, name }) => ({ id, label: name }))}
            branches={branches.map(({ id, name }) => ({ id, label: name }))}
            variants={options}
            today={today}
          />
        )}
      </div>
    </AppShell>
  );
}
