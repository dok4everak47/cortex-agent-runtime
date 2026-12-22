import { describe, it, expect, vi, afterAll } from "vitest";
import { execFileSync, execSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readTask, writeTask, type TaskRecord } from "../domains/orchestration/state/task-store.js";

function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "orchestration-advance-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(join(dir, "README.md"), "# fixture\n");
  execSync("git add -A && git commit -qm baseline", { cwd: dir, shell: "/bin/sh" });
  return dir;
}

function verifyingTask(
  id: string,
  title: string,
  overrides: Partial<TaskRecord> = {},
): TaskRecord {
  const now = new Date().toISOString();
  const base: TaskRecord = {
    id,
    title,
    status: "VERIFYING",
    agent: null,
    agentBackend: null,
    model: "deepseek/deepseek-v4-flash",
    taskFile: "TASK.md",
    plan: null,
    review: null,
    verification: null,
    history: [
      { from: null, to: "CREATED", at: now, by: "auto" },
      { from: "CREATED", to: "VERIFYING", at: now, by: "auto" },
    ],
    startedAt: now,
    updatedAt: now,
    endedAt: null,
    implementExit: 0,
    implementDurationMs: 1000,
    verify: [{ command: "npm test", exitCode: 0 }],
  };
  return { ...base, ...overrides };
}

function gitLog(cwd: string, fmt: string): string {
  return execSync(`git log -1 --format=${fmt}`, {
    cwd,
    encoding: "utf8",
    shell: "/bin/sh",
  }).trim();
}

function events(p: string): string[] {
  try {
    return readFileSync(join(p, ".htask", "events.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

const dirs: string[] = [];
const state = vi.hoisted(() => ({ projectPath: "" }));

vi.mock("../core/mcp.js", () => ({
  getConfig: () => ({ projectPath: state.projectPath }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function freshDir(): string {
  const dir = makeProject();
  dirs.push(dir);
  state.projectPath = dir;
  return dir;
}

describe("orchestration advance (taskAccept/taskAdvance/doMerge)", () => {
  describe("taskAccept", () => {
    it("accepts a VERIFYING task with all checks passing → ACCEPTED + event", async () => {
      const p = freshDir();
      await writeTask(p, verifyingTask("task-a", "Feature A"));
      const { executeTaskAccept } = await import(
        "../domains/orchestration/tools/task-accept.js"
      );
      const res = await executeTaskAccept({ taskId: "task-a" });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("ACCEPTED");
      const task = await readTask(p, "task-a");
      expect(task?.status).toBe("ACCEPTED");
      expect(task?.history.some((h) => h.to === "ACCEPTED" && h.by === "human")).toBe(true);
      const last = events(p).at(-1) ?? "";
      expect(last).toContain("task.waiting_human");
      expect(last).toContain('reason":"merge"');
    });

    it("rejects a VERIFYING task with failed verification", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", {
          verify: [{ command: "npm test", exitCode: 1 }],
        }),
      );
      const { executeTaskAccept } = await import(
        "../domains/orchestration/tools/task-accept.js"
      );
      const res = await executeTaskAccept({ taskId: "task-a" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("验证未全过");
      expect((await readTask(p, "task-a"))?.status).toBe("VERIFYING");
    });

    it("rejects a non-VERIFYING task", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", { status: "ACCEPTED" }),
      );
      const { executeTaskAccept } = await import(
        "../domains/orchestration/tools/task-accept.js"
      );
      const res = await executeTaskAccept({ taskId: "task-a" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("只有 VERIFYING 可 accept");
    });

    it("returns a friendly failure when the task does not exist", async () => {
      freshDir();
      const { executeTaskAccept } = await import(
        "../domains/orchestration/tools/task-accept.js"
      );
      const res = await executeTaskAccept({ taskId: "task-nope" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("不存在");
    });

    it("accepts the specified taskId even when the current task differs", async () => {
      const p = freshDir();
      await writeTask(p, verifyingTask("task-a", "Feature A"));
      await writeTask(p, verifyingTask("task-b", "Feature B"));
      const { executeTaskAccept } = await import(
        "../domains/orchestration/tools/task-accept.js"
      );
      const res = await executeTaskAccept({ taskId: "task-b" });
      expect(res.isError).toBe(false);
      expect((await readTask(p, "task-b"))?.status).toBe("ACCEPTED");
      expect((await readTask(p, "task-a"))?.status).toBe("VERIFYING");
    });
  });

  describe("taskAdvance", () => {
    it("is idempotent for a MERGED task (no-op success)", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", {
          status: "MERGED",
          endedAt: new Date().toISOString(),
        }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a" });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("无操作");
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
    });

    it("blocks a VERIFYING task whose verification did not pass", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", {
          verify: [{ command: "npm test", exitCode: 1 }],
        }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a" });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("验证未全过");
      expect((await readTask(p, "task-a"))?.status).toBe("VERIFYING");
    });

    it("stops at WAITING_HUMAN without advancing when the approval gate needs a human", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", {
          plan: { risk: ["database"], pipeline: ["implement"] },
        }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("WAITING_HUMAN");
      expect((await readTask(p, "task-a"))?.status).toBe("VERIFYING");
    });

    it("auto-advances a VERIFYING task without a plan all the way to MERGED with a git commit", async () => {
      const p = freshDir();
      mkdirSync(join(p, "src"));
      writeFileSync(join(p, "src", "feature.ts"), "export const a = 1\n");
      await writeTask(p, verifyingTask("task-a", "Feature A"));
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("MERGED");
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
      expect(gitLog(p, "%s")).toBe("Feature A");
      const last = events(p).at(-1) ?? "";
      expect(last).toContain("task.completed");
      expect(last).toContain('"status":"MERGED"');
    });

    it("auto-advances through the gate when the policy is auto (low_risk false)", async () => {
      const p = freshDir();
      mkdirSync(join(p, ".htask"), { recursive: true });
      writeFileSync(
        join(p, ".htask", "approval.yaml"),
        "rules:\n  high_risk: true\n  low_risk: false\n",
      );
      mkdirSync(join(p, "src"));
      writeFileSync(join(p, "src", "feature.ts"), "export const a = 1\n");
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", {
          plan: { risk: [], pipeline: ["implement"] },
        }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
    });

    it("merges an ACCEPTED task: commit message = title, excludes REPORT/REVIEW/.htask", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", { status: "ACCEPTED" }),
      );
      mkdirSync(join(p, "src"));
      writeFileSync(join(p, "src", "feature.ts"), "export const a = 1\n");
      writeFileSync(join(p, "REPORT.md"), "# report\n");
      writeFileSync(join(p, "REVIEW.md"), "# review\n");
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
      expect(gitLog(p, "%s")).toBe("Feature A");
      const names = execSync("git diff --name-only HEAD~1 HEAD", {
        cwd: p,
        encoding: "utf8",
        shell: "/bin/sh",
      }).split("\n");
      expect(names).toContain("src/feature.ts");
      expect(names).not.toContain("REPORT.md");
      expect(names).not.toContain("REVIEW.md");
      expect(names.some((n) => n.startsWith(".htask"))).toBe(false);
    });

    it("gracefully archives a task with no code changes (nothing to commit)", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", { status: "ACCEPTED" }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("仅归档");
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
    });

    it("skips push when noPush is set", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", { status: "ACCEPTED" }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("跳过 git push");
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
    });

    it("warns only (does not fail) when push fails against a repo without a remote", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", { status: "ACCEPTED" }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: false });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("push 失败");
      expect((await readTask(p, "task-a"))?.status).toBe("MERGED");
    });

    it("skips with a friendly message for a not-yet-started CREATED task", async () => {
      const p = freshDir();
      await writeTask(
        p,
        verifyingTask("task-a", "Feature A", { status: "CREATED" }),
      );
      const { executeTaskAdvance } = await import(
        "../domains/orchestration/tools/task-advance.js"
      );
      const res = await executeTaskAdvance({ taskId: "task-a", noPush: true });
      expect(res.isError).toBe(false);
      expect(res.content[0].text).toContain("未开始");
      expect((await readTask(p, "task-a"))?.status).toBe("CREATED");
    });
  });
});

