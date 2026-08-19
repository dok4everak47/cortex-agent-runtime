import { describe, it, expect, vi } from "vitest";

vi.mock("../domains/laravel/mcp.js", () => ({
  getConfig: () => ({ projectPath: "/tmp/fake", phpPath: "php" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

vi.mock("../domains/laravel/context/context-manager.js", () => ({
  contextManager: {
    getContext: async (_projectPath: string, force: boolean) => ({
      laravel: {
        version: "v",
        phpVersion: "p",
        environment: "local",
        debug: false,
        database: { driver: "", name: "" },
        framework: "Laravel",
      },
      app: { name: "App", url: "" },
      models: [],
      tables: [],
      routes: { count: 0, named: [], groups: [] },
      packages: { production: [], dev: [] },
      frontend: [],
      structure: { controllers: 0, views: 0, migrations: 0, tests: 0 },
      builtAt: 456,
      source: force ? "realtime" : "cache",
      sourceByModule: force
        ? {
            project: "realtime",
            models: "realtime",
            routes: "realtime",
            schema: "realtime",
            packages: "realtime",
          }
        : { project: "cache", models: "cache", routes: "cache", schema: "cache", packages: "cache" },
    }),
  },
}));

import { executeContextSource } from "../domains/laravel/tools/context-source.js";

describe("contextSource tool", () => {
  it("reports per-module sources without forcing", async () => {
    const result = await executeContextSource({});
    expect(result.isError).toBe(false);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.modules).toEqual({
      project: "cache",
      models: "cache",
      routes: "cache",
      schema: "cache",
      packages: "cache",
    });
    expect(parsed.overall).toBe("cache");
    expect(parsed.builtAt).toBe(456);
  });

  it("reports realtime sources when force is set", async () => {
    const result = await executeContextSource({ force: true });
    expect(result.isError).toBe(false);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.modules.models).toBe("realtime");
    expect(parsed.overall).toBe("realtime");
  });
});
