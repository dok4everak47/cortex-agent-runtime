import { describe, it, expect, vi } from "vitest";

vi.mock("../domains/laravel/mcp.js", () => ({
  runTinker: () => "App\\Models\\User\nApp\\Models\\Post\nApp\\Models\\Category",
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeModel } from "../domains/laravel/tools/model.js";

describe("model", () => {
  it("parses tinker output into model list", () => {
    const result = executeModel();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("User");
    expect(result.content[0].text).toContain("Post");
    expect(result.content[0].text).toContain("Category");
  });
});
