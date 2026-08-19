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
      builtAt: 123,
      source: force ? "realtime" : "cache",
    }),
  },
}));

import { executeProjectContext } from "../domains/laravel/tools/project-context.js";

describe("projectContext tool", () => {
  it("returns serialized context json", async () => {
    const result = await executeProjectContext({});
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain('"source": "cache"');
    expect(result.content[0].text).toContain('"laravel"');
  });

  it("passes force flag through to the manager", async () => {
    const result = await executeProjectContext({ force: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain('"source": "realtime"');
  });
});
