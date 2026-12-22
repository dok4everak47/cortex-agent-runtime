import { describe, it, expect, vi, beforeEach } from "vitest";

// 表名会被拼进一段 PHP 交给 tinker 执行，所以这里必须确认「非法表名根本没送到 tinker」。
const calls: string[] = [];
vi.mock("../domains/laravel/mcp.js", () => ({
  runTinker: (script: string) => {
    calls.push(script);
    return "";
  },
  getConfig: () => ({ projectPath: "" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

beforeEach(() => {
  calls.length = 0;
});

describe("schema 工具的 table 参数", () => {
  it("rejects PHP injection payloads without invoking tinker", async () => {
    const { executeSchema } = await import("../domains/laravel/tools/schema.js");
    const payloads = [
      '"; system("id"); //',
      "users'); system('id'); //",
      "users\\'; system('id'); //",
      "users; DROP TABLE users;--",
      "$(id)",
      "`id`",
    ];
    for (const table of payloads) {
      const res = executeSchema({ action: "columns", table });
      expect(res.isError, `${table} 应当被拒绝`).toBe(true);
      expect(res.content[0].text).toMatch(/invalid table name/);
    }
    expect(calls).toEqual([]);
  });

  it("accepts a plain table name and builds a single-quoted lookup", async () => {
    const { executeSchema } = await import("../domains/laravel/tools/schema.js");
    const res = executeSchema({ action: "columns", table: "users" });
    expect(res.isError).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("getColumns('users')");
    // 提示语也必须是单引号，否则表名会被插值进双引号字符串
    expect(calls[0]).toContain("echo 'Table users not found or has no columns.'");
    expect(calls[0]).not.toMatch(/echo "Table/);
  });

  it("accepts schema-qualified names", async () => {
    const { executeSchema } = await import("../domains/laravel/tools/schema.js");
    const res = executeSchema({ action: "columns", table: "public.users" });
    expect(res.isError).toBe(false);
    expect(calls[0]).toContain("getColumns('public.users')");
  });
});
