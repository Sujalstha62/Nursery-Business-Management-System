import { AppShell } from "@/components/layout/app-shell";
import { requireInventoryPageContext } from "@/lib/inventory/page-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency, formatDateTime } from "@/lib/regional";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function param(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

export default async function MovementsPage({ searchParams }: { searchParams: SearchParams }) {
  const context = await requireInventoryPageContext("inventory.movements.view");
  const params = await searchParams;
  const query = param(params.q).trim();
  const branchId = param(params.branch);
  const page = Math.max(1, Number(param(params.page)) || 1);
  const accessibleBranches = [...context.branchIds];
  const filter = {
    businessId: context.businessId,
    branchId: branchId
      ? { in: accessibleBranches.filter((id) => id === branchId) }
      : { in: accessibleBranches },
    ...(query ? {
      OR: [
        { product: { name: { contains: query, mode: "insensitive" as const } } },
        { variant: { name: { contains: query, mode: "insensitive" as const } } },
        { variant: { sku: { contains: query, mode: "insensitive" as const } } },
        { reason: { contains: query, mode: "insensitive" as const } },
      ],
    } : {}),
  };
  const [branches, total, movements] = await Promise.all([
    prisma.branch.findMany({
      where: { businessId: context.businessId, id: { in: accessibleBranches }, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.inventoryMovement.count({ where: filter }),
    prisma.inventoryMovement.findMany({
      where: filter,
      select: {
        id: true,
        recordedAt: true,
        originalAt: true,
        type: true,
        quantityChange: true,
        previousQuantity: true,
        newQuantity: true,
        reason: true,
        sourceType: true,
        unitCost: context.permissions.has("inventory.view_cost"),
        branch: { select: { name: true } },
        product: { select: { name: true } },
        variant: { select: { name: true, sku: true, unit: true } },
        actor: { select: { firstName: true, lastName: true } },
      },
      orderBy: { recordedAt: "desc" },
      skip: (page - 1) * 50,
      take: 50,
    }),
  ]);
  const pageLink = (nextPage: number) => {
    const search = new URLSearchParams();
    if (query) search.set("q", query);
    if (branchId) search.set("branch", branchId);
    search.set("page", String(nextPage));
    return `/inventory/movements?${search.toString()}`;
  };

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Stock Movements</h1>
          <p className="mt-1 text-sm text-stone-600">Permanent, append-only history of authorised inventory changes.</p>
        </header>
        <form method="get" className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-[2fr_1fr_auto]">
          <label className="text-sm font-medium text-stone-700">
            Search product, variant, SKU, or reason
            <input type="search" name="q" defaultValue={query} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
          </label>
          <label className="text-sm font-medium text-stone-700">
            Branch
            <select name="branch" defaultValue={branchId} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
              <option value="">All accessible branches</option>
              {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="self-end rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold">Search</button>
        </form>
        {movements.length ? (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
            <table className="w-full min-w-[850px] text-left text-sm">
              <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-4 py-3">Recorded / original time</th>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3">Movement</th>
                  <th className="px-4 py-3">Change</th>
                  <th className="px-4 py-3">Previous → new</th>
                  <th className="px-4 py-3">Reason / source</th>
                  <th className="px-4 py-3">Responsible</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {movements.map((movement) => (
                  <tr key={movement.id}>
                    <td className="px-4 py-3 text-xs text-stone-600">
                      {formatDateTime(movement.recordedAt)}<span className="block">Event: {formatDateTime(movement.originalAt)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-stone-900">{movement.product.name} · {movement.variant.name}</span>
                      <span className="block text-xs text-stone-500">{movement.variant.sku}</span>
                    </td>
                    <td className="px-4 py-3 text-stone-700">{movement.branch.name}</td>
                    <td className="px-4 py-3 text-stone-700">{movement.type.replaceAll("_", " ")}</td>
                    <td className="px-4 py-3 font-medium text-stone-800">{movement.quantityChange.toString()} {movement.variant.unit}</td>
                    <td className="px-4 py-3 text-stone-700">{movement.previousQuantity.toString()} → {movement.newQuantity.toString()}</td>
                    <td className="px-4 py-3 text-stone-700">
                      {movement.reason}
                      {movement.sourceType ? <span className="block text-xs text-stone-500">Source: {movement.sourceType}</span> : null}
                      {context.permissions.has("inventory.view_cost") && movement.unitCost ? <span className="block text-xs text-stone-500">Unit cost: {formatCurrency(Number(movement.unitCost))}</span> : null}
                    </td>
                    <td className="px-4 py-3 text-stone-700">{movement.actor.firstName} {movement.actor.lastName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">No stock movements have been recorded yet.</div>
        )}
        <nav aria-label="Movement pages" className="flex justify-between">
          {page > 1 ? <a href={pageLink(page - 1)} className="text-sm font-semibold text-emerald-800 underline">Previous</a> : <span />}
          {total > page * 50 ? <a href={pageLink(page + 1)} className="text-sm font-semibold text-emerald-800 underline">Next</a> : null}
        </nav>
      </div>
    </AppShell>
  );
}
