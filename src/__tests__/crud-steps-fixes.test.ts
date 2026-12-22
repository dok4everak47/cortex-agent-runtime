import { describe, it, expect, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const state = vi.hoisted(() => ({ onCreate: null as null | ((command: string) => void) }));
vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (command: string) => {
    state.onCreate?.(command);
    return "";
  },
  runArtisanResult: () => ({ ok: true, output: "", exitCode: 0 }),
  runTinker: () => "",
  getConfig: () => ({ projectPath: "" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

function makeProject(): string {
  return mkdtempSync(join(tmpdir(), "crud-fixes-"));
}

describe("migration 步骤按实际文件名查找", () => {
  it("自定义 table 与 entityPlural 不同时仍然能找到刚生成的文件", async () => {
    const p = makeProject();
    try {
      const dir = join(p, "database", "migrations");
      mkdirSync(dir, { recursive: true });
      // 模拟 artisan：按「迁移名」生成文件（create_posts_table，而非按表名命名）
      const file = join(dir, "2026_01_01_000000_create_posts_table.php");
      state.onCreate = (command: string) => {
        const matched = /make:migration\s+(\S+)/.exec(command);
        if (!matched) return;
        writeFileSync(
          join(dir, `2026_01_01_000000_${matched[1]}.php`),
          `<?php\nSchema::create('blog_posts', function (Blueprint $table) {\n    $table->id();\n});\n`,
        );
      };

      const { execute } = await import("../domains/laravel/workflows/crud/steps/migration.js");
      const res = await execute(
        { table: "blog_posts", entityPlural: "posts", fields: [{ name: "title", type: "string" }] },
        p,
      );

      expect(res.status).toBe("done");
      expect(res.file).toBe("database/migrations/2026_01_01_000000_create_posts_table.php");
      expect(readFileSync(file, "utf-8")).toContain("$table->string('title');");
    } finally {
      state.onCreate = null;
      rmSync(p, { recursive: true, force: true });
    }
  });
});

describe("外键校验规则的表名要真正复数化", () => {
  it("category_id → exists:categories,id（不是 categorys）", async () => {
    const p = makeProject();
    try {
      const dir = join(p, "app", "Http", "Requests");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, "StorePostRequest.php");
      writeFileSync(
        file,
        "<?php\nclass StorePostRequest {\n    public function rules(): array\n    {\n        return [\n        ];\n    }\n}\n",
      );

      const { execute } = await import("../domains/laravel/workflows/crud/steps/request.js");
      const res = await execute(
        {
          entityPascal: "Post",
          fields: [{ name: "category_id", type: "foreignId" }],
        },
        p,
      );

      expect(res.status).toBe("done");
      const content = readFileSync(file, "utf-8");
      expect(content).toContain("exists:categories,id");
      expect(content).not.toContain("categorys");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});

describe("命令默认超时", () => {
  it("导出的默认上限是有限值，且显式超时会生效", async () => {
    const { DEFAULT_COMMAND_TIMEOUT_MS, runCommandResult } = await import("../core/mcp.js");
    expect(Number.isFinite(DEFAULT_COMMAND_TIMEOUT_MS)).toBe(true);
    expect(DEFAULT_COMMAND_TIMEOUT_MS).toBeGreaterThan(0);

    const res = runCommandResult([process.execPath, "-e", "setTimeout(() => {}, 60000)"], {
      timeout: 300,
    });
    expect(res.ok).toBe(false);
  }, 20_000);
});
