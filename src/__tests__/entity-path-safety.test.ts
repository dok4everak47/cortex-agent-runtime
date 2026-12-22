import { describe, it, expect, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const state = vi.hoisted(() => ({ projectPath: "" }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: () => "",
  runTinker: () => "",
  getConfig: () => ({ projectPath: state.projectPath }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

function makeProject(): string {
  const p = mkdtempSync(join(tmpdir(), "entity-path-"));
  state.projectPath = p;
  return p;
}

describe("实体名不能当路径用", () => {
  it("rejects traversal at every generator entry point", async () => {
    const p = makeProject();
    try {
      const payloads = ["../../../../tmp/evil", "a/b", "..", "a\\b", "1abc", "", "with space"];
      const crud = await import("../domains/laravel/workflows/crud-generator.js");
      const api = await import("../domains/laravel/workflows/api-generator.js");
      const feature = await import("../domains/laravel/workflows/feature-generator.js");

      for (const entity of payloads) {
        if (entity === "") continue; // 空值有独立的 'required' 报错
        for (const fn of [crud.executeCrudGenerator, api.executeApiGenerator, feature.executeCreateFeature]) {
          const res = await fn({ entity });
          expect(res.isError, `${entity} 应当被拒绝`).toBe(true);
          expect(res.content[0].text).toMatch(/invalid entity name/);
        }
      }
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("accepts a normal model name", async () => {
    const p = makeProject();
    try {
      const { isValidEntityName } = await import("../domains/laravel/workflows/crud/planner.js");
      expect(isValidEntityName("Comment")).toBe(true);
      expect(isValidEntityName("BlogPost")).toBe(true);
      expect(isValidEntityName("Post2")).toBe(true);
      expect(isValidEntityName("../etc/passwd")).toBe(false);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("resolveInside refuses to escape the project root", async () => {
    const p = makeProject();
    try {
      const { resolveInside } = await import("../domains/laravel/workflows/crud/planner.js");
      expect(resolveInside(p, "resources", "views", "comments")).toBe(join(p, "resources", "views", "comments"));
      expect(() => resolveInside(p, "..", "..", "tmp", "evil")).toThrow(/outside the project/);
      expect(resolveInside(p, "sibling-of-root-is-fine")).toBe(join(p, "sibling-of-root-is-fine"));
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("views 步骤即使被直接喂进穿越路径也不会写到项目外", async () => {
    const p = makeProject();
    // 清理历史残留：这个路径正是修复前漏洞真的会写出来的地方
    rmSync("/tmp/awf-evil-views", { recursive: true, force: true });
    try {
      const { execute } = await import("../domains/laravel/workflows/feature/steps/views.js");
      await expect(
        execute(
          {
            entityPascal: "Comment",
            entitySnake: "comment",
            entityPlural: "../../../../tmp/awf-evil-views",
            fields: [],
          },
          p,
        ),
      ).rejects.toThrow(/outside the project/);
      expect(existsSync("/tmp/awf-evil-views")).toBe(false);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});
