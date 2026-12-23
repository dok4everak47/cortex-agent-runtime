import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

/** 注入 parse/makePlan/execute，把项目探测与真实生成都隔离掉，只验证 mode 是否诚实。 */
function deps(executedValue: unknown) {
  return {
    getProjectPath: () => mkdtempSync(join(tmpdir(), "intent-mode-")),
    parseIntent: async (input: string) =>
      ({
        action: "add_policy",
        entity: "Post",
        fields: [],
        summary: input,
        raw: input,
        confidence: 0.9,
        source: "rule",
        options: {},
      }) as never,
    makePlan: async () => ({ summary: "plan", steps: [], context: {} }) as never,
    execute: async () => executedValue,
  };
}

describe("intentPlanner 的 mode 必须反映真实执行情况", () => {
  it("动作没有执行器时返回 plan_only，而不是 executed", async () => {
    const { handleIntentPlanner } = await import("../domains/laravel/planner/index.js");
    const res = await handleIntentPlanner(
      { request: "给文章加权限策略", dryRun: false, confirmed: true },
      deps({ executed: false, note: "no workflow" }) as never,
    );
    const payload = JSON.parse(res.content[0].text as string);

    expect(payload.mode).toBe("plan_only");
    expect(payload.mode).not.toBe("executed");
    expect(payload.note).toContain("no workflow");
  });

  it("真正执行过时仍然是 executed", async () => {
    const { handleIntentPlanner } = await import("../domains/laravel/planner/index.js");
    const res = await handleIntentPlanner(
      { request: "给文章加权限策略", dryRun: false, confirmed: true },
      deps({ runId: "r1", steps: [], status: "success" }) as never,
    );
    const payload = JSON.parse(res.content[0].text as string);

    expect(payload.mode).toBe("executed");
    expect(payload.executed.runId).toBe("r1");
  });
});
