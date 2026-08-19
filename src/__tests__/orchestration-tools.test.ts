import { describe, it, expect, vi, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createTask, writeTask } from "../domains/orchestration/state/task-store.js";

function makeProject(): string {
  return mkdtempSync(join(tmpdir(), "orchestration-tools-"));
}

const state = vi.hoisted(() => ({ projectPath: "" }));

vi.mock("../core/mcp.js", () => ({
  getConfig: () => ({ projectPath: state.projectPath }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

afterAll(() => {
  if (state.projectPath) rmSync(state.projectPath, { recursive: true, force: true });
});

function freshDir(): void {
  if (state.projectPath) rmSync(state.projectPath, { recursive: true, force: true });
  state.projectPath = makeProject();
}

describe("orchestration tools", () => {
  describe("taskStatus", () => {
    it("returns a friendly message when .htask is missing", async () => {
      freshDir();
      const { executeTaskStatus } = await import(
        "../domains/orchestration/tools/task-status.js"
      );
      const result = await executeTaskStatus();
      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain(".htask");
    });

    it("returns '(no tasks)' when .htask exists but has no tasks", async () => {
      freshDir();
      mkdirSync(join(state.projectPath, ".htask"), { recursive: true });
      const { executeTaskStatus } = await import(
        "../domains/orchestration/tools/task-status.js"
      );
      const result = await executeTaskStatus();
      expect(result.isError).toBe(false);
      expect(result.content[0].text).toBe("(no tasks)");
    });

    it("lists all tasks with state, next step, dwell and a status summary", async () => {
      freshDir();
      const a = await createTask(state.projectPath, { title: "Alpha" });
      const b = await createTask(state.projectPath, { title: "Beta" });
      b.status = "MERGED";
      b.endedAt = new Date().toISOString();
      b.updatedAt = new Date().toISOString();
      await writeTask(state.projectPath, b);

      const { executeTaskStatus } = await import(
        "../domains/orchestration/tools/task-status.js"
      );
      const result = await executeTaskStatus();
      expect(result.isError).toBe(false);
      const text = result.content[0].text;
      expect(text).toContain(a.id);
      expect(text).toContain("Alpha");
      expect(text).toContain("Beta");
      expect(text).toContain("CREATED");
      expect(text).toContain("MERGED");
      expect(text).toContain("WAITING_HUMAN");
      expect(text).toContain("DONE");
      expect(text).toContain("状态摘要: 共 2 个任务");
    });

    it("marks a stale task as 卡住", async () => {
      freshDir();
      const t = await createTask(state.projectPath, { title: "Stale" });
      t.status = "IMPLEMENTING";
      t.updatedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      await writeTask(state.projectPath, t);

      const { executeTaskStatus } = await import(
        "../domains/orchestration/tools/task-status.js"
      );
      const result = await executeTaskStatus();
      expect(result.isError).toBe(false);
      const text = result.content[0].text;
      expect(text).toContain("卡住");
      expect(text).toContain("STALE");
    });
  });

  describe("taskMetrics", () => {
    it("returns a friendly message when .htask is missing", async () => {
      freshDir();
      const { executeTaskMetrics } = await import(
        "../domains/orchestration/tools/task-metrics.js"
      );
      const result = await executeTaskMetrics();
      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain(".htask");
    });

    it("returns '(no tasks)' when there are no task records", async () => {
      freshDir();
      mkdirSync(join(state.projectPath, ".htask"), { recursive: true });
      const { executeTaskMetrics } = await import(
        "../domains/orchestration/tools/task-metrics.js"
      );
      const result = await executeTaskMetrics();
      expect(result.isError).toBe(false);
      expect(result.content[0].text).toBe("(no tasks)");
    });

    it("reports TTV table, wait ratio and bottleneck ranking for complete data", async () => {
      freshDir();
      const mk = async (
        title: string,
        created: string,
        verifying: string,
        accepted: string,
        merged: string,
        implMs: number,
      ) => {
        const t = await createTask(state.projectPath, { title });
        t.status = "MERGED";
        t.endedAt = merged;
        t.history = [
          { from: null, to: "CREATED", at: created, by: "auto" },
          { from: "CREATED", to: "VERIFYING", at: verifying, by: "auto" },
          { from: "VERIFYING", to: "ACCEPTED", at: accepted, by: "alice" },
          { from: "ACCEPTED", to: "MERGED", at: merged, by: "auto" },
        ];
        t.implementDurationMs = implMs;
        await writeTask(state.projectPath, t);
      };
      await mk(
        "Alpha",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T02:00:00.000Z",
        "2026-01-01T03:00:00.000Z",
        "2026-01-01T04:00:00.000Z",
        60_000,
      );
      await mk(
        "Beta",
        "2026-01-02T00:00:00.000Z",
        "2026-01-02T01:00:00.000Z",
        "2026-01-02T03:00:00.000Z",
        "2026-01-02T04:00:00.000Z",
        120_000,
      );

      const { executeTaskMetrics } = await import(
        "../domains/orchestration/tools/task-metrics.js"
      );
      const result = await executeTaskMetrics();
      expect(result.isError).toBe(false);
      const text = result.content[0].text;
      expect(text).toContain("等待占比");
      expect(text).toContain("瓶颈");
      expect(text).toContain("2/2 任务完整");
    });

    it("annotates tasks with missing data using ⚠️", async () => {
      freshDir();
      const t = await createTask(state.projectPath, { title: "Fresh" });
      t.implementDurationMs = null;
      await writeTask(state.projectPath, t);

      const { executeTaskMetrics } = await import(
        "../domains/orchestration/tools/task-metrics.js"
      );
      const result = await executeTaskMetrics();
      expect(result.isError).toBe(false);
      const text = result.content[0].text;
      expect(text).toContain("⚠️缺");
      expect(text).toContain("未计入汇总");
    });
  });

  describe("policyGet", () => {
    it("reports file source with high/low rules and the yaml path", async () => {
      freshDir();
      mkdirSync(join(state.projectPath, ".htask"), { recursive: true });
      writeFileSync(
        join(state.projectPath, ".htask", "approval.yaml"),
        "rules:\n  high_risk: true\n  low_risk: false\n",
      );

      const { executePolicyGet } = await import(
        "../domains/orchestration/tools/policy-get.js"
      );
      const result = await executePolicyGet();
      expect(result.isError).toBe(false);
      const text = result.content[0].text;
      expect(text).toContain("来源: file");
      expect(text).toContain("high_risk: true");
      expect(text).toContain("low_risk: false");
      expect(text).toContain("approval.yaml");
    });

    it("reports default source when no approval.yaml exists", async () => {
      freshDir();
      const { executePolicyGet } = await import(
        "../domains/orchestration/tools/policy-get.js"
      );
      const result = await executePolicyGet();
      expect(result.isError).toBe(false);
      const text = result.content[0].text;
      expect(text).toContain("来源: default");
      expect(text).toContain("high_risk: true");
    });
  });

  describe("manifest registration", () => {
    it("orchestration domain registers the 3 read-only + 2 write tools", async () => {
      const { orchestrationDomain } = await import(
        "../domains/orchestration/manifest.js"
      );
      const names = orchestrationDomain.getTools().map((t) => t.name);
      expect(names).toEqual([
        "taskStatus",
        "taskMetrics",
        "policyGet",
        "taskAccept",
        "taskAdvance",
      ]);
      for (const name of names) {
        expect(orchestrationDomain.getHandlers()[name], `missing handler for ${name}`).toBeTruthy();
      }
    });
  });
});
