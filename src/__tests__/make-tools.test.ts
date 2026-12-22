import { describe, it, expect, vi, beforeEach } from "vitest";

const ran: string[] = [];
vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (command: string) => {
    ran.push(command);
    return "";
  },
  runArtisanResult: (command: string) => {
    ran.push(command);
    return { ok: true, output: "", exitCode: 0 };
  },
  runTinker: () => "",
  getConfig: () => ({ projectPath: "" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

beforeEach(() => {
  ran.length = 0;
});

describe("makeModel 的 flag 拼接", () => {
  it("多个 flag 之间必须有空格", async () => {
    const { executeMakeModel } = await import("../domains/laravel/tools/make-model.js");
    executeMakeModel({ name: "Post", migration: true, factory: true, seed: true });
    expect(ran).toEqual(["make:model Post -m -f -s"]);
  });

  it("没有 flag 时不加尾随空格", async () => {
    const { executeMakeModel } = await import("../domains/laravel/tools/make-model.js");
    executeMakeModel({ name: "Post" });
    expect(ran).toEqual(["make:model Post"]);
  });
});

describe("makeMigration 的 --create 必须带表名", () => {
  it("create + table 合成 --create=<table>", async () => {
    const { executeMakeMigration } = await import("../domains/laravel/tools/make-migration.js");
    executeMakeMigration({ name: "create_posts_table", create: true, table: "posts" });
    // 与既有行为一致：table 与 create 同时给时两个 flag 都出，只是 create 必须带值
    expect(ran).toEqual(["make:migration create_posts_table --table=posts --create=posts"]);
  });

  it("只给 table 时不加 --create", async () => {
    const { executeMakeMigration } = await import("../domains/laravel/tools/make-migration.js");
    executeMakeMigration({ name: "add_slug_to_posts", table: "posts" });
    expect(ran).toEqual(["make:migration add_slug_to_posts --table=posts"]);
  });

  it("table 省略时按 create_<table>_table 约定推导", async () => {
    const { executeMakeMigration } = await import("../domains/laravel/tools/make-migration.js");
    executeMakeMigration({ name: "create_posts_table", create: true });
    // 与既有行为一致：table 与 create 同时给时两个 flag 都出，只是 create 必须带值
    expect(ran).toEqual(["make:migration create_posts_table --table=posts --create=posts"]);
  });

  it("既没 table 也无法推导时报错，且不调用 artisan", async () => {
    const { executeMakeMigration } = await import("../domains/laravel/tools/make-migration.js");
    const res = executeMakeMigration({ name: "add_slug_to_posts", create: true });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/requires a table name/);
    expect(ran).toEqual([]);
  });
});
