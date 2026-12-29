import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { requireBranch } from "@/lib/auth/context";
import { prisma } from "@/lib/prisma";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";
import { formatDate } from "@/lib/regional";

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requirePurchasingPageContext("purchases.view");
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const branchId = typeof params.branch === "string" ? params.branch : "";
  if (branchId) requireBranch(context, branchId);
  const [branches, purchases] = await Promise.all([
    prisma.branch.findMany({
      where: { businessId: context.businessId, id: { in: [...context.branchIds] }, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.purchase.findMany({
      where: {
        businessId: context.businessId,
        branchId: branchId || { in: [...context.branchIds] },
        ...(query ? {
          OR: [
            { supplierInvoiceNumber: { contains: query, mode: "insensitive" } },
            { supplier: { name: { contains: query, mode: "insensitive" } } },
          ],
        } : {}),
      },
      include: {
        supplier: { select: { name: true } },
        branch: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
            <h1 className="mt-1 text-2xl font-semibold text-stone-950">Purchases</h1>
            <p className="mt-1 text-sm text-stone-600">Drafts and submitted bills do not post stock or supplier payable.</p>
          </div>
          {context.permissions.has("purchases.create") ? (
            <Link href="/purchasing/new" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Create purchase</Link>
          ) : null}
        </header>
        <form className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-[1fr_220px_auto]">
          <input name="q" defaultValue={query} placeholder="Search supplier or invoice" className="rounded-lg border border-stone-300 px-3 py-2 text-sm" />
          <select name="branch" defaultValue={branchId} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
            <option value="">All accessible branches</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          <button className="rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900">Filter</button>
        </form>
        <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          {purchases.length ? (
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                <tr><th className="px-4 py-3">Invoice</th><th className="px-4 py-3">Supplier</th><th className="px-4 py-3">Branch</th><th className="px-4 py-3">Invoice date</th><th className="px-4 py-3">Total</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {purchases.map((purchase) => (
                  <tr key={purchase.id}>
                    <td className="px-4 py-3"><Link href={`/purchasing/${purchase.id}`} className="font-semibold text-emerald-900 underline">{purchase.supplierInvoiceNumber}</Link></td>
                    <td className="px-4 py-3">{purchase.supplier.name}</td>
                    <td className="px-4 py-3">{purchase.branch.name}</td>
                    <td className="px-4 py-3">{formatDate(purchase.invoiceDate)}</td>
                    <td className="px-4 py-3">NPR {purchase.total.toFixed(4)}</td>
                    <td className="px-4 py-3"><span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold">{purchase.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="p-8 text-center text-sm text-stone-600">No purchases match this search.</p>}
        </section>
      </div>
    </AppShell>
  );
}
