import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

vi.mock("../domains/laravel/mcp.js", () => ({
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import {
  ModuleCache,
  clearModuleCacheDir,
  clearLegacyCache,
} from "../domains/laravel/context/module-cache.js";

let currentTmp: string | null = null;
function makeTmp(): string {
  currentTmp = mkdtempSync(join(tmpdir(), "module-cache-"));
  return currentTmp;
}

afterEach(() => {
  if (currentTmp) {
    rmSync(currentTmp, { recursive: true, force: true });
    currentTmp = null;
  }
});

describe("ModuleCache", () => {
  it("get returns null when no cache file exists", () => {
    const dir = makeTmp();
    expect(new ModuleCache(dir).get("models")).toBeNull();
  });

  it("roundtrips set then get", () => {
    const dir = makeTmp();
    const cache = new ModuleCache(dir);
    cache.set("models", ["App\\Models\\Post"], {});
    const entry = cache.get<unknown>("models");
    expect(entry).toBeTruthy();
    expect((entry as { data: unknown }).data).toEqual(["App\\Models\\Post"]);
    expect(typeof (entry as { builtAt: unknown }).builtAt).toBe("number");
    expect((entry as { dependencies: unknown }).dependencies).toEqual({});
  });

  it("returns null for a corrupt cache file", () => {
    const dir = makeTmp();
    mkdirSync(join(dir, ".mcp", "context"), { recursive: true });
    writeFileSync(join(dir, ".mcp", "context", "routes.json"), "not-json", "utf-8");
    expect(new ModuleCache(dir).get("routes")).toBeNull();
  });

  it("isFresh compares dependency mtimes", () => {
    const dir = makeTmp();
    const cache = new ModuleCache(dir);
    const entry = { data: "x", builtAt: Date.now(), dependencies: { "/a.php": 100 } };
    expect(cache.isFresh(entry, { "/a.php": 100 })).toBe(true);
    expect(cache.isFresh(entry, { "/a.php": 101 })).toBe(false);
    expect(cache.isFresh(entry, {})).toBe(false);
    expect(cache.isFresh(entry, { "/a.php": 100, "/b.php": 1 })).toBe(false);
  });

  it("collectDeps records mtimes of matching files", () => {
    const dir = makeTmp();
    mkdirSync(join(dir, "routes"), { recursive: true });
    writeFileSync(join(dir, "routes", "web.php"), "<?php");
    const cache = new ModuleCache(dir);
    const deps = cache.collectDeps(["routes/*.php"]);
    const keys = Object.keys(deps);
    expect(keys).toHaveLength(1);
    expect(keys[0].endsWith("routes/web.php")).toBe(true);
    expect(typeof deps[keys[0]]).toBe("number");
  });

  it("collectDeps handles recursive ** glob and literal files", () => {
    const dir = makeTmp();
    mkdirSync(join(dir, "app", "Models", "Admin"), { recursive: true });
    writeFileSync(join(dir, "app", "Models", "User.php"), "<?php");
    writeFileSync(join(dir, "app", "Models", "Admin", "Role.php"), "<?php");
    writeFileSync(join(dir, "composer.json"), "{}");
    const cache = new ModuleCache(dir);
    const deps = cache.collectDeps(["app/Models/**/*.php", "composer.json"]);
    expect(Object.keys(deps)).toHaveLength(3);
  });

  it("invalidate removes a single module file", () => {
    const dir = makeTmp();
    const cache = new ModuleCache(dir);
    cache.set("routes", [], {});
    cache.set("models", [], {});
    cache.invalidate("routes");
    expect(cache.get("routes")).toBeNull();
    expect(cache.get("models")).not.toBeNull();
  });

  it("clearModuleCacheDir removes the whole directory", () => {
    const dir = makeTmp();
    new ModuleCache(dir).set("models", [], {});
    expect(existsSync(join(dir, ".mcp", "context"))).toBe(true);
    clearModuleCacheDir(dir);
    expect(existsSync(join(dir, ".mcp", "context"))).toBe(false);
  });

  it("clearLegacyCache removes the old context.json", () => {
    const dir = makeTmp();
    mkdirSync(join(dir, ".mcp"), { recursive: true });
    writeFileSync(join(dir, ".mcp", "context.json"), "{}");
    clearLegacyCache(dir);
    expect(existsSync(join(dir, ".mcp", "context.json"))).toBe(false);
  });
});
