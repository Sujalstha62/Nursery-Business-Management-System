import { notFound } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { saveSupplier } from "@/app/purchasing/actions";
import { prisma } from "@/lib/prisma";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";
import { formatDate } from "@/lib/regional";

export default async function SupplierDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ supplierId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requirePurchasingPageContext("suppliers.view");
  const { supplierId } = await params;
  const query = await searchParams;
  const supplier = await prisma.supplier.findFirst({
    where: { id: supplierId, businessId: context.businessId },
  });
  if (!supplier) notFound();

  const purchases = context.permissions.has("purchases.view")
    ? await prisma.purchase.findMany({
      where: {
        businessId: context.businessId,
        supplierId: supplier.id,
        branchId: { in: [...context.branchIds] },
      },
      include: { branch: { select: { name: true } } },
      orderBy: { invoiceDate: "desc" },
    })
    : [];
  const canManage = context.permissions.has("suppliers.manage");
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-5xl space-y-5">
        <header>
          <Link href="/purchasing/suppliers" className="text-sm text-emerald-800 underline">Suppliers</Link>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">{supplier.name}</h1>
          <p className="mt-1 text-sm text-stone-600">{supplier.isActive ? "Active" : "Inactive"} · Shared across this business</p>
        </header>
        {query.error ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Supplier details could not be saved. Check for duplicate names and try again.</p> : null}
        {canManage ? (
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <h2 className="font-semibold text-stone-900">Edit supplier</h2>
            <form action={saveSupplier} className="mt-4 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={supplier.id} />
              <label className="text-sm font-medium text-stone-700">Supplier name
                <input name="name" defaultValue={supplier.name} maxLength={160} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">Phone
                <input name="phone" defaultValue={supplier.phone ?? ""} maxLength={80} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">Contact person
                <input name="contactPerson" defaultValue={supplier.contactPerson ?? ""} maxLength={160} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">Address
                <input name="address" defaultValue={supplier.address ?? ""} maxLength={500} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700 sm:col-span-2">Remarks
                <textarea name="remarks" defaultValue={supplier.remarks ?? ""} rows={2} maxLength={2000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input name="isActive" type="checkbox" defaultChecked={supplier.isActive} className="size-4 accent-emerald-800" /> Active supplier
              </label>
              <button className="justify-self-start rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Save supplier</button>
            </form>
          </section>
        ) : null}
        <section className="rounded-xl border border-stone-200 bg-white p-5">
          <h2 className="font-semibold text-stone-900">Supplier details</h2>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-stone-500">Contact person</dt><dd>{supplier.contactPerson ?? "—"}</dd></div>
            <div><dt className="text-stone-500">Phone</dt><dd>{supplier.phone ?? "—"}</dd></div>
            <div><dt className="text-stone-500">Address</dt><dd>{supplier.address ?? "—"}</dd></div>
            <div><dt className="text-stone-500">Remarks</dt><dd>{supplier.remarks ?? "—"}</dd></div>
          </dl>
        </section>
        {context.permissions.has("purchases.view") ? (
          <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
            <h2 className="p-4 font-semibold text-stone-900">Purchase history</h2>
            {purchases.length ? (
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                  <tr><th className="px-4 py-3">Invoice</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Branch</th><th className="px-4 py-3">Total</th><th className="px-4 py-3">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {purchases.map((purchase) => (
                    <tr key={purchase.id}>
                      <td className="px-4 py-3"><Link href={`/purchasing/${purchase.id}`} className="text-emerald-900 underline">{purchase.supplierInvoiceNumber}</Link></td>
                      <td className="px-4 py-3">{formatDate(purchase.invoiceDate)}</td>
                      <td className="px-4 py-3">{purchase.branch.name}</td>
                      <td className="px-4 py-3">NPR {purchase.total.toFixed(4)}</td>
                      <td className="px-4 py-3">{purchase.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="px-4 pb-5 text-sm text-stone-600">No purchase history in your accessible branches.</p>}
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
