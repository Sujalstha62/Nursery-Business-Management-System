import { AppShell } from "@/components/layout/app-shell";
import { ImageUploadField } from "@/components/inventory/image-upload-field";
import { CategoryAttributeFields } from "@/components/inventory/category-attribute-fields";
import { Prisma } from "@prisma/client";
import { createProduct, createVariant, saveAttributeDefinition, saveCategory, setProductActive, setVariantActive, updateProduct, updateVariant } from "@/app/inventory/catalogue-actions";
import { requireInventoryPageContext } from "@/lib/inventory/page-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/regional";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function textParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

function Field({
  label,
  name,
  value,
  required = false,
  type = "text",
  min,
  step,
}: {
  label: string;
  name: string;
  value?: string;
  required?: boolean;
  type?: string;
  min?: string;
  step?: string;
}) {
  return (
    <label className="block text-sm font-medium text-stone-700">
      {label}
      <input name={name} type={type} defaultValue={value} required={required} min={min} step={step}
        className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal" />
    </label>
  );
}

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const context = await requireInventoryPageContext("products.view");
  const params = await searchParams;
  const search = textParam(params.q).trim();
  const categoryFilter = textParam(params.category);
  const status = ["active", "inactive", "all"].includes(textParam(params.status))
    ? textParam(params.status)
    : "active";
  const page = Math.max(1, Number(textParam(params.page)) || 1);
  const canCreate = context.permissions.has("products.create");
  const canEdit = context.permissions.has("products.edit");
  const canManageCategories = context.permissions.has("products.manage_categories");
  const canChangePrice = context.permissions.has("products.price.change");
  const canChangeCost = context.permissions.has("products.cost.change");
  const canSeeCost = context.permissions.has("inventory.view_cost");
  const canSeePrice = context.permissions.has("products.view_price");

  const [categories, total, products] = await Promise.all([
    prisma.productCategory.findMany({
      where: { businessId: context.businessId },
      include: { attributeDefinitions: { orderBy: { label: "asc" } } },
      orderBy: { name: "asc" },
    }),
    prisma.product.count({
      where: {
        businessId: context.businessId,
        isActive: status === "all" ? undefined : status === "active",
        categoryId: categoryFilter || undefined,
        ...(search ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { variants: { some: { sku: { contains: search, mode: "insensitive" } } } },
          ],
        } : {}),
      },
    }),
    prisma.product.findMany({
      where: {
        businessId: context.businessId,
        isActive: status === "all" ? undefined : status === "active",
        categoryId: categoryFilter || undefined,
        ...(search ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { variants: { some: { sku: { contains: search, mode: "insensitive" } } } },
          ],
        } : {}),
      },
      include: {
        category: { select: { name: true } },
        attributeValues: {
          include: { definition: { select: { label: true } } },
          orderBy: { definition: { label: "asc" } },
        },
        variants: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            name: true,
            sku: true,
            unit: true,
            isDefault: true,
            isActive: true,
            description: true,
            imageUrl: true,
            attributeValues: {
              include: { definition: { select: { label: true } } },
              orderBy: { definition: { label: "asc" } },
            },
            ...(canSeeCost ? { purchaseCost: true } : {}),
            ...(canSeePrice ? { sellingPrice: true } : {}),
            balances: {
              where: { businessId: context.businessId, branchId: { in: [...context.branchIds] } },
              select: {
                id: true,
                quantity: true,
                branch: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: { name: "asc" },
      skip: (page - 1) * 30,
      take: 30,
    }),
  ]);
  const activeCategories = categories.filter(({ isActive }) => isActive);
  const error = textParam(params.error);

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Product Catalogue</h1>
          <p className="mt-1 text-sm text-stone-600">Manage products and independently tracked variants.</p>
        </header>

        {error ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          {error === "duplicate"
            ? "That SKU, category name, or attribute key is already in use. Choose a unique value."
            : error === "attribute"
              ? "Check the required attribute values and their configured types."
              : error === "attribute-definition"
                ? "Check the attribute definition and its configured options."
                : "Check the submitted category or product details and try again."}
        </p> : null}

        {canCreate ? (
          <details className="rounded-xl border border-emerald-100 bg-white p-5">
            <summary className="cursor-pointer font-semibold text-stone-900">Add a product</summary>
            <form action={createProduct} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Product name" name="name" required />
              <CategoryAttributeFields categories={activeCategories} mode="both" idPrefix="new-product" />
              <Field label="Unit" name="unit" value="each" required />
              {canChangeCost ? (
                <Field label={`Purchase cost (optional, NPR)${canSeeCost ? "" : " — enter a value"}`} name="purchaseCost" type="number" min="0" step="0.0001" />
              ) : <input type="hidden" name="purchaseCost" value="" />}
              {canChangePrice ? (
                <Field label={`Selling price (NPR)${canSeePrice ? "" : " — enter a value"}`} name="sellingPrice" type="number" min="0" step="0.0001" value={canSeePrice ? "0" : ""} required />
              ) : <input type="hidden" name="sellingPrice" value="0" />}
              {canChangePrice ? <Field label="Price-change reason (optional)" name="priceChangeReason" /> : null}
              {canChangePrice ? <Field label="Price-change reason (optional)" name="priceChangeReason" /> : null}
              <ImageUploadField />
              <label className="block text-sm font-medium text-stone-700 sm:col-span-2">
                Description
                <textarea name="description" rows={2} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal" />
              </label>
              <button className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900">
                Create product and default variant
              </button>
            </form>
          </details>
        ) : null}

        {canManageCategories ? (
          <details className="rounded-xl border border-stone-200 bg-white p-5">
            <summary className="cursor-pointer font-semibold text-stone-900">Manage categories</summary>
            <form action={saveCategory} className="mt-4 grid gap-3 sm:grid-cols-[1fr_2fr_auto_auto]">
              <Field label="New category" name="name" required />
              <Field label="Description" name="description" />
              <label className="flex items-end gap-2 pb-2 text-sm text-stone-700">
                <input type="checkbox" name="isActive" defaultChecked /> Active
              </label>
              <button className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-900">Add category</button>
            </form>
            <div className="mt-4 space-y-3">
              {categories.map((category) => (
                <div key={category.id} className="space-y-3 rounded-lg border border-stone-100 p-3">
                  <form action={saveCategory} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto_auto]">
                    <input type="hidden" name="id" value={category.id} />
                    <Field label="Name" name="name" value={category.name} required />
                    <Field label="Description" name="description" value={category.description ?? ""} />
                    <label className="flex items-end gap-2 pb-2 text-sm text-stone-700">
                      <input type="checkbox" name="isActive" defaultChecked={category.isActive} /> Active
                    </label>
                    <button className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-800">Save</button>
                  </form>
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold text-stone-800">
                      Category attributes ({category.attributeDefinitions.length})
                    </summary>
                    <form action={saveAttributeDefinition} className="mt-3 grid gap-3 rounded-lg bg-stone-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
                      <input type="hidden" name="categoryId" value={category.id} />
                      <Field label="Key (lowercase, e.g. pot_size)" name="key" required />
                      <Field label="Attribute label" name="label" required />
                      <label className="block text-sm font-medium text-stone-700">
                        Value type
                        <select name="valueType" defaultValue="TEXT" className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                          <option value="TEXT">Text</option><option value="NUMBER">Number</option>
                          <option value="BOOLEAN">Yes / no</option><option value="OPTION">Predefined options</option>
                        </select>
                      </label>
                      <label className="block text-sm font-medium text-stone-700">
                        Applies to
                        <select name="scope" defaultValue="BOTH" className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                          <option value="PRODUCT">Product</option><option value="VARIANT">Variant</option><option value="BOTH">Product and variant</option>
                        </select>
                      </label>
                      <label className="block text-sm font-medium text-stone-700 sm:col-span-2">
                        Options (one per line; for predefined options)
                        <textarea name="options" rows={2} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
                      </label>
                      <label className="flex items-center gap-2 text-sm text-stone-700">
                        <input type="checkbox" name="isRequired" /> Required
                      </label>
                      <input type="hidden" name="isActive" value="on" />
                      <button className="rounded-lg border border-emerald-700 px-3 py-2 text-sm font-semibold text-emerald-900">
                        Add attribute
                      </button>
                    </form>
                    <div className="mt-3 space-y-2">
                      {category.attributeDefinitions.map((definition) => (
                        <form key={definition.id} action={saveAttributeDefinition} className="grid gap-2 rounded-lg border border-stone-100 p-3 sm:grid-cols-2 lg:grid-cols-4">
                          <input type="hidden" name="id" value={definition.id} />
                          <input type="hidden" name="categoryId" value={category.id} />
                          <Field label="Key" name="key" value={definition.key} required />
                          <Field label="Label" name="label" value={definition.label} required />
                          <label className="block text-sm font-medium text-stone-700">
                            Value type
                            <select name="valueType" defaultValue={definition.valueType} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                              <option value="TEXT">Text</option><option value="NUMBER">Number</option>
                              <option value="BOOLEAN">Yes / no</option><option value="OPTION">Predefined options</option>
                            </select>
                          </label>
                          <label className="block text-sm font-medium text-stone-700">
                            Applies to
                            <select name="scope" defaultValue={definition.scope} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                              <option value="PRODUCT">Product</option><option value="VARIANT">Variant</option><option value="BOTH">Product and variant</option>
                            </select>
                          </label>
                          <label className="block text-sm font-medium text-stone-700 sm:col-span-2">
                            Options (one per line)
                            <textarea name="options" rows={2} defaultValue={definition.options.join("\n")} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
                          </label>
                          <label className="flex items-center gap-2 text-sm text-stone-700">
                            <input type="checkbox" name="isRequired" defaultChecked={definition.isRequired} /> Required
                          </label>
                          <label className="flex items-center gap-2 text-sm text-stone-700">
                            <input type="checkbox" name="isActive" defaultChecked={definition.isActive} /> Active
                          </label>
                          <button className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold">Save attribute</button>
                        </form>
                      ))}
                    </div>
                  </details>
                </div>
              ))}
            </div>
          </details>
        ) : null}

        <form method="get" className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-4">
          <label className="text-sm font-medium text-stone-700">
            Search products or SKU
            <input name="q" type="search" defaultValue={search} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
          </label>
          <label className="text-sm font-medium text-stone-700">
            Category
            <select name="category" defaultValue={categoryFilter} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
              <option value="">All categories</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-stone-700">
            Status
            <select name="status" defaultValue={status} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
              <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
            </select>
          </label>
          <button className="self-end rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-800">Apply filters</button>
        </form>

        <section className="space-y-3">
          <p className="text-sm text-stone-600">{total} product{total === 1 ? "" : "s"} · showing up to 30 per page</p>
          {products.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">
              No products match these filters. Create a product or change your search.
            </div>
          ) : products.map((product) => (
            <details key={product.id} className="rounded-xl border border-emerald-100 bg-white p-4 sm:p-5">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-semibold text-stone-950">{product.name}</span>
                  <span className="ml-2 text-sm text-stone-500">{product.category.name} · {product.variants.length} variant{product.variants.length === 1 ? "" : "s"}</span>
                </span>
                <span className={`text-xs font-medium ${product.isActive ? "text-emerald-800" : "text-stone-500"}`}>
                  {product.isActive ? "Active" : "Inactive"}
                </span>
              </summary>
              <div className="mt-4 space-y-4 border-t border-stone-100 pt-4">
                {product.attributeValues.length ? (
                  <dl className="grid gap-2 sm:grid-cols-3">
                    {product.attributeValues.map((attribute) => (
                      <div key={attribute.id} className="rounded bg-stone-50 px-3 py-2 text-sm">
                        <dt className="text-xs text-stone-500">{attribute.definition.label}</dt>
                        <dd className="font-medium text-stone-800">{attribute.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {canEdit ? (
                  <details className="rounded-lg bg-stone-50 p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-stone-800">Edit product</summary>
                    <form action={updateProduct} className="mt-3 grid gap-3 sm:grid-cols-2">
                      <input type="hidden" name="id" value={product.id} />
                      <Field label="Name" name="name" value={product.name} required />
                      <CategoryAttributeFields
                        categories={activeCategories}
                        initialCategoryId={product.categoryId}
                        initialValues={Object.fromEntries(product.attributeValues.map(({ definitionId, value }) => [definitionId, value]))}
                        mode="product"
                        idPrefix={`product-${product.id}`}
                      />
                      <ImageUploadField initialUrl={product.imageUrl ?? ""} />
                      <Field label="Description" name="description" value={product.description ?? ""} />
                      <button className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold">Save product</button>
                    </form>
                    <form action={setProductActive} className="mt-3">
                      <input type="hidden" name="id" value={product.id} />
                      <input type="hidden" name="active" value={String(!product.isActive)} />
                      <button className="text-sm font-medium text-rose-800">
                        {product.isActive ? "Deactivate product and variants" : "Reactivate product"}
                      </button>
                    </form>
                  </details>
                ) : null}

                <div className="space-y-3">
                  {product.variants.map((variant) => (
                    <div key={variant.id} className="rounded-lg border border-stone-100 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-medium text-stone-900">{variant.name}{variant.isDefault ? " · Default" : ""}</p>
                          <p className="text-xs text-stone-500">{variant.sku} · {variant.unit}{variant.isActive ? "" : " · Inactive"}</p>
                          {variant.imageUrl ? <a href={variant.imageUrl} target="_blank" rel="noreferrer" className="text-xs text-emerald-800 underline">View image</a> : null}
                          {variant.attributeValues.length ? (
                            <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-600">
                              {variant.attributeValues.map((attribute) => (
                                <div key={attribute.id}><dt className="inline font-medium">{attribute.definition.label}: </dt><dd className="inline">{attribute.value}</dd></div>
                              ))}
                            </dl>
                          ) : null}
                        </div>
                        <div className="text-right text-sm text-stone-700">
                          {canSeeCost ? <p>Purchase cost: {variant.purchaseCost ? formatCurrency(Number(variant.purchaseCost)) : "Not recorded"}</p> : null}
                          {canSeePrice ? <p>Selling price: {formatCurrency(Number(variant.sellingPrice))}</p> : null}
                          <p>Stock: {variant.balances.reduce((sum, balance) => sum.plus(balance.quantity), new Prisma.Decimal(0)).toString()}</p>
                        </div>
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {variant.balances.map((balance) => (
                          <p key={balance.id} className="rounded bg-stone-50 px-2 py-1 text-xs text-stone-600">
                            {balance.branch.name}: {balance.quantity.toString()} {variant.unit}
                          </p>
                        ))}
                      </div>
                      {canEdit || canChangePrice || canChangeCost ? (
                        <details className="mt-3">
                          <summary className="cursor-pointer text-xs font-semibold text-stone-700">Edit variant</summary>
                          <form action={updateVariant} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <input type="hidden" name="id" value={variant.id} />
                            {canEdit ? (
                              <>
                                <Field label="Variant name" name="name" value={variant.name} required />
                                <Field label="SKU" name="sku" value={variant.sku} required />
                                <Field label="Unit" name="unit" value={variant.unit} required />
                                <ImageUploadField initialUrl={variant.imageUrl ?? ""} />
                                <Field label="Description" name="description" value={variant.description ?? ""} />
                                <CategoryAttributeFields
                                  categories={activeCategories}
                                  initialCategoryId={product.categoryId}
                                  initialValues={Object.fromEntries(variant.attributeValues.map(({ definitionId, value }) => [definitionId, value]))}
                                  mode="variant"
                                  idPrefix={`variant-${variant.id}`}
                                  showCategorySelector={false}
                                />
                              </>
                            ) : null}
                            {canChangeCost ? (
                              <Field
                                label={`Purchase cost (NPR)${canSeeCost ? "" : " — enter a value"}`}
                                name="purchaseCost"
                                type="number"
                                min="0"
                                step="0.0001"
                                value={canSeeCost ? variant.purchaseCost?.toString() ?? "" : ""}
                              />
                            ) : null}
                            {canChangePrice ? (
                              <>
                                <Field
                                  label={`Selling price (NPR)${canSeePrice ? "" : " — enter a value"}`}
                                  name="sellingPrice"
                                  type="number"
                                  min="0"
                                  step="0.0001"
                                  value={canSeePrice ? variant.sellingPrice.toString() : ""}
                                />
                                <Field label="Price-change reason (optional)" name="priceChangeReason" />
                              </>
                            ) : null}
                            <button className="self-end rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold">Save variant</button>
                          </form>
                          <form action={setVariantActive} className="mt-2">
                            <input type="hidden" name="id" value={variant.id} />
                            <input type="hidden" name="active" value={String(!variant.isActive)} />
                            <button className="text-xs font-medium text-rose-800">{variant.isActive ? "Deactivate variant" : "Reactivate variant"}</button>
                          </form>
                        </details>
                      ) : null}
                    </div>
                  ))}
                </div>

                {canCreate && product.isActive ? (
                  <details className="rounded-lg border border-dashed border-stone-300 p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-stone-800">Add variant</summary>
                    <form action={createVariant} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <input type="hidden" name="productId" value={product.id} />
                      <Field label="Variant name" name="name" required />
                      <Field label="SKU (blank generates one)" name="sku" />
                      <Field label="Unit" name="unit" value="each" required />
                      <ImageUploadField />
                      {canChangeCost ? (
                        <Field label={`Purchase cost (optional, NPR)${canSeeCost ? "" : " — enter a value"}`} name="purchaseCost" type="number" min="0" step="0.0001" />
                      ) : <input type="hidden" name="purchaseCost" value="" />}
                      {canChangePrice ? (
                        <Field label={`Selling price (NPR)${canSeePrice ? "" : " — enter a value"}`} name="sellingPrice" type="number" min="0" step="0.0001" value={canSeePrice ? "0" : ""} required />
                      ) : <input type="hidden" name="sellingPrice" value="0" />}
                      <CategoryAttributeFields
                        categories={activeCategories}
                        initialCategoryId={product.categoryId}
                        mode="variant"
                        idPrefix={`new-variant-${product.id}`}
                        showCategorySelector={false}
                      />
                      <button className="self-end rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Add variant</button>
                    </form>
                  </details>
                ) : null}
              </div>
            </details>
          ))}
          {page > 1 || total > page * 30 ? (
            <nav aria-label="Catalogue pages" className="flex justify-between">
              {page > 1 ? <a className="text-sm font-medium text-emerald-800 underline" href={`?q=${encodeURIComponent(search)}&category=${categoryFilter}&status=${status}&page=${page - 1}`}>Previous</a> : <span />}
              {total > page * 30 ? <a className="text-sm font-medium text-emerald-800 underline" href={`?q=${encodeURIComponent(search)}&category=${categoryFilter}&status=${status}&page=${page + 1}`}>Next</a> : null}
            </nav>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
