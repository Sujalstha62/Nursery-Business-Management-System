import { notFound } from "next/navigation";
import Link from "next/link";
import { Prisma } from "@prisma/client";
import { AppShell } from "@/components/layout/app-shell";
import { ConfirmSubmitButton } from "@/components/inventory/confirm-submit-button";
import {
  correctPurchaseAction,
  decidePurchaseAction,
  receivePurchaseAction,
  submitPurchaseAction,
} from "@/app/purchasing/actions";
import { prisma } from "@/lib/prisma";
import { formatDate, formatDateTime } from "@/lib/regional";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";

export default async function PurchaseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ purchaseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requirePurchasingPageContext("purchases.view");
  const { purchaseId } = await params;
  const query = await searchParams;
  const canSeePayments = context.permissions.has("supplier_payments.view");
  const purchase = await prisma.purchase.findFirst({
    where: {
      id: purchaseId,
      businessId: context.businessId,
      branchId: { in: [...context.branchIds] },
    },
    include: {
      supplier: { select: { id: true, name: true } },
      branch: { select: { name: true } },
      creator: { select: { firstName: true, lastName: true } },
      submitter: { select: { firstName: true, lastName: true } },
      approver: { select: { firstName: true, lastName: true } },
      rejector: { select: { firstName: true, lastName: true } },
      lines: {
        include: { variant: { select: { name: true, sku: true, unit: true, product: { select: { name: true } } } } },
        orderBy: { lineNumber: "asc" },
      },
      receipt: { include: { receiver: { select: { firstName: true, lastName: true } }, lines: true } },
      correction: { include: { corrector: { select: { firstName: true, lastName: true } } } },
    },
  });
  if (!purchase) notFound();

  const payable = canSeePayments
    ? await prisma.purchasePayable.findFirst({
      where: { businessId: context.businessId, purchaseId: purchase.id },
      include: {
        purchase: {
          include: {
            allocations: {
              include: { payment: { include: { reversal: true } } },
            },
          },
        },
      },
    })
    : null;
  const activeAllocations = canSeePayments
    ? payable?.purchase.allocations.filter(({ payment }) => !payment.reversal) ?? []
    : [];
  const amountPaid = activeAllocations.reduce(
    (sum, allocation) => sum.plus(allocation.amount),
    new Prisma.Decimal(0),
  );
  const due = payable?.amount.minus(amountPaid);
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link href="/purchasing" className="text-sm text-emerald-800 underline">Purchases</Link>
            <h1 className="mt-1 text-2xl font-semibold text-stone-950">Invoice {purchase.supplierInvoiceNumber}</h1>
            <p className="mt-1 text-sm text-stone-600">{purchase.supplier.name} · {purchase.branch.name} · {formatDate(purchase.invoiceDate)}</p>
          </div>
          <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold">{purchase.status}</span>
        </header>
        {query.error ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">The operation could not be completed. The purchase may have changed; refresh and check its current status.</p> : null}
        <section className="grid gap-3 rounded-xl border border-stone-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-xs text-stone-500">Invoice date</p><p>{formatDate(purchase.invoiceDate)}</p></div>
          <div><p className="text-xs text-stone-500">Due date</p><p>{purchase.dueDate ? formatDate(purchase.dueDate) : "—"}</p></div>
          <div><p className="text-xs text-stone-500">Created by</p><p>{purchase.creator.firstName} {purchase.creator.lastName}</p></div>
          <div><p className="text-xs text-stone-500">Invoice attachment/reference</p><p className="break-all">{purchase.attachmentReference ?? "—"}</p></div>
          <div><p className="text-xs text-stone-500">Subtotal</p><p>NPR {purchase.subtotal.toFixed(4)}</p></div>
          <div><p className="text-xs text-stone-500">Discount</p><p>NPR {purchase.discount.toFixed(4)}</p></div>
          <div><p className="text-xs text-stone-500">Additional charges</p><p>NPR {purchase.additionalCharges.toFixed(4)}</p></div>
          <div><p className="text-xs text-stone-500">Bill total</p><p className="font-semibold">NPR {purchase.total.toFixed(4)}</p></div>
          {purchase.remarks ? <p className="text-sm text-stone-600 sm:col-span-2 lg:col-span-4">{purchase.remarks}</p> : null}
        </section>
        <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="bg-stone-50 text-xs uppercase text-stone-500">
              <tr><th className="px-4 py-3">Product / variant</th><th className="px-4 py-3">Qty</th><th className="px-4 py-3">Rate</th><th className="px-4 py-3">Line total</th><th className="px-4 py-3">Discount allocation</th><th className="px-4 py-3">Charges allocation</th><th className="px-4 py-3">Landed line cost</th></tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {purchase.lines.map((line) => (
                <tr key={line.id}>
                  <td className="px-4 py-3">{line.variant.product.name} · {line.variant.name}<span className="block text-xs text-stone-500">{line.variant.sku}</span></td>
                  <td className="px-4 py-3">{line.quantity} {line.variant.unit}</td>
                  <td className="px-4 py-3">NPR {line.unitRate.toFixed(4)}</td>
                  <td className="px-4 py-3">NPR {line.lineSubtotal.toFixed(4)}</td>
                  <td className="px-4 py-3">NPR {line.allocatedDiscount.toFixed(4)}</td>
                  <td className="px-4 py-3">NPR {line.allocatedCharges.toFixed(4)}</td>
                  <td className="px-4 py-3">NPR {line.landedLineTotal.toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {canSeePayments && payable ? (
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <h2 className="font-semibold text-stone-900">Supplier payable</h2>
            <p className="mt-2 text-sm text-stone-700">Original bill NPR {payable.amount.toFixed(4)} · Paid NPR {amountPaid.toFixed(4)} · Remaining NPR {due?.toFixed(4)}</p>
            {activeAllocations.length ? (
              <ul className="mt-3 space-y-1 text-sm text-stone-600">
                {activeAllocations.map((allocation) => (
                  <li key={allocation.id}>Payment {formatDate(allocation.payment.paymentDate)} · {allocation.payment.method} · NPR {allocation.amount.toFixed(4)}</li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-stone-600">No payments allocated to this bill.</p>}
          </section>
        ) : null}
        <section className="rounded-xl border border-stone-200 bg-white p-5">
          <h2 className="font-semibold text-stone-900">Workflow history</h2>
          <ul className="mt-3 space-y-2 text-sm text-stone-700">
            <li>Draft created by {purchase.creator.firstName} {purchase.creator.lastName} · {formatDateTime(purchase.createdAt)}</li>
            {purchase.submitter ? <li>Submitted by {purchase.submitter.firstName} {purchase.submitter.lastName} · {purchase.submittedAt ? formatDateTime(purchase.submittedAt) : ""}</li> : null}
            {purchase.approver ? <li>Approved by {purchase.approver.firstName} {purchase.approver.lastName} · {purchase.approvedAt ? formatDateTime(purchase.approvedAt) : ""}</li> : null}
            {purchase.rejector ? <li>Rejected by {purchase.rejector.firstName} {purchase.rejector.lastName} · {purchase.rejectionReason}</li> : null}
            {purchase.receipt ? <li>Received by {purchase.receipt.receiver.firstName} {purchase.receipt.receiver.lastName} · {formatDateTime(purchase.receipt.receivedAt)} · {purchase.receipt.lines.length} line(s)</li> : null}
            {purchase.correction ? <li>Corrected by {purchase.correction.corrector.firstName} {purchase.correction.corrector.lastName} · {purchase.correction.reason}</li> : null}
          </ul>
        </section>
        {purchase.status === "DRAFT" && context.permissions.has("purchases.submit") ? (
          <form action={submitPurchaseAction}>
            <input type="hidden" name="purchaseId" value={purchase.id} />
            <ConfirmSubmitButton className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white" confirmMessage="Submit this draft for approval? It will not change stock or supplier balances.">Submit for approval</ConfirmSubmitButton>
          </form>
        ) : null}
        {purchase.status === "SUBMITTED" && context.permissions.has("purchases.approve") ? (
          <div className="flex flex-wrap gap-3">
            <form action={decidePurchaseAction}>
              <input type="hidden" name="purchaseId" value={purchase.id} />
              <input type="hidden" name="decision" value="approve" />
              <input type="hidden" name="reason" value="" />
              <ConfirmSubmitButton className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white" confirmMessage="Approve this purchase? Approval alone does not increase stock.">Approve purchase</ConfirmSubmitButton>
            </form>
            <form action={decidePurchaseAction} className="flex flex-wrap gap-2">
              <input type="hidden" name="purchaseId" value={purchase.id} />
              <input type="hidden" name="decision" value="reject" />
              <input name="reason" required maxLength={1000} placeholder="Reason for rejection" className="rounded-lg border border-stone-300 px-3 py-2 text-sm" />
              <ConfirmSubmitButton className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-800" confirmMessage="Reject this purchase?">Reject</ConfirmSubmitButton>
            </form>
          </div>
        ) : null}
        {purchase.status === "APPROVED" && context.permissions.has("purchases.receive") ? (
          <form action={receivePurchaseAction}>
            <input type="hidden" name="purchaseId" value={purchase.id} />
            <ConfirmSubmitButton className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white" confirmMessage="Confirm that the full purchase has physically arrived. This will post stock and create the supplier payable.">Confirm physical receipt</ConfirmSubmitButton>
          </form>
        ) : null}
        {purchase.status === "RECEIVED" && context.permissions.has("purchases.correct") ? (
          <form action={correctPurchaseAction} className="flex flex-wrap gap-2">
            <input type="hidden" name="purchaseId" value={purchase.id} />
            <input name="reason" required maxLength={1000} placeholder="Required correction reason" className="min-w-[220px] flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm" />
            <ConfirmSubmitButton className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-800" confirmMessage="Reverse the received stock and cancel the payable? This requires no active payment allocations and enough on-hand stock to reverse.">Correct and reverse receipt</ConfirmSubmitButton>
          </form>
        ) : null}
      </div>
    </AppShell>
  );
}
