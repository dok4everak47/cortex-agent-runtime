import { describe, it, expect, vi, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tmpDir = mkdtempSync(join(tmpdir(), "project-tree-"));
mkdirSync(join(tmpDir, "src", "core"), { recursive: true });
mkdirSync(join(tmpDir, "node_modules", "pkg"), { recursive: true });
mkdirSync(join(tmpDir, ".git"), { recursive: true });
writeFileSync(join(tmpDir, "src", "index.ts"), "");
writeFileSync(join(tmpDir, "src", "core", "registry.ts"), "");
writeFileSync(join(tmpDir, "package.json"), "{}");
writeFileSync(join(tmpDir, "node_modules", "pkg", "index.ts"), "");
writeFileSync(join(tmpDir, ".git", "config"), "");

vi.mock("../core/mcp.js", () => ({
  getConfig: () => ({ projectPath: tmpDir }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeProjectTree } from "../domains/generic/tools/project-tree.js";

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("projectTree", () => {
  it("lists a two-level directory tree", () => {
    const result = executeProjectTree();
    expect(result.isError).toBe(false);
    const text = result.content[0].text;
    expect(text).toContain("src/");
    expect(text).toContain("package.json");
    expect(text).not.toContain("node_modules");
    expect(text).not.toContain(".git");
  });
});
