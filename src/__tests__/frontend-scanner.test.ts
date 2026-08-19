import { describe, it, expect, vi, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tmpDir = mkdtempSync(join(tmpdir(), "frontend-test-"));
mkdirSync(join(tmpDir, "resources", "views", "admin"), { recursive: true });
mkdirSync(join(tmpDir, "resources", "js"), { recursive: true });
mkdirSync(join(tmpDir, "resources", "css"), { recursive: true });
writeFileSync(join(tmpDir, "resources", "views", "index.blade.php"), "");
writeFileSync(join(tmpDir, "resources", "views", "show.blade.php"), "");
writeFileSync(join(tmpDir, "resources", "views", "admin", "dashboard.blade.php"), "");
writeFileSync(join(tmpDir, "resources", "js", "app.js"), "");
writeFileSync(join(tmpDir, "resources", "css", "app.css"), "");

vi.mock("../domains/laravel/mcp.js", () => ({
  getConfig: () => ({ projectPath: tmpDir, phpPath: "php" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeFrontendScanner } from "../domains/laravel/tools/frontend-scanner.js";

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("frontendScanner", () => {
  it("scans resources directory tree", () => {
    const result = executeFrontendScanner();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("Views");
    expect(result.content[0].text).toContain("JS");
    expect(result.content[0].text).toContain("CSS");
  });

  it("includes view files in output", () => {
    const result = executeFrontendScanner();
    expect(result.content[0].text).toContain("index.blade.php");
    expect(result.content[0].text).toContain("show.blade.php");
  });

  it("handles nested directories", () => {
    const result = executeFrontendScanner();
    expect(result.content[0].text).toContain("admin/");
    expect(result.content[0].text).toContain("dashboard.blade.php");
  });

  it("shows empty message for missing sections", () => {
    rmSync(join(tmpDir, "resources", "js"), { recursive: true, force: true });
    rmSync(join(tmpDir, "resources", "css"), { recursive: true, force: true });
    const result = executeFrontendScanner();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("(empty or not found)");
  });

  it("returns error when resources/ directory is missing", () => {
    rmSync(join(tmpDir, "resources"), { recursive: true, force: true });
    const result = executeFrontendScanner();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("not found");
  });
});
