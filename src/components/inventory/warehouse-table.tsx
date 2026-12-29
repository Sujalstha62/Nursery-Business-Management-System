import { Prisma } from "@prisma/client";
import { formatCurrency } from "@/lib/regional";
import { setLowStockThreshold } from "@/app/inventory/inventory-actions";

export type WarehouseRow = {
  productId: string;
  productName: string;
  categoryName: string;
  variantId: string;
  variantName: string;
  sku: string;
  unit: string;
  branchId: string;
  branchName: string;
  quantity: string;
  threshold: string;
  averageCost: string | null;
  sellingPrice: string | null;
};

export function WarehouseTable({
  rows,
  canSeeCost,
  canSeePrice,
  canSeeValuation,
  canEditThreshold,
  page,
  total,
  previousHref,
  nextHref,
}: {
  rows: WarehouseRow[];
  canSeeCost: boolean;
  canSeePrice: boolean;
  canSeeValuation: boolean;
  canEditThreshold: boolean;
  page: number;
  total: number;
  previousHref?: string;
  nextHref?: string;
}) {
  const groups = new Map<string, WarehouseRow[]>();
  for (const row of rows) {
    const group = groups.get(row.productId) ?? [];
    group.push(row);
    groups.set(row.productId, group);
  }

  if (rows.length === 0) {
    return <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">
      No stock records match these filters.
    </div>;
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">{total} product{total === 1 ? "" : "s"} matching these filters</p>
      {[...groups.entries()].map(([productId, productRows]) => {
        const first = productRows[0];
        const totalQuantity = productRows.reduce(
          (sum, row) => sum.plus(row.quantity),
          new Prisma.Decimal(0),
        );
        const totalValue = productRows.reduce((sum, row) => {
          if (!row.averageCost) return sum;
          return sum.plus(new Prisma.Decimal(row.quantity).mul(row.averageCost));
        }, new Prisma.Decimal(0));
        const lowCount = productRows.filter((row) =>
          new Prisma.Decimal(row.quantity).lte(row.threshold),
        ).length;

        return (
          <details key={productId} className="rounded-xl border border-emerald-100 bg-white">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4">
              <span>
                <span className="font-semibold text-stone-950">{first.productName}</span>
                <span className="ml-2 text-sm text-stone-500">{first.categoryName} · {productRows.length} variant{productRows.length === 1 ? "" : "s"}</span>
              </span>
              <span className="flex flex-wrap items-center gap-3 text-sm">
                <span className="font-medium text-stone-800">{totalQuantity.toString()} total</span>
                {canSeeValuation ? <span className="text-stone-600">{formatCurrency(totalValue.toNumber())} stock value</span> : null}
                {lowCount ? <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">{lowCount} low</span> : null}
              </span>
            </summary>
            <div className="overflow-x-auto border-t border-stone-100">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="px-4 py-3">Variant / SKU</th>
                    <th className="px-4 py-3">Branch</th>
                    <th className="px-4 py-3">On hand</th>
                    <th className="px-4 py-3">Threshold</th>
                    {canSeeCost ? <th className="px-4 py-3">Avg. cost</th> : null}
                    {canSeePrice ? <th className="px-4 py-3">Price</th> : null}
                    {canSeeValuation ? <th className="px-4 py-3">Value</th> : null}
                    {canEditThreshold ? <th className="px-4 py-3">Update threshold</th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {productRows.map((row) => {
                    const isLow = new Prisma.Decimal(row.quantity).lte(row.threshold);
                    return (
                      <tr key={`${row.variantId}-${row.branchId}`}>
                        <td className="px-4 py-3">
                          <span className="font-medium text-stone-900">{row.variantName}</span>
                          <span className="block text-xs text-stone-500">{row.sku}</span>
                        </td>
                        <td className="px-4 py-3 text-stone-700">{row.branchName}</td>
                        <td className={`px-4 py-3 font-medium ${isLow ? "text-amber-800" : "text-stone-800"}`}>
                          {row.quantity} {row.unit}{isLow ? " · Low" : ""}
                        </td>
                        <td className="px-4 py-3 text-stone-700">{row.threshold} {row.unit}</td>
                        {canSeeCost ? <td className="px-4 py-3 text-stone-700">{row.averageCost ? formatCurrency(Number(row.averageCost)) : "Not recorded"}</td> : null}
                        {canSeePrice ? <td className="px-4 py-3 text-stone-700">{formatCurrency(Number(row.sellingPrice))}</td> : null}
                        {canSeeValuation ? <td className="px-4 py-3 text-stone-700">{row.averageCost ? formatCurrency(Number(new Prisma.Decimal(row.quantity).mul(row.averageCost).toString())) : "Not recorded"}</td> : null}
                        {canEditThreshold ? (
                          <td className="px-4 py-3">
                            <form action={setLowStockThreshold} className="flex items-center gap-2">
                              <input type="hidden" name="branchId" value={row.branchId} />
                              <input type="hidden" name="variantId" value={row.variantId} />
                              <label className="sr-only" htmlFor={`threshold-${row.variantId}-${row.branchId}`}>Low stock threshold</label>
                              <input id={`threshold-${row.variantId}-${row.branchId}`} name="threshold" type="number" min="0" step="0.001" defaultValue={row.threshold} className="w-24 rounded border border-stone-300 px-2 py-1" />
                              <button className="rounded border border-stone-300 px-2 py-1 text-xs font-semibold">Save</button>
                            </form>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
      <nav aria-label="Inventory pages" className="flex justify-between">
        {page > 1 && previousHref ? <a href={previousHref} className="text-sm font-semibold text-emerald-800 underline">Previous 50 products</a> : <span />}
        {page * 50 < total && nextHref ? <a href={nextHref} className="text-sm font-semibold text-emerald-800 underline">Next 50 products</a> : null}
      </nav>
    </div>
  );
}
