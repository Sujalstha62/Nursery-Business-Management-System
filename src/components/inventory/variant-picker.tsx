"use client";

import { useId, useState } from "react";

export type VariantOption = {
  id: string;
  productId: string;
  label: string;
};

export function VariantPicker({
  variants,
}: {
  variants: VariantOption[];
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const selected = variants.find((variant) => variant.label === query);

  return (
    <div>
      <label htmlFor={`${listId}-query`} className="mb-1 block text-sm font-medium text-stone-700">
        Product and variant
      </label>
      <input
        id={`${listId}-query`}
        list={listId}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search product, variant or SKU"
        required
        className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
      />
      <datalist id={listId}>
        {variants.map((variant) => (
          <option key={variant.id} value={variant.label} />
        ))}
      </datalist>
      <input type="hidden" name="productId" value={selected?.productId ?? ""} />
      <input type="hidden" name="variantId" value={selected?.id ?? ""} />
      {!selected && query ? (
        <p className="mt-1 text-xs text-amber-800">Choose an item from the suggestions.</p>
      ) : null}
    </div>
  );
}
