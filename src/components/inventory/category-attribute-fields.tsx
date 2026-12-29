"use client";

import { useState } from "react";
import type { ProductAttributeScope, ProductAttributeType } from "@prisma/client";

type AttributeDefinition = {
  id: string;
  label: string;
  valueType: ProductAttributeType;
  scope: ProductAttributeScope;
  options: string[];
  isRequired: boolean;
  isActive: boolean;
};

type CategoryOption = {
  id: string;
  name: string;
  attributeDefinitions: AttributeDefinition[];
};

function AttributeInput({
  definition,
  value,
  idPrefix,
}: {
  definition: AttributeDefinition;
  value?: string;
  idPrefix: string;
}) {
  const id = `${idPrefix}-${definition.id}`;
  const inputClass = "mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal";
  return (
    <label htmlFor={id} className="block text-sm font-medium text-stone-700">
      {definition.label}{definition.isRequired ? " *" : ""}
      {definition.valueType === "OPTION" ? (
        <select id={id} name={`attribute:${definition.id}`} defaultValue={value ?? ""}
          required={definition.isRequired} className={inputClass}>
          <option value="">Choose an option</option>
          {definition.options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      ) : definition.valueType === "BOOLEAN" ? (
        <select id={id} name={`attribute:${definition.id}`} defaultValue={value ?? ""}
          required={definition.isRequired} className={inputClass}>
          <option value="">Choose yes or no</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      ) : (
        <input
          id={id}
          name={`attribute:${definition.id}`}
          type={definition.valueType === "NUMBER" ? "number" : "text"}
          step={definition.valueType === "NUMBER" ? "any" : undefined}
          defaultValue={value ?? ""}
          required={definition.isRequired}
          maxLength={definition.valueType === "TEXT" ? 500 : undefined}
          className={inputClass}
        />
      )}
    </label>
  );
}

export function CategoryAttributeFields({
  categories,
  initialCategoryId,
  mode,
  idPrefix,
  initialValues = {},
  showCategorySelector = true,
}: {
  categories: CategoryOption[];
  initialCategoryId?: string;
  mode: "both" | "product" | "variant";
  idPrefix: string;
  initialValues?: Record<string, string>;
  showCategorySelector?: boolean;
}) {
  const [categoryId, setCategoryId] = useState(initialCategoryId ?? categories[0]?.id ?? "");
  const category = categories.find((item) => item.id === categoryId);
  const definitions = (category?.attributeDefinitions ?? []).filter((definition) =>
    definition.isActive
    && (
      mode === "both"
      || definition.scope === "BOTH"
      || definition.scope === mode.toUpperCase()
    ),
  );

  return (
    <div className="contents">
      {showCategorySelector ? (
        <label htmlFor={`category-${idPrefix}`} className="block text-sm font-medium text-stone-700">
          Category
          <select
            id={`category-${idPrefix}`}
            name="categoryId"
            value={categoryId}
            required
            onChange={(event) => setCategoryId(event.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal"
          >
            <option value="" disabled>Select a category</option>
            {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      ) : null}
      {definitions.map((definition) => (
        <AttributeInput
          key={definition.id}
          definition={definition}
          value={initialValues[definition.id]}
          idPrefix={idPrefix}
        />
      ))}
    </div>
  );
}
