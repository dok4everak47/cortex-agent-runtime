import { describe, it, expect, vi } from "vitest";

vi.mock("../domains/laravel/mcp.js", () => ({
  runTinker: () => "users\nposts\ncomments",
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeSchema } from "../domains/laravel/tools/schema.js";

describe("schema", () => {
  it("parses tables output", () => {
    const result = executeSchema({ action: "tables" });
    expect(result.content[0].text).toBe("users\nposts\ncomments");
    expect(result.isError).toBe(false);
  });

  it("handles columns action", () => {
    const result = executeSchema({ action: "columns", table: "users" });
    expect(result.isError).toBe(false);
  });

  it("returns error for missing table in columns action", () => {
    const result = executeSchema({ action: "columns" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("table");
  });

  it("returns error for unknown action", () => {
    const result = executeSchema({ action: "invalid" });
    expect(result.isError).toBe(true);
  });
});
