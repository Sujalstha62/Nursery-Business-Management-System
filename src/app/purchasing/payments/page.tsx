import { AppShell } from "@/components/layout/app-shell";
import { ConfirmSubmitButton } from "@/components/inventory/confirm-submit-button";
import Link from "next/link";
import { reversePaymentAction } from "@/app/purchasing/actions";
import { requireBranch } from "@/lib/auth/context";
import { prisma } from "@/lib/prisma";
import { formatDate, formatDateTime } from "@/lib/regional";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";

export default async function SupplierPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requirePurchasingPageContext("supplier_payments.view");
  const params = await searchParams;
  const branchId = typeof params.branch === "string" ? params.branch : "";
  const filter = typeof params.status === "string" ? params.status : "all";
  if (branchId) requireBranch(context, branchId);
  const [branches, payments] = await Promise.all([
    prisma.branch.findMany({
      where: { businessId: context.businessId, id: { in: [...context.branchIds] }, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.supplierPayment.findMany({
      where: {
        businessId: context.businessId,
        branchId: branchId || { in: [...context.branchIds] },
        ...(filter === "reversed" ? { reversal: { isNot: null } }
          : filter === "posted" ? { reversal: null } : {}),
      },
      include: {
        supplier: { select: { name: true } },
        branch: { select: { name: true } },
        recorder: { select: { firstName: true, lastName: true } },
        reversal: { include: { reverser: { select: { firstName: true, lastName: true } } } },
        allocations: {
          where: { purchase: { is: { branchId: { in: [...context.branchIds] } } } },
          include: { purchase: { select: { id: true, supplierInvoiceNumber: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const canReverse = context.permissions.has("supplier_payments.reverse");
  const canViewPurchases = context.permissions.has("purchases.view");
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-6xl space-y-5">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Supplier Payments</h1>
          <p className="mt-1 text-sm text-stone-600">Posted payments and their bill allocations are immutable. Reversals preserve the original history.</p>
        </header>
        {params.error ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Payment could not be reversed. Refresh and verify its current status.</p> : null}
        <form className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-[1fr_1fr_auto]">
          <select name="branch" defaultValue={branchId} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
            <option value="">All accessible branches</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          <select name="status" defaultValue={filter} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
            <option value="all">All payments</option><option value="posted">Posted</option><option value="reversed">Reversed</option>
          </select>
          <button className="rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900">Filter</button>
        </form>
        <section className="space-y-3">
          {payments.length ? payments.map((payment) => (
            <article key={payment.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-stone-900">{payment.supplier.name} · NPR {payment.amount.toFixed(4)}</h2>
                  <p className="mt-1 text-xs text-stone-500">{payment.branch.name} · {formatDate(payment.paymentDate)} · {payment.method}{payment.referenceNumber ? ` · Ref ${payment.referenceNumber}` : ""}</p>
                  <p className="text-xs text-stone-500">Recorded by {payment.recorder.firstName} {payment.recorder.lastName} · {formatDateTime(payment.createdAt)}</p>
                </div>
                <span className={`h-fit rounded-full px-3 py-1 text-xs font-semibold ${payment.reversal ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"}`}>
                  {payment.reversal ? "REVERSED" : "POSTED"}
                </span>
              </div>
              {payment.remarks ? <p className="mt-2 text-sm text-stone-600">{payment.remarks}</p> : null}
              <div className="mt-3 border-t border-stone-100 pt-3">
                <p className="text-xs font-semibold uppercase text-stone-500">Allocations</p>
                <ul className="mt-1 space-y-1 text-sm text-stone-700">
                  {payment.allocations.map((allocation) => (
                    <li key={allocation.id}>
                      {canViewPurchases
                        ? <Link className="text-emerald-900 underline" href={`/purchasing/${allocation.purchase.id}`}>Invoice {allocation.purchase.supplierInvoiceNumber}</Link>
                        : `Invoice ${allocation.purchase.supplierInvoiceNumber}`}
                      {" · "}NPR {allocation.amount.toFixed(4)}
                    </li>
                  ))}
                </ul>
              </div>
              {payment.reversal ? (
                <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">
                  Reversed by {payment.reversal.reverser.firstName} {payment.reversal.reverser.lastName} · {formatDateTime(payment.reversal.reversedAt)} · {payment.reversal.reason}
                </p>
              ) : canReverse ? (
                <form action={reversePaymentAction} className="mt-3 flex flex-wrap gap-2 border-t border-stone-100 pt-3">
                  <input type="hidden" name="paymentId" value={payment.id} />
                  <input name="reason" required maxLength={1000} placeholder="Reason for reversal" className="min-w-[220px] flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm" />
                  <ConfirmSubmitButton className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-800" confirmMessage="Reverse this posted supplier payment? Its original payment and allocations will remain in history.">Reverse payment</ConfirmSubmitButton>
                </form>
              ) : null}
            </article>
          )) : <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">No supplier payments found.</div>}
        </section>
      </div>
    </AppShell>
  );
}
