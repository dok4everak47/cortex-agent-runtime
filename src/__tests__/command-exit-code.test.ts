import { describe, it, expect, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const state = vi.hoisted(() => ({
  projectPath: "",
  artisan: { ok: true, output: "", exitCode: 0 as number | null },
}));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: () => state.artisan.output,
  runArtisanResult: () => state.artisan,
  runTinker: () => "",
  getConfig: () => ({ projectPath: state.projectPath }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

function makeProject(): string {
  const p = mkdtempSync(join(tmpdir(), "exit-code-"));
  mkdirSync(join(p, "tests", "Feature"), { recursive: true });
  mkdirSync(join(p, "database", "migrations"), { recursive: true });
  state.projectPath = p;
  return p;
}

describe("命令退出码不再被吞掉", () => {
  it("runCommandResult 保留失败命令的退出码", async () => {
    const { runCommandResult } = await import("../core/mcp.js");
    const okRun = runCommandResult([process.execPath, "-e", "console.log('fine')"]);
    expect(okRun.ok).toBe(true);
    expect(okRun.exitCode).toBe(0);
    expect(okRun.output).toBe("fine");

    const badRun = runCommandResult([process.execPath, "-e", "console.error('boom'); process.exit(3)"]);
    expect(badRun.ok).toBe(false);
    expect(badRun.exitCode).toBe(3);
    expect(badRun.output).toContain("boom");

    // 旧 API 仍然只返回文本（查看类调用依赖它），但不能用来判断成败
    const { runCommand } = await import("../core/mcp.js");
    expect(runCommand([process.execPath, "-e", "process.exit(3)"])).toContain("exit code 3");
  });

  it("测试步骤在 artisan test 失败时返回 failed 而不是 done", async () => {
    const p = makeProject();
    try {
      // 预先放好测试文件，避免依赖 make:test
      writeFileSync(join(p, "tests", "Feature", "CommentTest.php"), "<?php\n");
      state.artisan = { ok: false, output: "1 failure(s)", exitCode: 1 };

      const { execute } = await import("../domains/laravel/workflows/crud/steps/test.js");
      const res = await execute(
        {
          entityPascal: "Comment",
          entitySnake: "comment",
          entityPlural: "comments",
          table: "comments",
          fields: [{ name: "title", type: "string" }],
        },
        p,
      );

      expect(res.status).toBe("failed");
      expect(res.error).toMatch(/tests failed/);
      expect(res.testOutput).toContain("1 failure");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("测试通过时仍然返回 done", async () => {
    const p = makeProject();
    try {
      writeFileSync(join(p, "tests", "Feature", "PostTest.php"), "<?php\n");
      state.artisan = { ok: true, output: "OK (3 tests)", exitCode: 0 };

      const { execute } = await import("../domains/laravel/workflows/crud/steps/test.js");
      const res = await execute(
        {
          entityPascal: "Post",
          entitySnake: "post",
          entityPlural: "posts",
          table: "posts",
          fields: [],
        },
        p,
      );

      expect(res.status).toBe("done");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});
