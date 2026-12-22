import { describe, it, expect, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// 采集器会调用 artisan；测试里让它失败，正好验证「失败不落缓存」。
vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: () => {
    throw new Error("Command failed with exit code 1");
  },
  runArtisanResult: () => ({ ok: false, output: "Command failed with exit code 1", exitCode: 1 }),
  runTinker: () => "",
  getConfig: () => ({ projectPath: "" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

function makeProject(): string {
  return mkdtempSync(join(tmpdir(), "ctx-poison-"));
}

describe("上下文缓存不能被失败值钉住", () => {
  it("isFresh: 空依赖表不算新鲜", async () => {
    const { ModuleCache } = await import("../domains/laravel/context/module-cache.js");
    const p = makeProject();
    try {
      const cache = new ModuleCache(p);
      const entry = { data: { junk: true }, builtAt: Date.now(), dependencies: {} };
      expect(cache.isFresh(entry, {})).toBe(false);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("isFresh: 超过 TTL 的条目不算新鲜", async () => {
    const { ModuleCache } = await import("../domains/laravel/context/module-cache.js");
    const { CACHE_TTL_MS } = await import("../domains/laravel/context/cache.js");
    const p = makeProject();
    try {
      const cache = new ModuleCache(p);
      const deps = { "composer.json": 1 };
      expect(cache.isFresh({ data: 1, builtAt: Date.now(), dependencies: deps }, deps)).toBe(true);
      expect(
        cache.isFresh({ data: 1, builtAt: Date.now() - CACHE_TTL_MS - 1000, dependencies: deps }, deps),
      ).toBe(false);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("已有的中毒缓存会被忽略而不是继续返回", async () => {
    const p = makeProject();
    try {
      const dir = join(p, ".mcp", "context");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "project.json"),
        JSON.stringify({
          data: { laravel: { version: "Command failed with exit code 1" } },
          builtAt: Date.now(),
          dependencies: {},
        }),
      );

      const { buildContextModule } = await import("../domains/laravel/context/builder.js");
      const value = (await buildContextModule("project", p)) as {
        laravel?: { version?: string };
      };
      expect(JSON.stringify(value)).not.toContain("Command failed with exit code 1");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("采集失败的模块不会写入缓存", async () => {
    const p = makeProject();
    try {
      const { buildContextModule } = await import("../domains/laravel/context/builder.js");
      await buildContextModule("project", p);
      expect(existsSync(join(p, ".mcp", "context", "project.json"))).toBe(false);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});
