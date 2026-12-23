import { describe, it, expect, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const state = vi.hoisted(() => ({ projectPath: "" }));
vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: () => "",
  runArtisanResult: () => ({ ok: true, output: "", exitCode: 0 }),
  runTinker: () => "",
  getConfig: () => ({ projectPath: state.projectPath }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

function frontendProject(): string {
  const p = mkdtempSync(join(tmpdir(), "scanner-"));
  mkdirSync(join(p, "resources", "js", "components"), { recursive: true });
  writeFileSync(join(p, "resources", "js", "app.js"), "console.log(1)");
  writeFileSync(join(p, "resources", "js", "components", "Card.tsx"), "export {}");
  // 指向祖先的符号链接：环
  symlinkSync(join(p, "resources"), join(p, "resources", "js", "components", "loop"));
  state.projectPath = p;
  return p;
}

describe("frontendScanner 不会被目录结构搞崩", () => {
  it("遇到符号链接环仍能返回结果且不递归进去", async () => {
    const p = frontendProject();
    try {
      const { executeFrontendScanner } = await import(
        "../domains/laravel/tools/frontend-scanner.js"
      );
      const started = Date.now();
      const res = executeFrontendScanner();
      const elapsed = Date.now() - started;

      expect(elapsed).toBeLessThan(5_000);
      expect(res.isError).toBeFalsy();
      const text = res.content[0].text as string;
      expect(text).toContain("Card.tsx");
      expect(text).not.toContain("loop/");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("单个不可读的子目录不会让整个扫描失败", async () => {
    const p = frontendProject();
    try {
      mkdirSync(join(p, "resources", "js", "locked"));
      writeFileSync(join(p, "resources", "js", "locked", "secret.js"), "//");
      const { chmodSync } = await import("node:fs");
      chmodSync(join(p, "resources", "js", "locked"), 0o000);

      const { executeFrontendScanner } = await import(
        "../domains/laravel/tools/frontend-scanner.js"
      );
      const res = executeFrontendScanner();
      expect(res.isError).toBeFalsy();
      // 即使有目录读不了，其它结果照常返回
      expect(res.content[0].text as string).toContain("app.js");

      chmodSync(join(p, "resources", "js", "locked"), 0o755);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});

describe("clearLegacyCache 删不掉也不该抛", () => {
  it("遗留缓存是个目录时只告警，不中断调用方", async () => {
    const p = mkdtempSync(join(tmpdir(), "legacy-"));
    try {
      // 在 .mcp/context.json 这个位置放一个非空目录 → rmSync(force) 会抛
      mkdirSync(join(p, ".mcp", "context.json"), { recursive: true });
      writeFileSync(join(p, ".mcp", "context.json", "x"), "1");

      const { clearLegacyCache } = await import("../domains/laravel/context/module-cache.js");
      expect(() => clearLegacyCache(p)).not.toThrow();
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});
