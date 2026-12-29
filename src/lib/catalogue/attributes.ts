import type { ProductAttributeScope } from "@prisma/client";

export type AttributeDefinitionInput = {
  id?: string;
  label: string;
  valueType: "TEXT" | "NUMBER" | "BOOLEAN" | "OPTION";
  options: string[];
  isRequired: boolean;
  scope?: ProductAttributeScope;
  isActive?: boolean;
};

export type AttributeValueValidation =
  | { value: string | null; error: null }
  | { value: null; error: string };

export class AttributeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttributeValidationError";
  }
}

export function validateAttributeValue(
  definition: AttributeDefinitionInput,
  rawValue: string | undefined,
): AttributeValueValidation {
  const value = rawValue?.trim() ?? "";
  if (!value) {
    return definition.isRequired
      ? { value: null, error: `${definition.label} is required.` }
      : { value: null, error: null };
  }

  switch (definition.valueType) {
    case "TEXT":
      return value.length <= 500
        ? { value, error: null }
        : { value: null, error: `${definition.label} must be 500 characters or fewer.` };
    case "NUMBER":
      return /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))
        ? { value, error: null }
        : { value: null, error: `${definition.label} must be a valid number.` };
    case "BOOLEAN":
      return value === "true" || value === "false"
        ? { value, error: null }
        : { value: null, error: `${definition.label} must be true or false.` };
    case "OPTION":
      return definition.options.includes(value)
        ? { value, error: null }
        : { value: null, error: `${definition.label} must be one of its configured options.` };
  }
}

export function collectAttributeValues(
  formData: FormData,
  definitions: AttributeDefinitionInput[],
  target: "PRODUCT" | "VARIANT",
) {
  const values: Array<{ definitionId: string; value: string }> = [];
  for (const definition of definitions) {
    if (definition.isActive === false) continue;
    if (definition.scope && definition.scope !== "BOTH" && definition.scope !== target) continue;
    if (!definition.id) throw new Error("Attribute definition id is missing.");
    const rawValue = formData.get(`attribute:${definition.id}`);
    const validation = validateAttributeValue(
      definition,
      typeof rawValue === "string" ? rawValue : undefined,
    );
    if (validation.error) throw new AttributeValidationError(validation.error);
    if (validation.value !== null) values.push({ definitionId: definition.id, value: validation.value });
  }
  return values;
}
