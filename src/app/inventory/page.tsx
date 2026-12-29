import { AppShell } from "@/components/layout/app-shell";
import { WarehouseTable } from "@/components/inventory/warehouse-table";
import { findWarehouseRows } from "@/lib/inventory/queries";
import { requireInventoryPageContext } from "@/lib/inventory/page-access";
import { findAccessibleBranches } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function param(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

export default async function WarehousePage({ searchParams }: { searchParams: SearchParams }) {
  const context = await requireInventoryPageContext("inventory.view");
  const params = await searchParams;
  const query = param(params.q).trim();
  const categoryId = param(params.category);
  const branchId = param(params.branch);
  const page = Math.max(1, Number(param(params.page)) || 1);
  const [branches, categories, inventory] = await Promise.all([
    findAccessibleBranches(context),
    prisma.productCategory.findMany({
      where: { businessId: context.businessId, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    findWarehouseRows(context, { search: query, categoryId, branchId, page }),
  ]);
  const filters = new URLSearchParams();
  if (query) filters.set("q", query);
  if (categoryId) filters.set("category", categoryId);
  if (branchId) filters.set("branch", branchId);
  const pageLink = (number: number) => {
    const next = new URLSearchParams(filters);
    next.set("page", String(number));
    return `/inventory?${next.toString()}`;
  };
  const error = param(params.error);

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Inventory / Warehouse</h1>
          <p className="mt-1 text-sm text-stone-600">Branch-level stock balances, with consolidated totals across your accessible branches.</p>
        </header>
        {error ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Check the threshold value and try again.</p> : null}
        <form method="get" className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium text-stone-700">
            Search name or SKU
            <input type="search" name="q" defaultValue={query} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
          </label>
          <label className="text-sm font-medium text-stone-700">
            Category
            <select name="category" defaultValue={categoryId} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
              <option value="">All categories</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-stone-700">
            Branch
            <select name="branch" defaultValue={branchId} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
              <option value="">All accessible branches</option>
              {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="self-end rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-800">Apply filters</button>
        </form>
        <WarehouseTable
          rows={inventory.rows}
          canSeeCost={context.permissions.has("inventory.view_cost")}
          canSeePrice={context.permissions.has("products.view_price")}
          canSeeValuation={context.permissions.has("inventory.view_valuation")}
          canEditThreshold={context.permissions.has("inventory.threshold.edit")}
          page={page}
          total={inventory.total}
          previousHref={page > 1 ? pageLink(page - 1) : undefined}
          nextHref={page * 50 < inventory.total ? pageLink(page + 1) : undefined}
        />
      </div>
    </AppShell>
  );
}
