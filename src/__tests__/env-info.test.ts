import { describe, it, expect, vi } from "vitest";

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: () => "local",
  runTinker: (script: string) => {
    if (script.includes("app.debug")) return "true";
    if (script.includes("getPdo")) return "OK";
    return "mock";
  },
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeEnvInfo } from "../domains/laravel/tools/env-info.js";

describe("envInfo", () => {
  it("combines multiple tinker calls into output", () => {
    const result = executeEnvInfo();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("Environment: local");
    expect(result.content[0].text).toContain("Debug: true");
    expect(result.content[0].text).toContain("Database: OK");
  });
});
