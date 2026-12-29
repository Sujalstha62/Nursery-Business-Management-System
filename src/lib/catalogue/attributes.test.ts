import { describe, expect, it } from "vitest";
import {
  collectAttributeValues,
  validateAttributeValue,
  type AttributeDefinitionInput,
} from "./attributes";

const definition = (
  valueType: AttributeDefinitionInput["valueType"],
  options: string[] = [],
  isRequired = true,
): AttributeDefinitionInput => ({
  label: "Colour",
  valueType,
  options,
  isRequired,
});

describe("category attribute values", () => {
  it("validates each configured value type", () => {
    expect(validateAttributeValue(definition("TEXT"), " Crimson ").value).toBe("Crimson");
    expect(validateAttributeValue(definition("NUMBER"), "12.5").value).toBe("12.5");
    expect(validateAttributeValue(definition("BOOLEAN"), "false").value).toBe("false");
    expect(validateAttributeValue(definition("OPTION", ["Red", "White"]), "White").value).toBe("White");
  });

  it("rejects values outside their definition and missing required values", () => {
    expect(validateAttributeValue(definition("NUMBER"), "not-a-number").error).toBeTruthy();
    expect(validateAttributeValue(definition("BOOLEAN"), "yes").error).toBeTruthy();
    expect(validateAttributeValue(definition("OPTION", ["Red"]), "Blue").error).toBeTruthy();
    expect(validateAttributeValue(definition("TEXT"), "").error).toBeTruthy();
    expect(validateAttributeValue(definition("TEXT", [], false), "").value).toBeNull();
  });

  it("collects values only for the requested product or variant scope", () => {
    const formData = new FormData();
    formData.set("attribute:colour", "Red");
    formData.set("attribute:pot_size", "12");
    const definitions = [
      { ...definition("OPTION", ["Red"]), id: "colour", scope: "PRODUCT" as const },
      { ...definition("NUMBER"), id: "pot_size", scope: "VARIANT" as const },
    ];

    expect(collectAttributeValues(formData, definitions, "PRODUCT")).toEqual([
      { definitionId: "colour", value: "Red" },
    ]);
    expect(collectAttributeValues(formData, definitions, "VARIANT")).toEqual([
      { definitionId: "pot_size", value: "12" },
    ]);
  });
});
