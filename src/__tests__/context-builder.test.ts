import { describe, it, expect, vi, afterAll } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tmpDir = mkdtempSync(join(tmpdir(), "context-builder-"));
mkdirSync(join(tmpDir, "app", "Http", "Controllers"), { recursive: true });
mkdirSync(join(tmpDir, "resources", "views"), { recursive: true });
mkdirSync(join(tmpDir, "database", "migrations"), { recursive: true });
mkdirSync(join(tmpDir, "tests", "Feature"), { recursive: true });
mkdirSync(join(tmpDir, "tests", "Unit"), { recursive: true });
mkdirSync(join(tmpDir, "app", "Models"), { recursive: true });
mkdirSync(join(tmpDir, "routes"), { recursive: true });

writeFileSync(join(tmpDir, "app", "Http", "Controllers", "UserController.php"), "<?php");
writeFileSync(join(tmpDir, "resources", "views", "welcome.blade.php"), "");
writeFileSync(join(tmpDir, "database", "migrations", "2024_01_01_create_users_table.php"), "<?php");
writeFileSync(join(tmpDir, "tests", "Feature", "PostTest.php"), "<?php");
writeFileSync(join(tmpDir, "tests", "Unit", "ExampleTest.php"), "<?php");
writeFileSync(join(tmpDir, "app", "Models", "Post.php"), "<?php");
writeFileSync(join(tmpDir, "routes", "web.php"), "<?php");
writeFileSync(
  join(tmpDir, "composer.json"),
  JSON.stringify({
    require: { "laravel/framework": "^11.0" },
    "require-dev": { "phpunit/phpunit": "^11.0" },
  }),
);
writeFileSync(
  join(tmpDir, "package.json"),
  JSON.stringify({ devDependencies: { vue: "^3.4", vite: "^5.0" } }),
);

// Shared mutable state used from inside the vi.mock factory.
const state = vi.hoisted(() => ({
  activeProject: "",
  tinkerCalls: 0,
}));

