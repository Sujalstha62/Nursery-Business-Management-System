import Link from "next/link";
import type { Supplier } from "@prisma/client";
import { AppShell } from "@/components/layout/app-shell";
import { saveSupplier } from "@/app/purchasing/actions";
import { prisma } from "@/lib/prisma";
import { requirePurchasingPageContext } from "@/lib/purchasing/page-access";

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; error?: string }>;
}) {
  const context = await requirePurchasingPageContext("suppliers.view");
  const params = await searchParams;
  const query = params.q?.trim() ?? "";
  const [suppliers, canManage] = await Promise.all([
    prisma.supplier.findMany({
      where: {
        businessId: context.businessId,
        ...(query ? { name: { contains: query, mode: "insensitive" as const } } : {}),
      },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    }),
    Promise.resolve(context.permissions.has("suppliers.manage")),
  ]);
  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-6xl space-y-5">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Suppliers</h1>
          <p className="mt-1 text-sm text-stone-600">Supplier profiles are shared across branches in this business.</p>
        </header>
        {params.error ? (
          <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {params.error === "duplicate" ? "A supplier with this name already exists." : "Check the supplier fields and try again."}
          </p>
        ) : null}
        <form className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-4">
          <input name="q" defaultValue={query} placeholder="Search supplier name" className="min-w-[220px] flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm" />
          <button className="rounded-lg border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900">Search</button>
        </form>
        {canManage ? (
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <h2 className="font-semibold text-stone-900">Add supplier</h2>
            <form action={saveSupplier} className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium text-stone-700">Supplier name
                <input name="name" maxLength={160} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">Phone
                <input name="phone" maxLength={80} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">Contact person
                <input name="contactPerson" maxLength={160} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">Address
                <input name="address" maxLength={500} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700 sm:col-span-2">Remarks
                <textarea name="remarks" rows={2} maxLength={2000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input name="isActive" type="checkbox" defaultChecked className="size-4 accent-emerald-800" /> Active supplier
              </label>
              <button className="justify-self-start rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Save supplier</button>
            </form>
          </section>
        ) : null}
        <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          {suppliers.length ? (
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                <tr><th className="px-4 py-3">Supplier</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {suppliers.map((supplier: Supplier) => (
                  <tr key={supplier.id}>
                    <td className="px-4 py-3"><Link href={`/purchasing/suppliers/${supplier.id}`} className="font-semibold text-emerald-900 underline">{supplier.name}</Link></td>
                    <td className="px-4 py-3">{supplier.contactPerson ?? "—"}</td>
                    <td className="px-4 py-3">{supplier.phone ?? "—"}</td>
                    <td className="px-4 py-3">{supplier.isActive ? "Active" : "Inactive"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="p-8 text-center text-sm text-stone-600">No suppliers found.</p>}
        </section>
      </div>
    </AppShell>
  );
}
