import { describe, it, expect, vi, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const FIXTURE = {
  laravel: {
    version: "v",
    phpVersion: "p",
    environment: "local",
    debug: false,
    database: { driver: "", name: "" },
    framework: "Laravel",
  },
  app: { name: "App", url: "" },
  models: [] as string[],
  tables: [] as string[],
  routes: { count: 0, named: [] as string[], groups: [] as string[] },
  packages: { production: [] as string[], dev: [] as string[] },
  frontend: [] as string[],
  structure: { controllers: 0, views: 0, migrations: 0, tests: 0 },
  source: "realtime",
};

const tmpDir = mkdtempSync(join(tmpdir(), "ctx-manager-"));
const state = vi.hoisted(() => ({ buildCalls: 0 }));

vi.mock("../domains/laravel/context/builder.js", () => ({
  getContext: async () => {
    state.buildCalls++;
    return { ...FIXTURE, builtAt: Date.now() };
  },
}));

import { ContextManager } from "../domains/laravel/context/context-manager.js";

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("ContextManager", () => {
  it("delegates to the module-based getContext", async () => {
    const ctx = await new ContextManager().getContext(tmpDir);
    expect(ctx.source).toBe("realtime");
    expect(state.buildCalls).toBe(1);
  });

  it("force rebuild clears the module cache directory before building", async () => {
    mkdirSync(join(tmpDir, ".mcp", "context"), { recursive: true });
    writeFileSync(join(tmpDir, ".mcp", "context", "models.json"), "{}");
    expect(existsSync(join(tmpDir, ".mcp", "context", "models.json"))).toBe(true);

    await new ContextManager().getContext(tmpDir, true);
    expect(existsSync(join(tmpDir, ".mcp", "context", "models.json"))).toBe(false);
    expect(state.buildCalls).toBe(2);
  });

  it("invalidate clears the whole module cache directory", () => {
    mkdirSync(join(tmpDir, ".mcp", "context"), { recursive: true });
    writeFileSync(join(tmpDir, ".mcp", "context", "routes.json"), "{}");
    expect(existsSync(join(tmpDir, ".mcp", "context", "routes.json"))).toBe(true);

    new ContextManager().invalidate(tmpDir);
    expect(existsSync(join(tmpDir, ".mcp", "context"))).toBe(false);
  });
});
