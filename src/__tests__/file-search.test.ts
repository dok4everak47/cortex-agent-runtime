import { describe, it, expect, vi, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tmpDir = mkdtempSync(join(tmpdir(), "file-search-"));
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

import { executeFileSearch } from "../domains/generic/tools/file-search.js";

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("fileSearch", () => {
  it("finds files matching a glob pattern", () => {
    const result = executeFileSearch({ pattern: "src/**/*.ts" });
    expect(result.isError).toBe(false);
    const text = result.content[0].text;
    expect(text).toContain("src/index.ts");
    expect(text).toContain("src/core/registry.ts");
  });

  it("excludes .git, node_modules and vendor", () => {
    const result = executeFileSearch({ pattern: "**/*.ts" });
    expect(result.isError).toBe(false);
    const text = result.content[0].text;
    expect(text).toContain("src/index.ts");
    expect(text).not.toContain("node_modules");
    expect(text).not.toContain(".git");
  });

  it("returns an error when pattern is missing", () => {
    const result = executeFileSearch({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("pattern");
  });
});