// 回归：空 verify 不是「全过」。
// 修复前 `[].every((r) => r.exitCode === 0)` 恒为 true，于是从未验证过的任务
// 会被判定通过并一路 accept / commit / push。
describe("verification gate: empty verify must not pass", () => {
  it("taskAccept rejects a task with no verify entries", async () => {
    const p = freshDir();
    await writeTask(p, verifyingTask("task-empty", "Feature X", { verify: [] }));
    const { executeTaskAccept } = await import(
      "../domains/orchestration/tools/task-accept.js"
    );
    const res = await executeTaskAccept({ taskId: "task-empty" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("未声明任何验证步骤");
    expect((await readTask(p, "task-empty"))?.status).toBe("VERIFYING");
  });

  it("taskAdvance blocks a task with no verify entries and makes no commit", async () => {
    const p = freshDir();
    await writeTask(p, verifyingTask("task-empty", "Feature X", { verify: [] }));
    const before = gitLog(p, "%s");
    const { executeTaskAdvance } = await import(
      "../domains/orchestration/tools/task-advance.js"
    );
    const res = await executeTaskAdvance({ taskId: "task-empty", noPush: true });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("未声明任何验证步骤");
    expect((await readTask(p, "task-empty"))?.status).toBe("VERIFYING");
    expect(gitLog(p, "%s")).toBe(before);
  });

  it("still accepts a task whose single verify entry passed", async () => {
    const p = freshDir();
    await writeTask(
      p,
      verifyingTask("task-ok", "Feature Y", { verify: [{ command: "npm test", exitCode: 0 }] }),
    );
    const { executeTaskAccept } = await import(
      "../domains/orchestration/tools/task-accept.js"
    );
    const res = await executeTaskAccept({ taskId: "task-ok" });
    expect(res.isError).toBe(false);
    expect((await readTask(p, "task-ok"))?.status).toBe("ACCEPTED");
  });
});