vi.mock("../domains/laravel/mcp.js", () => ({
  getConfig: () => ({ projectPath: state.activeProject, phpPath: "php" }),
  runArtisan: (sub: string) => {
    if (!existsSync(state.activeProject)) throw new Error("artisan failed");
    if (sub === "--version") return "Laravel Framework 11.31.0";
    if (sub === "env") return "INFO  The application environment is [local].";
    if (sub === "route:list --json") {
      return JSON.stringify([
        {
          domain: null,
          method: "GET|HEAD",
          uri: "posts",
          name: "posts.index",
          action: "PostController@index",
          middleware: ["web"],
        },
      ]);
    }
    return "";
  },
  runTinker: (script: string) => {
    state.tinkerCalls++;
    if (!existsSync(state.activeProject)) throw new Error("tinker failed");
    if (script.includes("Schema::getTables")) return "users\nposts";
    if (script.includes("app_path('Models')")) return "App\\Models\\User\nApp\\Models\\Post";
    if (script.includes("config('app.debug')")) return "true";
    if (script.includes("config('database.default')")) return "mysql\nblog";
    if (script.includes("config('app.name')")) return "My Blog\nhttps://blog.test";
    return "";
  },
  runCommand: () => {
    if (!existsSync(state.activeProject)) throw new Error("php failed");
    return "PHP 8.3.6 (cli) (built: Jun 27 2024 16:31:20) ( NTS )";
  },
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { buildContext, buildContextModule } from "../domains/laravel/context/builder.js";

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("context builder modules", () => {
  it("builds a complete context and writes all 5 module files", async () => {
    state.activeProject = tmpDir;
    state.tinkerCalls = 0;
    const ctx = await buildContext(tmpDir);

    expect(ctx.laravel.version).toBe("Laravel Framework 11.31.0");
    expect(ctx.laravel.phpVersion).toBe("PHP 8.3.6 (cli) (built: Jun 27 2024 16:31:20) ( NTS )");
    expect(ctx.laravel.environment).toBe("local");
    expect(ctx.laravel.debug).toBe(true);
    expect(ctx.laravel.database).toEqual({ driver: "mysql", name: "blog" });
    expect(ctx.app).toEqual({ name: "My Blog", url: "https://blog.test" });
    expect(ctx.models).toEqual(["App\\Models\\User", "App\\Models\\Post"]);
    expect(ctx.tables).toEqual(["users", "posts"]);
    expect(ctx.routes.count).toBe(1);
    expect(ctx.routes.named).toEqual(["posts.index"]);
    expect(ctx.packages.production).toEqual(["laravel/framework"]);
    expect(ctx.packages.dev).toEqual(["phpunit/phpunit"]);
    expect(ctx.frontend).toEqual(["blade", "vite", "vue"]);
    expect(ctx.structure).toEqual({ controllers: 1, views: 1, migrations: 1, tests: 2 });
    expect(ctx.source).toBe("realtime");
    expect(ctx.sourceByModule).toEqual({
      project: "realtime",
      models: "realtime",
      routes: "realtime",
      schema: "realtime",
      packages: "realtime",
    });

    for (const mod of ["project", "models", "routes", "schema", "packages"]) {
      expect(existsSync(join(tmpDir, ".mcp", "context", `${mod}.json`))).toBe(true);
    }
  });

  it("serves every module from cache on a second build", async () => {
    state.activeProject = tmpDir;
    const before = state.tinkerCalls;
    const ctx = await buildContext(tmpDir);
    expect(ctx.source).toBe("cache");
    expect(state.tinkerCalls).toBe(before);
    expect(ctx.sourceByModule).toEqual({
      project: "cache",
      models: "cache",
      routes: "cache",
      schema: "cache",
      packages: "cache",
    });
  });

  it("rebuilds only the schema module when a migration changes", async () => {
    state.activeProject = tmpDir;
    await buildContext(tmpDir);
    writeFileSync(join(tmpDir, "database", "migrations", "2026_07_30_test.php"), "<?php");
    const before = state.tinkerCalls;
    const ctx = await buildContext(tmpDir);
    expect(ctx.source).toBe("realtime");
    expect(state.tinkerCalls).toBe(before + 1);
    expect(ctx.tables).toEqual(["users", "posts"]);
    expect(ctx.sourceByModule.schema).toBe("realtime");
    expect(ctx.sourceByModule.project).toBe("cache");
  });

  it("rebuilds only the models module when a model changes", async () => {
    state.activeProject = tmpDir;
    await buildContext(tmpDir);
    writeFileSync(join(tmpDir, "app", "Models", "Comment.php"), "<?php");
    const before = state.tinkerCalls;
    const ctx = await buildContext(tmpDir);
    expect(ctx.source).toBe("realtime");
    expect(state.tinkerCalls).toBe(before + 1);
    expect(ctx.models).toEqual(["App\\Models\\User", "App\\Models\\Post"]);
  });

  it("buildContextModule reuses a fresh module cache", async () => {
    state.activeProject = tmpDir;
    const first = (await buildContextModule("routes", tmpDir)) as { count: number };
    const before = state.tinkerCalls;
    const second = (await buildContextModule("routes", tmpDir)) as { count: number };
    expect(state.tinkerCalls).toBe(before);
    expect(first).toEqual(second);
  });

  it("tolerates collector failures with fallbacks", async () => {
    state.activeProject = "/nonexistent-project";
    const ctx = await buildContext("/nonexistent-project");

    expect(ctx.laravel.version).toBe("");
    expect(ctx.laravel.phpVersion).toBe("");
    expect(ctx.laravel.environment).toBe("");
    expect(ctx.laravel.debug).toBe(false);
    expect(ctx.laravel.database).toEqual({ driver: "", name: "" });
    expect(ctx.models.length).toBe(0);
    expect(ctx.tables.length).toBe(0);
    expect(ctx.routes).toEqual({ count: 0, named: [], groups: [] });
    expect(ctx.packages).toEqual({ production: [], dev: [] });
    expect(ctx.frontend).toEqual([]);
    expect(ctx.structure).toEqual({ controllers: 0, views: 0, migrations: 0, tests: 0 });
    expect(ctx.source).toBe("realtime");
    expect(ctx.builtAt).toBeGreaterThan(0);
  });
});
