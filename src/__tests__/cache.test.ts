import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRun } = vi.hoisted(() => ({ mockRun: vi.fn() }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (cmd: string) => mockRun(cmd),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeCache } from "../domains/laravel/tools/cache.js";

describe("cache", () => {
  beforeEach(() => {
    mockRun.mockReset();
    mockRun.mockReturnValue("completed");
  });

  it("maps clear action to cache:clear", () => {
    mockRun.mockImplementation((cmd: string) => cmd); // passthru
    const result = executeCache({ action: "clear" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("cache:clear");
  });

  it("maps configCache action to config:cache", () => {
    mockRun.mockImplementation((cmd: string) => cmd);
    const result = executeCache({ action: "configCache" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("config:cache");
  });

  it("maps routeClear action to route:clear", () => {
    mockRun.mockImplementation((cmd: string) => cmd);
    const result = executeCache({ action: "routeClear" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("route:clear");
  });

  it("maps viewClear action to view:clear", () => {
    mockRun.mockImplementation((cmd: string) => cmd);
    const result = executeCache({ action: "viewClear" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("view:clear");
  });

  it("maps configClear action to config:clear", () => {
    mockRun.mockImplementation((cmd: string) => cmd);
    const result = executeCache({ action: "configClear" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("config:clear");
  });

  it("maps routeCache action to route:cache", () => {
    mockRun.mockImplementation((cmd: string) => cmd);
    const result = executeCache({ action: "routeCache" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("route:cache");
  });

  it("returns error for unknown action", () => {
    const result = executeCache({ action: "unknown" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("unknown action");
  });

  it("falls back to status message when output is empty", () => {
    mockRun.mockReturnValue("");
    const result = executeCache({ action: "clear" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("executed successfully");
  });
});
