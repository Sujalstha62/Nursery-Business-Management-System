import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Prisma } from "@prisma/client";
import { AppShell } from "@/components/layout/app-shell";
import { BillPaymentForm } from "@/components/purchasing/bill-payment-form";
import { requireBranch } from "@/lib/auth/context";
import { prisma } from "@/lib/prisma";
import { DEFAULT_REGIONAL_SETTINGS, formatDate } from "@/lib/regional";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";

export default async function SupplierDuesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requirePurchasingPageContext("supplier_payments.view");
  const params = await searchParams;
  const branchId = typeof params.branch === "string" ? params.branch : "";
  const supplierId = typeof params.supplier === "string" ? params.supplier : "";
  const filter = typeof params.status === "string" ? params.status : "outstanding";
  if (branchId) requireBranch(context, branchId);
  const [branches, suppliers, bills] = await Promise.all([
    prisma.branch.findMany({
      where: { businessId: context.businessId, id: { in: [...context.branchIds] }, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.supplier.findMany({
      where: { businessId: context.businessId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.purchase.findMany({
      where: {
        businessId: context.businessId,
        status: "RECEIVED",
        branchId: branchId || { in: [...context.branchIds] },
        ...(supplierId ? { supplierId } : {}),
      },
      include: {
        supplier: { select: { id: true, name: true } },
        branch: { select: { name: true } },
        payable: true,
        allocations: {
          include: {
            payment: {
              select: {
                paymentDate: true,
                method: true,
                reversal: { select: { reversedAt: true, reason: true } },
              },
            },
          },
        },
      },
      orderBy: [{ dueDate: "asc" }, { invoiceDate: "asc" }],
    }),
  ]);
  if (supplierId && !suppliers.some((supplier) => supplier.id === supplierId)) {
    return (
      <AppShell email={context.email} permissions={[...context.permissions]}>
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">Supplier filter is not available in this business.</p>
      </AppShell>
    );
  }
  const localToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_REGIONAL_SETTINGS.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const rows = bills.map((purchase) => {
    if (!purchase.payable) throw new Error("Received purchase is missing its immutable payable record.");
    const paid = purchase.allocations
      .filter(({ payment }) => !payment.reversal)
      .reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const total = purchase.payable.amount;
    const outstanding = total.minus(paid);
    const overdue = outstanding.greaterThan(0)
      && purchase.dueDate !== null
      && purchase.dueDate.toISOString().slice(0, 10) < localToday;
    return { purchase, paid, total, outstanding, overdue };
  });
  const visibleRows = rows.filter((row) =>
    filter === "paid" ? row.outstanding.isZero()
      : filter === "overdue" ? row.overdue
        : row.outstanding.greaterThan(0),
  );
  const totalOutstanding = rows.reduce(
    (sum, row) => sum.plus(row.outstanding),
    new Prisma.Decimal(0),
  );
  const supplierTotals = new Map<string, { name: string; amount: Prisma.Decimal }>();
  for (const row of rows) {
    const current = supplierTotals.get(row.purchase.supplierId) ?? {
      name: row.purchase.supplier.name,
      amount: new Prisma.Decimal(0),
    };
    current.amount = current.amount.plus(row.outstanding);
    supplierTotals.set(row.purchase.supplierId, current);
  }
  const canRecord = context.permissions.has("supplier_payments.record");
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-7xl space-y-5">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Supplier Dues</h1>
          <p className="mt-1 text-sm text-stone-600">Balances are derived from received bills, immutable allocations, and payment reversals.</p>
        </header>
        {params.error ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Payment could not be posted. Check that the amount is positive and does not exceed the bill balance.</p> : null}
        <div className="rounded-xl border border-emerald-100 bg-white p-5">
          <p className="text-sm text-stone-600">Total outstanding payable</p>
          <p className="mt-1 text-3xl font-semibold text-stone-950">NPR {totalOutstanding.toFixed(4)}</p>
        </div>
        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="font-semibold text-stone-900">Supplier-wise outstanding</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[...supplierTotals.entries()].map(([id, supplier]) => (
              <p key={id} className="flex justify-between gap-3 rounded-lg bg-stone-50 px-3 py-2 text-sm">
                <span>{supplier.name}</span><strong>NPR {supplier.amount.toFixed(4)}</strong>
              </p>
            ))}
            {supplierTotals.size === 0 ? <p className="text-sm text-stone-600">No received bills.</p> : null}
          </div>
        </section>
        <form className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-3">
          <select name="branch" defaultValue={branchId} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
            <option value="">All accessible branches</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          <select name="supplier" defaultValue={supplierId} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
            <option value="">All suppliers</option>
            {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
          <div className="flex gap-2">
            <select name="status" defaultValue={filter} className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
              <option value="outstanding">Outstanding</option>
              <option value="paid">Paid</option>
              <option value="overdue">Overdue</option>
            </select>
            <button className="rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900">Filter</button>
          </div>
        </form>
        <div className="space-y-3">
          {visibleRows.length ? visibleRows.map(({ purchase, paid, total, outstanding, overdue }) => (
            <article key={purchase.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  {context.permissions.has("purchases.view") ? (
                    <Link href={`/purchasing/${purchase.id}`} className="font-semibold text-emerald-900 underline">{purchase.supplier.name} · Invoice {purchase.supplierInvoiceNumber}</Link>
                  ) : <p className="font-semibold text-stone-900">{purchase.supplier.name} · Invoice {purchase.supplierInvoiceNumber}</p>}
                  <p className="mt-1 text-xs text-stone-500">{purchase.branch.name} · Invoice {formatDate(purchase.invoiceDate)} · Due {purchase.dueDate ? formatDate(purchase.dueDate) : "not set"}</p>
                </div>
                {overdue ? <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-semibold text-rose-800">Overdue</span> : null}
              </div>
              <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-stone-500">Original bill</dt><dd>NPR {total.toFixed(4)}</dd></div>
                <div><dt className="text-xs text-stone-500">Amount paid</dt><dd>NPR {paid.toFixed(4)}</dd></div>
                <div><dt className="text-xs text-stone-500">Remaining</dt><dd className="font-semibold">NPR {outstanding.toFixed(4)}</dd></div>
              </dl>
              {purchase.allocations.length ? (
                <div className="mt-3 border-t border-stone-100 pt-3">
                  <p className="text-xs font-semibold uppercase text-stone-500">Payment history</p>
                  <ul className="mt-1 space-y-1 text-xs text-stone-600">
                    {purchase.allocations.map((allocation) => (
                      <li key={allocation.id}>
                        {formatDate(allocation.payment.paymentDate)} · {allocation.payment.method} · NPR {allocation.amount.toFixed(4)}
                        {allocation.payment.reversal
                          ? ` · Reversed ${formatDate(allocation.payment.reversal.reversedAt)}: ${allocation.payment.reversal.reason}`
                          : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {canRecord && outstanding.greaterThan(0) ? (
                <BillPaymentForm
                  supplierId={purchase.supplierId}
                  branchId={purchase.branchId}
                  purchaseId={purchase.id}
                  maximum={outstanding.toFixed(4)}
                  idempotencyKey={randomUUID()}
                  today={localToday}
                />
              ) : null}
            </article>
          )) : <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">No bills match this filter.</div>}
        </div>
      </div>
    </AppShell>
  );
}
