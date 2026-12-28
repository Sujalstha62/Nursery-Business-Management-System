import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("service worker caching restrictions", () => {
  const source = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");

  it("does not cache HTML or authenticated API/auth routes", () => {
    expect(source).not.toContain('"/dashboard"');
    expect(source).not.toContain('"/login"');
    expect(source).toContain('text/html');
    expect(source).toContain('/api/');
    expect(source).toContain('/auth/');
  });

  it("supports clearing static cache on logout", () => {
    expect(source).toContain("CLEAR_AUTH_CACHE");
  });
});
