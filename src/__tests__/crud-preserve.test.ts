import { describe, it, expect, vi } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// 步骤里会调用 artisan；这里不需要真正执行 Laravel 命令。
vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: () => "",
  getConfig: () => ({ projectPath: "" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

function makeProject(): string {
  return mkdtempSync(join(tmpdir(), "crud-preserve-"));
}

describe("可在既有文件上就地改写的步骤必须留下原文", () => {
  it("route 步骤返回改动前的 routes/web.php 内容", async () => {
    const p = makeProject();
    try {
      const rel = "routes/web.php";
      const original = "<?php\nuse Illuminate\\Support\\Facades\\Route;\n\nRoute::get('/', fn () => 'home');\n";
      mkdirSync(join(p, "routes"), { recursive: true });
      writeFileSync(join(p, rel), original);

      const { execute } = await import("../domains/laravel/workflows/crud/steps/route.js");
      const res = await execute({ entityPascal: "Comment", entityPlural: "comments" }, p);

      expect(res.status).toBe("done");
      expect(res.modifiedFiles?.[0]?.file).toBe(rel);
      expect(res.modifiedFiles?.[0]?.before).toBe(original);

      // 文件仍是用户的文件，只是多了路由
      const after = readFileSync(join(p, rel), "utf-8");
      expect(after).toContain("Route::get('/', fn () => 'home')");
      expect(after).toContain("Route::resource('comments'");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("路由已存在时不重复追加，也不返回快照", async () => {
    const p = makeProject();
    try {
      const rel = "routes/web.php";
      const withRoute = "<?php\nRoute::resource('comments', CommentController::class);\n";
      mkdirSync(join(p, "routes"), { recursive: true });
      writeFileSync(join(p, rel), withRoute);

      const { execute } = await import("../domains/laravel/workflows/crud/steps/route.js");
      const res = await execute({ entityPascal: "Comment", entityPlural: "comments" }, p);

      expect(res.status).toBe("done");
      expect(res.modifiedFiles).toBeUndefined();
      expect(readFileSync(join(p, rel), "utf-8")).toBe(withRoute);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("model 步骤返回改动前的模型内容", async () => {
    const p = makeProject();
    try {
      const rel = "app/Models/Comment.php";
      const original = "<?php\n\nnamespace App\\Models;\n\nclass Comment extends Model\n{\n}\n";
      mkdirSync(join(p, "app", "Models"), { recursive: true });
      writeFileSync(join(p, rel), original);

      const { execute } = await import("../domains/laravel/workflows/crud/steps/model.js");
      const res = await execute(
        { entityPascal: "Comment", fields: [{ name: "title", type: "string" }] },
        p,
      );

      expect(res.status).toBe("done");
      expect(existsSync(join(p, rel))).toBe(true);
      expect(res.modifiedFiles?.[0]?.before).toBe(original);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});
