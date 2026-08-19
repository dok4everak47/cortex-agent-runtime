import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFn } = vi.hoisted(() => ({ mockFn: vi.fn() }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (cmd: string) => mockFn(cmd),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeMigrateStatus } from "../domains/laravel/tools/migrate-status.js";

describe("migrateStatus", () => {
  beforeEach(() => {
    mockFn.mockReset();
  });

  it("returns migration status output", () => {
    mockFn.mockReturnValue(
      "Migration status:\n 2014_10_12_000000_create_users_table ........................... Ran",
    );
    const result = executeMigrateStatus();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("Migration status");
  });

  it("calls artisan with migrate:status", () => {
    mockFn.mockImplementation((cmd: string) => cmd);
    const result = executeMigrateStatus();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("migrate:status");
  });
});
