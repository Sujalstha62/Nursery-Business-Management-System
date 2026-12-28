import { describe, expect, it } from "vitest";
import { loginSchema } from "./auth";

describe("loginSchema", () => {
  it("normalizes a valid email", () => {
    const result = loginSchema.safeParse({
      email: "  EMPLOYEE@Example.COM ",
      password: "password123",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.email).toBe("employee@example.com");
  });

  it("rejects short passwords", () => {
    expect(loginSchema.safeParse({ email: "employee@example.com", password: "short" }).success).toBe(false);
  });
});
