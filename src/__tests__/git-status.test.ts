import { describe, it, expect, vi } from "vitest";

const { gitOutput } = vi.hoisted(() => ({
  gitOutput: { value: "## main\n M src/index.ts" },
}));

vi.mock("../core/mcp.js", () => ({
  getConfig: () => ({ projectPath: "/tmp/fake-project" }),
  runCommand: (cmd: string | string[]) => {
    void cmd;
    return gitOutput.value;
  },
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeGitStatus } from "../domains/generic/tools/git-status.js";

describe("gitStatus", () => {
  it("returns git status summary", () => {
    const result = executeGitStatus();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("## main");
    expect(result.content[0].text).toContain("src/index.ts");
  });

  it("reports clean tree when output is empty", () => {
    gitOutput.value = "";
    const result = executeGitStatus();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("clean working tree");
  });
});
