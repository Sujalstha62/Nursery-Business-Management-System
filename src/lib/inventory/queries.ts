import { Prisma } from "@prisma/client";
import type { AuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/prisma";
import type { WarehouseRow } from "@/components/inventory/warehouse-table";

export type WarehouseFilters = {
  search?: string;
  categoryId?: string;
  branchId?: string;
  lowOnly?: boolean;
  page?: number;
};

export async function findWarehouseRows(
  context: AuthContext,
  filters: WarehouseFilters = {},
) {
  const accessibleBranches = [...context.branchIds];
  if (!accessibleBranches.length) return { rows: [] as WarehouseRow[], total: 0 };
  if (filters.branchId && !accessibleBranches.includes(filters.branchId)) {
    return { rows: [] as WarehouseRow[], total: 0 };
  }
  if (filters.categoryId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(filters.categoryId)) {
    return { rows: [] as WarehouseRow[], total: 0 };
  }

  const conditions: Prisma.Sql[] = [
    Prisma.sql`balance.business_id = ${context.businessId}::uuid`,
    Prisma.sql`balance.branch_id IN (${Prisma.join(accessibleBranches.map((id) => Prisma.sql`${id}::uuid`))})`,
  ];
  if (filters.branchId) {
    conditions.push(Prisma.sql`balance.branch_id = ${filters.branchId}::uuid`);
  }
  if (filters.categoryId) {
    conditions.push(Prisma.sql`product.category_id = ${filters.categoryId}::uuid`);
  }
  if (filters.search) {
    const searchTerm = `%${filters.search}%`;
    conditions.push(Prisma.sql`(
      product.name ILIKE ${searchTerm}
      OR variant.name ILIKE ${searchTerm}
      OR variant.sku ILIKE ${searchTerm}
    )`);
  }
  if (filters.lowOnly) {
    conditions.push(Prisma.sql`balance.quantity <= balance.low_stock_threshold`);
  }
  const where = Prisma.join(conditions, " AND ");
  const canSeeCost = context.permissions.has("inventory.view_cost");
  const canSeeValuation = context.permissions.has("inventory.view_valuation");
  const averageCostSelect = canSeeCost || canSeeValuation
    ? Prisma.sql`balance.average_cost::text`
    : Prisma.sql`NULL::text`;
  const sellingPriceSelect = context.permissions.has("products.view_price")
    ? Prisma.sql`variant.selling_price::text`
    : Prisma.sql`NULL::text`;
  const totalRows = await prisma.$queryRaw<Array<{ total: number }>>`
    SELECT count(DISTINCT product.id)::int AS total
    FROM public.inventory_balances balance
    JOIN public.product_variants variant
      ON variant.business_id = balance.business_id AND variant.id = balance.variant_id
    JOIN public.products product
      ON product.business_id = variant.business_id AND product.id = variant.product_id
    WHERE ${where}
      AND variant.is_active = true AND product.is_active = true
  `;
  const pageSize = 50;
  const page = Math.max(1, filters.page ?? 1);
  const records = await prisma.$queryRaw<WarehouseRow[]>`
    WITH page_products AS (
      SELECT product.id, product.name
      FROM public.inventory_balances balance
      JOIN public.product_variants variant
        ON variant.business_id = balance.business_id AND variant.id = balance.variant_id
      JOIN public.products product
        ON product.business_id = variant.business_id AND product.id = variant.product_id
      WHERE ${where}
        AND variant.is_active = true AND product.is_active = true
      GROUP BY product.id, product.name
      ORDER BY product.name ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT
      product.id::text AS "productId",
      product.name AS "productName",
      category.name AS "categoryName",
      variant.id::text AS "variantId",
      variant.name AS "variantName",
      variant.sku AS "sku",
      variant.unit AS "unit",
      branch.id::text AS "branchId",
      branch.name AS "branchName",
      balance.quantity::text AS "quantity",
      balance.low_stock_threshold::text AS "threshold",
      ${averageCostSelect} AS "averageCost",
      ${sellingPriceSelect} AS "sellingPrice"
    FROM public.inventory_balances balance
    JOIN public.product_variants variant
      ON variant.business_id = balance.business_id AND variant.id = balance.variant_id
    JOIN public.products product
      ON product.business_id = variant.business_id AND product.id = variant.product_id
    JOIN public.product_categories category
      ON category.business_id = product.business_id AND category.id = product.category_id
    JOIN public.branches branch
      ON branch.business_id = balance.business_id AND branch.id = balance.branch_id
    JOIN page_products selected ON selected.id = product.id
    WHERE ${where}
      AND variant.is_active = true AND product.is_active = true
    ORDER BY product.name ASC, variant.name ASC, branch.name ASC
  `;
  return { rows: records, total: totalRows[0]?.total ?? 0 };
}
