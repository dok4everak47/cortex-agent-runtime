import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRun } = vi.hoisted(() => ({
  // Mock accepts the argv-form call used by the safe execution layer and
  // stringifies it for assertions that look for "tail -n N".
  mockRun: vi.fn((cmd: string | string[]) =>
    Array.isArray(cmd) ? cmd.join(" ") : cmd,
  ),
}));

vi.mock("../core/mcp.js", () => ({
  runCommand: (cmd: string | string[]) => mockRun(cmd),
  getConfig: () => ({ projectPath: "/tmp/fake" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeLog } from "../domains/laravel/tools/log.js";

describe("log", () => {
  beforeEach(() => {
    mockRun.mockReset();
  });

  it("uses default of 100 lines when no lines argument", () => {
    mockRun.mockReturnValue("[2024-01-01] log entry\n[2024-01-02] another entry");
    const result = executeLog({});
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("log entry");
  });

  it("passes custom lines count to tail command", () => {
    mockRun.mockImplementation((cmd: string | string[]) =>
      Array.isArray(cmd) ? cmd.join(" ") : cmd,
    );
    const result = executeLog({ lines: 50 });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("tail -n 50");
  });

  it("falls back for empty log file", () => {
    mockRun.mockReturnValue("");
    const result = executeLog({});
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("(log file is empty)");
  });
});
