import { AppShell } from "@/components/layout/app-shell";
import { ConfirmSubmitButton } from "@/components/inventory/confirm-submit-button";
import { VariantPicker } from "@/components/inventory/variant-picker";
import { createStockAdjustment, decideStockAdjustment } from "@/app/inventory/inventory-actions";
import { requireInventoryPageContext } from "@/lib/inventory/page-access";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/regional";
import { findAccessibleBranches } from "@/lib/tenant-db";

export default async function AdjustmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : "";
  const context = await requireInventoryPageContext(["inventory.adjust", "inventory.adjust.approve"]);
  const canRequest = context.permissions.has("inventory.adjust");
  const canApprove = context.permissions.has("inventory.adjust.approve");
  const [branches, variants, adjustments] = await Promise.all([
    findAccessibleBranches(context),
    prisma.productVariant.findMany({
      where: { businessId: context.businessId, isActive: true, product: { isActive: true } },
      include: { product: { select: { name: true } } },
      orderBy: [{ product: { name: "asc" } }, { name: "asc" }],
      take: 1000,
    }),
    prisma.stockAdjustment.findMany({
      where: {
        businessId: context.businessId,
        branchId: { in: [...context.branchIds] },
      },
      include: {
        branch: { select: { name: true } },
        variant: { select: { name: true, sku: true, unit: true } },
        creator: { select: { firstName: true, lastName: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);
  const options = variants.map((variant) => ({
    id: variant.id,
    productId: variant.productId,
    label: `${variant.product.name} · ${variant.name} (${variant.sku})`,
  }));

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Stock Adjustments</h1>
          <p className="mt-1 text-sm text-stone-600">Adjustment requests are applied only after an authorised approval.</p>
        </header>
        {error ? (
          <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {error === "direction"
              ? "Loss reasons can only decrease stock. Increases require a stocktaking or other correction reason."
              : "Check the adjustment quantity and provide a custom explanation when using Other."}
          </p>
        ) : null}

        {canRequest ? (
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <h2 className="font-semibold text-stone-900">Request an adjustment</h2>
            <form action={createStockAdjustment} className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-stone-700">
                Branch
                <select name="branchId" defaultValue={branches[0]?.id ?? ""} required className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                  {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <VariantPicker variants={options} />
              <label className="block text-sm font-medium text-stone-700">
                Adjustment
                <select name="direction" required className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                  <option value="decrease">Decrease stock</option>
                  <option value="increase">Increase stock (stocktaking / other correction only)</option>
                </select>
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Quantity
                <input name="quantity" type="number" min="1" step="1" required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Reason
                <select name="reason" required className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                  <option value="DAMAGED">Damaged</option>
                  <option value="DEAD">Dead</option>
                  <option value="ROTTEN">Rotten</option>
                  <option value="MISSING">Missing</option>
                  <option value="UNSUITABLE_FOR_SALE">Unsuitable for sale</option>
                  <option value="STOCKTAKING">Found during stocktaking</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Other reason (required for Other)
                <input name="customReason" maxLength={300} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Supporting evidence URL (optional)
                <input name="evidenceUrl" type="url" className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="block text-sm font-medium text-stone-700">
                Remarks
                <textarea name="remarks" rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <button className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Submit for approval</button>
            </form>
          </section>
        ) : null}

        <section className="space-y-3">
          <h2 className="font-semibold text-stone-900">Recent adjustments</h2>
          {adjustments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">No adjustments to show.</div>
          ) : adjustments.map((adjustment) => (
            <article key={adjustment.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-stone-900">{adjustment.variant.name} · {adjustment.variant.sku}</h3>
                  <p className="mt-1 text-sm text-stone-700">
                    {adjustment.quantityChange.toString()} {adjustment.variant.unit} · {adjustment.customReason ?? adjustment.reason.replaceAll("_", " ").toLowerCase()}
                  </p>
                  <p className="text-xs text-stone-500">{adjustment.branch.name} · Requested by {adjustment.creator.firstName} {adjustment.creator.lastName} · {formatDateTime(adjustment.createdAt)}</p>
                  {adjustment.remarks ? <p className="mt-2 text-sm text-stone-600">{adjustment.remarks}</p> : null}
                  {adjustment.evidenceUrl ? <a href={adjustment.evidenceUrl} target="_blank" rel="noreferrer" className="text-xs text-emerald-800 underline">Evidence</a> : null}
                  {adjustment.approver ? <p className="mt-1 text-xs text-stone-500">{adjustment.status.toLowerCase()} by {adjustment.approver.firstName} {adjustment.approver.lastName}</p> : null}
                </div>
                <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold uppercase text-stone-700">{adjustment.status}</span>
              </div>
              {canApprove && adjustment.status === "PENDING" ? (
                <div className="mt-3 flex gap-2 border-t border-stone-100 pt-3">
                  <form action={decideStockAdjustment}>
                    <input type="hidden" name="adjustmentId" value={adjustment.id} />
                    <input type="hidden" name="decision" value="approve" />
                    <ConfirmSubmitButton
                      className="rounded-lg bg-emerald-800 px-3 py-2 text-xs font-semibold text-white"
                      confirmMessage="Approve this adjustment and apply the stock change?"
                    >
                      Approve and apply
                    </ConfirmSubmitButton>
                  </form>
                  <form action={decideStockAdjustment}>
                    <input type="hidden" name="adjustmentId" value={adjustment.id} />
                    <input type="hidden" name="decision" value="reject" />
                    <ConfirmSubmitButton
                      className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-800"
                      confirmMessage="Reject this stock adjustment?"
                    >
                      Reject
                    </ConfirmSubmitButton>
                  </form>
                </div>
              ) : null}
            </article>
          ))}
        </section>
      </div>
    </AppShell>
  );
}
