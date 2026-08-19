import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRun } = vi.hoisted(() => ({ mockRun: vi.fn() }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (cmd: string) => mockRun(cmd),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeConfigGet } from "../domains/laravel/tools/config-get.js";

describe("configGet", () => {
  beforeEach(() => {
    mockRun.mockReset();
  });

  it("returns config value for valid key", () => {
    mockRun.mockImplementation((cmd: string) => (cmd.includes("app.name") ? "Laravel" : ""));
    const result = executeConfigGet({ key: "app.name" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("Laravel");
  });

  it("falls back for empty value", () => {
    mockRun.mockReturnValue("");
    const result = executeConfigGet({ key: "mail.default" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("(empty)");
  });

  it("returns error for missing key", () => {
    const result = executeConfigGet({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("key");
  });

  it("passes the key argument to artisan command", () => {
    mockRun.mockImplementation((cmd: string) => cmd);
    const result = executeConfigGet({ key: "app.timezone" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("config:get app.timezone");
  });
});
