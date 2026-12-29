import { randomUUID } from "node:crypto";
import { AppShell } from "@/components/layout/app-shell";
import { ConfirmSubmitButton } from "@/components/inventory/confirm-submit-button";
import { VariantPicker } from "@/components/inventory/variant-picker";
import { recordProduction } from "@/app/inventory/inventory-actions";
import { requireInventoryPageContext } from "@/lib/inventory/page-access";
import { prisma } from "@/lib/prisma";
import { DEFAULT_REGIONAL_SETTINGS, formatCurrency, formatDateTime } from "@/lib/regional";
import { findAccessibleBranches } from "@/lib/tenant-db";

export default async function ProductionPage() {
  const context = await requireInventoryPageContext("inventory.production.create");
  const canSeeCost = context.permissions.has("inventory.view_cost");
  const [branches, variants, entries] = await Promise.all([
    findAccessibleBranches(context).then((items) => items.filter((branch) => branch.type === "GROWING")),
    prisma.productVariant.findMany({
      where: { businessId: context.businessId, isActive: true, product: { isActive: true } },
      include: { product: { select: { name: true } } },
      orderBy: [{ product: { name: "asc" } }, { name: "asc" }],
      take: 1000,
    }),
    prisma.productionEntry.findMany({
      where: { businessId: context.businessId, branchId: { in: [...context.branchIds] } },
      select: {
        id: true,
        productionDate: true,
        quantityProduced: true,
        costStatus: true,
        totalBatchCost: canSeeCost,
        branch: { select: { name: true } },
        variant: {
          select: {
            name: true,
            sku: true,
            unit: true,
            product: { select: { name: true } },
          },
        },
        employee: { select: { firstName: true, lastName: true } },
      },
      orderBy: { productionDate: "desc" },
      take: 30,
    }),
  ]);
  const options = variants.map((variant) => ({
    id: variant.id,
    productId: variant.productId,
    label: `${variant.product.name} · ${variant.name} (${variant.sku})`,
  }));
  const localToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_REGIONAL_SETTINGS.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Internal Production</h1>
          <p className="mt-1 text-sm text-stone-600">Record ready-to-sell plants produced at a growing branch.</p>
        </header>

        {branches.length ? (
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <h2 className="font-semibold text-stone-900">Record production</h2>
            <form action={recordProduction} className="mt-4 grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              <label className="block text-sm font-medium text-stone-700">
                Growing branch
                <select name="branchId" required className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                  {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <VariantPicker variants={options} />
              <label className="block text-sm font-medium text-stone-700">
                Quantity produced
                <input name="quantity" type="number" min="0.001" step="0.001" required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Production date
                <input name="productionDate" type="date" defaultValue={localToday} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Total batch cost (optional, NPR)
                <input name="totalBatchCost" type="number" min="0" step="0.0001" className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
                <span className="mt-1 block text-xs font-normal text-stone-500">Leave blank to mark the cost as unrecorded; it will not be treated as zero.</span>
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Remarks
                <textarea name="remarks" rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <ConfirmSubmitButton
                className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white"
                confirmMessage="Record this production batch and add its quantity to branch stock?"
              >
                Record and add to stock
              </ConfirmSubmitButton>
            </form>
          </section>
        ) : (
          <div className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-sm text-stone-600">
            No accessible active growing branch is available for production entries.
          </div>
        )}

        <section className="space-y-3">
          <h2 className="font-semibold text-stone-900">Recent production entries</h2>
          {entries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">No internal production has been recorded yet.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                  <tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Plant / variant</th><th className="px-4 py-3">Branch</th><th className="px-4 py-3">Quantity</th><th className="px-4 py-3">Cost status</th><th className="px-4 py-3">Recorded by</th></tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-4 py-3">{formatDateTime(entry.productionDate)}</td>
                      <td className="px-4 py-3">{entry.variant.product.name} · {entry.variant.name}<span className="block text-xs text-stone-500">{entry.variant.sku}</span></td>
                      <td className="px-4 py-3">{entry.branch.name}</td>
                      <td className="px-4 py-3">{entry.quantityProduced.toString()} {entry.variant.unit}</td>
                      <td className="px-4 py-3">
                        {entry.costStatus === "UNRECORDED" ? "Unrecorded" : "Recorded"}
                        {entry.costStatus === "RECORDED" && canSeeCost
                          ? <span className="block text-xs text-stone-500">{entry.totalBatchCost == null ? "Cost value unavailable" : formatCurrency(Number(entry.totalBatchCost))}</span>
                          : null}
                      </td>
                      <td className="px-4 py-3">{entry.employee.firstName} {entry.employee.lastName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
