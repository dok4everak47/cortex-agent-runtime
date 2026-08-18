/**
 * cortex orchestration 编排域（迁移自 src/domains/orchestration/）
 *  - taskStatus / taskMetrics / policyGet：只读（.htask 任务状态、指标、审批策略）
 *  - taskAccept：人工确认 VERIFYING → ACCEPTED
 *  - taskAdvance：自动推进 VERIFYING/ACCEPTED → doMerge（git add/commit/push）
 * 状态存储与 htask 完全兼容：.htask/tasks/*.json + .htask/state.json + events.jsonl + approval.yaml
 * 警告：taskAdvance 会执行 git commit + push——注册此工具意味着授权 LLM 自动提交代码。
 */
import { spawn, spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { access, appendFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { LaravelRuntime } from "./runtime";

// ═══════════ 状态机（迁移自 state/state-machine.ts） ═══════════
export const STATES = [
  "CREATED", "PLANNING", "IMPLEMENTING", "REVIEWING", "VERIFYING",
  "ACCEPTED", "MERGED", "FAILED", "CANCELLED",
] as const;

export type TaskStatus = (typeof STATES)[number];
export const TERMINAL: ReadonlySet<TaskStatus> = new Set(["MERGED", "FAILED", "CANCELLED"]);

export const TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  CREATED: ["PLANNING", "FAILED", "CANCELLED"],
  PLANNING: ["IMPLEMENTING", "FAILED", "CANCELLED"],
  IMPLEMENTING: ["REVIEWING", "VERIFYING", "FAILED", "CANCELLED"],
  REVIEWING: ["VERIFYING", "FAILED", "CANCELLED"],
  VERIFYING: ["ACCEPTED", "FAILED", "CANCELLED"],
  ACCEPTED: ["MERGED", "CANCELLED"],
  MERGED: [],
  FAILED: ["PLANNING"],
  CANCELLED: [],
};

export interface HistoryEntry {
  from: string | null;
  to: string;
  at: string;
  by: string;
}

// ═══════════ 任务存储（迁移自 state/task-store.ts） ═══════════
export const DEFAULT_MODEL = "deepseek/deepseek-v4-flash";

export interface Plan {
  complexity?: string;
  risk?: string[];
  pipeline?: string[];
  estimated?: { files?: number; minutes?: number };
  suggestModel?: string;
  suggestReview?: boolean;
  approval?: string;
}

export interface VerifyResult {
  command: string;
  exitCode: number;
  output?: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  status: TaskStatus;
  agent: string | null;
  agentBackend?: string | null;
  model: string;
  taskFile: string;
  plan: Plan | null;
  review: unknown | null;
  verification: unknown | null;
  history: HistoryEntry[];
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  implementExit: number | string | null;
  implementDurationMs: number | null;
  verify: VerifyResult[];
}

export interface StateFile {
  currentId?: string;
  status?: string;
  title?: string;
  taskFile?: string;
  agent?: string | null;
  model?: string;
  startedAt?: string;
  endedAt?: string;
  implementExit?: number | string | null;
  implementDurationMs?: number | null;
  verify?: unknown;
}

export function newTaskId(title = ""): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 12);
  return `task-${date}-${slug || "task"}`;
}

// 兼容 htask 的目录布局（.htask 也可被独立 htask CLI 读取）
function tasksDir(cwd: string): string {
  return join(cwd, ".htask", "tasks");
}
function taskPath(cwd: string, id: string): string {
  return join(tasksDir(cwd), `${id}.json`);
}
function statePath(cwd: string): string {
  return join(cwd, ".htask", "state.json");
}

export async function writeTask(cwd: string, task: TaskRecord): Promise<void> {
  await mkdir(tasksDir(cwd), { recursive: true });
  await writeFile(taskPath(cwd, task.id), JSON.stringify(task, null, 2) + "\n");
}

export async function readTask(cwd: string, id: string): Promise<TaskRecord | null> {
  try {
    return JSON.parse(await readFile(taskPath(cwd, id), "utf8")) as TaskRecord;
  } catch {
    return null;
  }
}

export async function readAllTasks(cwd: string): Promise<TaskRecord[]> {
  let names: string[];
  try {
    names = await readdir(tasksDir(cwd));
  } catch {
    return [];
  }
  const tasks: TaskRecord[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try {
      const t = JSON.parse(await readFile(join(tasksDir(cwd), n), "utf8")) as TaskRecord;
      if (t && t.id) tasks.push(t);
    } catch {
      // 跳过损坏文件
    }
  }
  tasks.sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? "")));
  return tasks;
}

export async function readState(cwd: string): Promise<StateFile | null> {
  try {
    return JSON.parse(await readFile(statePath(cwd), "utf8")) as StateFile;
  } catch {
    return null;
  }
}

const LEGACY_STATUS_MAP: Record<string, TaskStatus> = {
  running: "IMPLEMENTING",
  implementing: "IMPLEMENTING",
  verifying: "VERIFYING",
  done: "VERIFYING",
  failed: "FAILED",
};

export async function migrateLegacyState(cwd: string): Promise<TaskRecord | null> {
  const raw = await readState(cwd);
  if (!raw || typeof raw !== "object") return null;
  if (raw.currentId) return null;
  const started = raw.startedAt ? new Date(raw.startedAt) : new Date();
  const dateStr = started.toISOString().slice(0, 10).replace(/-/g, "");
  const id = `task-${dateStr}-legacy`;
  const now = new Date().toISOString();
  const newStatus = LEGACY_STATUS_MAP[raw.status ?? ""] ?? "VERIFYING";
  const updated = raw.endedAt ?? raw.startedAt ?? now;
  const task: TaskRecord = {
    id,
    title: raw.title ?? basename(raw.taskFile ?? "TASK.md"),
    status: newStatus,
    agent: raw.agent ?? null,
    model: raw.model ?? DEFAULT_MODEL,
    taskFile: raw.taskFile ?? "TASK.md",
    plan: null,
    review: null,
    verification: null,
    history: [{ from: "CREATED", to: newStatus, at: raw.startedAt ?? now, by: "migration" }],
    startedAt: raw.startedAt ?? now,
    updatedAt: updated,
    endedAt: TERMINAL.has(newStatus) ? updated : null,
    implementExit: raw.implementExit ?? null,
    implementDurationMs: raw.implementDurationMs ?? null,
    verify: Array.isArray(raw.verify) ? (raw.verify as VerifyResult[]) : [],
  };
  await writeTask(cwd, task);
  await writeFile(join(cwd, ".htask", "state.json"), JSON.stringify({ currentId: id }, null, 2) + "\n");
  return task;
}

export async function currentTask(cwd: string): Promise<TaskRecord | null> {
  const state = await readState(cwd);
  if (!state) return null;
  if (state.currentId) return readTask(cwd, state.currentId);
  return migrateLegacyState(cwd);
}

export async function transition(
  cwd: string,
  id: string,
  to: TaskStatus,
  by = "auto",
): Promise<TaskRecord | null> {
  const task = await readTask(cwd, id);
  if (!task) throw new Error(`任务不存在: ${id}`);
  const from = task.status;
  if (from === to) return task;
  const allowed = TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(`非法迁移: ${from} → ${to}`);
  }
  task.history = task.history ?? [];
  task.history.push({ from, to, at: new Date().toISOString(), by });
  task.status = to;
  task.updatedAt = new Date().toISOString();
  if (TERMINAL.has(from)) task.endedAt = null;
  if (TERMINAL.has(to)) task.endedAt = task.endedAt ?? task.updatedAt;
  await writeTask(cwd, task);
  return task;
}

// ═══════════ 审批策略（迁移自 state/approval.ts） ═══════════
export interface ApprovalRules {
  high_risk: boolean;
  low_risk: boolean;
}
export interface ApprovalPolicy {
  rules: ApprovalRules;
  source: "default" | "file";
}
const DEFAULTS: ApprovalRules = { high_risk: true, low_risk: true };

export function parseApprovalYaml(text: string): Partial<ApprovalRules> {
  const rules: Record<string, unknown> = {};
  let inRules = false;
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("rules:")) {
      const rest = line.slice("rules:".length).trim();
      if (rest && rest !== "{}") throw new Error(`无效的 rules 行: ${line}`);
      inRules = true;
      continue;
    }
    if (!inRules) continue;
    const m = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
    if (m) rules[m[1]] = parseYamlScalar(m[2]);
  }
  return rules as Partial<ApprovalRules>;
}

function parseYamlScalar(v: string): unknown {
  const s = String(v).replace(/\s+#.*$/, "").trim();
  if (s === "true") return true;
  if (s === "false") return false;
  const n = Number(s);
  if (s !== "" && Number.isFinite(n)) return n;
  return s.replace(/^["']|["']$/g, "");
}

export async function loadApprovalPolicy(cwd: string): Promise<ApprovalPolicy> {
  let text: string;
  try {
    text = await readFile(join(cwd, ".htask", "approval.yaml"), "utf8");
  } catch {
    return { rules: { ...DEFAULTS }, source: "default" };
  }
  try {
    const parsed = parseApprovalYaml(text);
    return { rules: { ...DEFAULTS, ...parsed }, source: "file" };
  } catch (err) {
    console.warn(
      `⚠️ 解析 approval.yaml 失败, 使用默认 (全部人工): ${err instanceof Error ? err.message : String(err)}`,
    );
    return { rules: { ...DEFAULTS }, source: "default" };
  }
}

export function approvalDecision({
  risk = [],
  policy,
}: {
  risk?: string[];
  policy: ApprovalPolicy;
}): "human" | "auto" {
  const rule = risk.length > 0 ? policy.rules.high_risk : policy.rules.low_risk;
  return rule ? "human" : "auto";
}

// ═══════════ 事件（迁移自 state/events.ts） ═══════════
export async function emitEvent(cwd: string, event: Record<string, unknown>): Promise<void> {
  const record: { ts: string } & Record<string, unknown> = { ts: new Date().toISOString(), ...event };
  try {
    await mkdir(join(cwd, ".htask"), { recursive: true });
    await appendFile(join(cwd, ".htask", "events.jsonl"), JSON.stringify(record) + "\n");
  } catch (err) {
    console.warn(`⚠️ 写入事件失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const hook = join(cwd, ".htask", "hooks", `on-${record.type}`);
  try {
    await access(hook, constants.X_OK);
  } catch {
    return;
  }
  try {
    const child = spawn(hook, [JSON.stringify(record)], { cwd, stdio: "ignore" });
    child.on("error", (err) => console.warn(`⚠️ hook ${hook} 执行失败: ${err.message}`));
    child.on("exit", (code) => {
      if (code !== 0) console.warn(`⚠️ hook ${hook} 退出码 ${code}`);
    });
  } catch (err) {
    console.warn(`⚠️ hook 执行失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ═══════════ 合并（迁移自 state/task-merge.ts） ═══════════
export const MERGE_EXCLUDE = ["REPORT.md", "REVIEW.md", ".htask"];

export interface MergeResult {
  ok: boolean;
  committed: boolean;
  message: string;
}

function git(args: string[], cwd: string): { status: number; stdout: string; stderr: string } {
  const r = spawnSync("git", args, { cwd, encoding: "utf-8" });
  return { status: r.status ?? -1, stdout: (r.stdout ?? "").toString(), stderr: (r.stderr ?? "").toString() };
}

function unstageExcluded(cwd: string): void {
  for (const f of MERGE_EXCLUDE) {
    const r = git(["reset", "--", f], cwd);
    if (r.status !== 0) console.warn(`git reset ${f} 失败 (已忽略): ${r.stderr.trim()}`);
  }
}

export async function doMerge(
  cwd: string,
  task: TaskRecord,
  { noPush = false, by = "auto" }: { noPush?: boolean; by?: string } = {},
): Promise<MergeResult> {
  const add = git(["add", "-A"], cwd);
  if (add.status !== 0) {
    throw new Error(`git add 失败 (状态不变): ${add.stderr || add.stdout}`);
  }
  unstageExcluded(cwd);

  const commit = git(["commit", "-m", String(task.title), "--no-verify"], cwd);
  let committed = true;
  if (commit.status !== 0) {
    const detail = (commit.stderr || commit.stdout || "").trim();
    if (/nothing to commit|no changes added to commit|nothing added to commit/i.test(detail)) {
      committed = false;
      console.warn("无代码改动 (工作树 clean), 仅归档任务状态");
    } else {
      throw new Error(`git commit 失败 (状态不变): ${detail}`);
    }
  }

  await transition(cwd, task.id, "MERGED", by);
  await emitEvent(cwd, { type: "task.completed", taskId: task.id, status: "MERGED" });

  if (noPush) {
    return { ok: true, committed, message: "跳过 git push (noPush)" };
  }
  const push = git(["push"], cwd);
  if (push.status !== 0) {
    const detail = (push.stderr || push.stdout || "").trim();
    console.warn(`git push 失败 (任务已 MERGED): ${detail}`);
    return { ok: true, committed, message: "git push 失败 (任务已 MERGED, 已告警)" };
  }
  return { ok: true, committed, message: "git commit + push 成功" };
}

// ═══════════ 指标（迁移自 metrics.ts） ═══════════
export interface MetricsRow {
  id: string;
  title: string;
  status: string;
  created: string | null;
  verifying: string | null;
  accepted: string | null;
  merged: string | null;
  ttvMs: number | null;
  implMs: number | null;
  waitHumanMs: number | null;
  missing: string[];
}

export interface MetricsReport {
  tasks: MetricsRow[];
  summary: {
    total: number;
    complete: number;
    missingCount: number;
    avgTtvMs: number | null;
    totalWaitMs: number;
    totalImplMs: number;
    waitRatio: number | null;
    bottlenecks: { id: string; waitHumanMs: number }[];
  };
}

function historyAt(task: Partial<TaskRecord>, status: string): string | null {
  const history = Array.isArray(task?.history) ? task.history : [];
  const entry = history.find((h) => h.to === status);
  return entry?.at ?? null;
}

export function computeMetrics(tasks: Array<Partial<TaskRecord>>): MetricsReport {
  const rows: MetricsRow[] = (Array.isArray(tasks) ? tasks : []).map((task) => {
    const hasHistory = Array.isArray(task?.history) && task.history.length > 0;
    const created = hasHistory ? historyAt(task, "CREATED") : null;
    const verifying = hasHistory ? historyAt(task, "VERIFYING") : null;
    const accepted = hasHistory ? historyAt(task, "ACCEPTED") : null;
    const merged = hasHistory ? historyAt(task, "MERGED") : null;

    const diffMs = (a: string | null, b: string | null): number | null => {
      if (!a || !b) return null;
      const ta = new Date(a).getTime();
      const tb = new Date(b).getTime();
      if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
      return Math.max(0, tb - ta);
    };

    const ttv = diffMs(created, merged);
    const waitHuman = diffMs(verifying, accepted);
    const impl =
      typeof task.implementDurationMs === "number" && Number.isFinite(task.implementDurationMs)
        ? task.implementDurationMs
        : null;

    const missing: string[] = [];
    if (!hasHistory) missing.push("history");
    if (!merged) missing.push("merged");
    if (!accepted) missing.push("accepted");
    if (ttv === null) missing.push("ttv");
    if (waitHuman === null) missing.push("wait_human");
    if (impl === null) missing.push("impl");

    return {
      id: task.id ?? "-",
      title: task.title ?? "-",
      status: task.status ?? "-",
      created,
      verifying,
      accepted,
      merged,
      ttvMs: ttv,
      implMs: impl,
      waitHumanMs: waitHuman,
      missing,
    };
  });

  const complete = rows.filter((r) => r.ttvMs !== null && r.waitHumanMs !== null && r.implMs !== null);
  const avg = (arr: number[]): number | null => (arr.length === 0 ? null : arr.reduce((a, b) => a + b, 0) / arr.length);
  const sum = (arr: number[]): number => arr.reduce((a, b) => a + b, 0);
  const totalWait = sum(complete.map((r) => r.waitHumanMs as number));
  const totalImpl = sum(complete.map((r) => r.implMs as number));
  const waitRatio = totalWait + totalImpl > 0 ? totalWait / (totalWait + totalImpl) : null;
  const bottlenecks = complete
    .slice()
    .sort((a, b) => (b.waitHumanMs as number) - (a.waitHumanMs as number))
    .map((r) => ({ id: r.id, waitHumanMs: r.waitHumanMs as number }));

  return {
    tasks: rows,
    summary: {
      total: rows.length,
      complete: complete.length,
      missingCount: rows.length - complete.length,
      avgTtvMs: avg(complete.map((r) => r.ttvMs as number)),
      totalWaitMs: totalWait,
      totalImplMs: totalImpl,
      waitRatio,
      bottlenecks: bottlenecks.slice(0, 3),
    },
  };
}

// ═══════════ 工具执行函数 ═══════════
const NEXT_STEP: Record<string, string> = {
  CREATED: "未开始",
  PLANNING: "规划中",
  IMPLEMENTING: "实现中",
  REVIEWING: "审查中",
  VERIFYING: "等待人工: taskAccept",
  ACCEPTED: "可继续: taskAdvance",
  MERGED: "已完成",
  FAILED: "失败: 需人工介入",
  CANCELLED: "已取消",
};

const STALE_THRESHOLDS: Record<string, { min: number; msg: string }> = {
  IMPLEMENTING: { min: 30, msg: "agent 可能挂了" },
  REVIEWING: { min: 15, msg: "reviewer 可能挂了" },
  VERIFYING: { min: 60, msg: "等待人工 accept 太久" },
  ACCEPTED: { min: 24 * 60, msg: "等待 merge 太久" },
};

export function nextStep(status?: string): string {
  return NEXT_STEP[status ?? ""] ?? "-";
}

export function staleInfo(task: Partial<TaskRecord> | null | undefined): { reason: string } | null {
  if (!task || !task.status || TERMINAL.has(task.status as TaskStatus)) return null;
  const t = STALE_THRESHOLDS[task.status];
  if (!t) return null;
  const updated = task.updatedAt ? new Date(task.updatedAt).getTime() : Date.now();
  const minutes = (Date.now() - updated) / 60000;
  return minutes > t.min ? { reason: `${task.status} 停留超过 ${t.min}min, ${t.msg}` } : null;
}

export function deriveState(task: Partial<TaskRecord>): string {
  const status = task?.status;
  if (status === "MERGED") return "DONE";
  if (status === "FAILED" || status === "CANCELLED") return "BLOCKED";
  if (status === "VERIFYING") {
    if (staleInfo(task)) return "STALE";
    const verify = Array.isArray(task.verify) ? task.verify : [];
    return verify.every((r) => r.exitCode === 0) ? "WAITING_HUMAN" : "BLOCKED";
  }
  if (status === "ACCEPTED" || status === "CREATED") return staleInfo(task) ? "STALE" : "WAITING_HUMAN";
  if (status === "PLANNING" || status === "IMPLEMENTING" || status === "REVIEWING") {
    return staleInfo(task) ? "STALE" : "RUNNING";
  }
  return "BLOCKED";
}

function fmtDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "-";
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}m${sec}s`;
}

function dwellMs(task: Partial<TaskRecord>): number {
  const upd = task.updatedAt ? new Date(task.updatedAt).getTime() : Date.now();
  return Math.max(0, Date.now() - upd);
}

function pad(s: string, n: number): string {
  s = String(s ?? "");
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

export async function taskStatus(rt: LaravelRuntime): Promise<string> {
  const projectPath = rt.projectPath;
  try {
    await access(join(projectPath, ".htask"), constants.F_OK);
  } catch {
    return "(no .htask directory — no tasks yet; run htask start to create one)";
  }
  const tasks = await readAllTasks(projectPath);
  if (tasks.length === 0) return "(no tasks)";

  const rows = tasks.map((t) => {
    const stale = staleInfo(t);
    return {
      id: String(t.id ?? "-"),
      title: String(t.title ?? "-"),
      status: String(t.status ?? "-"),
      state: deriveState(t),
      next: nextStep(t.status),
      dwell: fmtDuration(dwellMs(t)),
      stale: stale ? `⚠️ 卡住 (${stale.reason})` : "",
    };
  });
  const w = {
    id: Math.max(2, ...rows.map((r) => r.id.length)),
    title: Math.max(4, ...rows.map((r) => r.title.length)),
    status: Math.max(4, ...rows.map((r) => r.status.length)),
    state: Math.max(5, ...rows.map((r) => r.state.length)),
    next: Math.max(4, ...rows.map((r) => r.next.length)),
    dwell: Math.max(4, ...rows.map((r) => r.dwell.length)),
  };
  const lines: string[] = [];
  lines.push(`${pad("ID", w.id)}  ${pad("标题", w.title)}  ${pad("状态", w.status)}  ${pad("state", w.state)}  ${pad("下一步", w.next)}  ${pad("停留", w.dwell)}  卡住`);
  for (const r of rows) {
    lines.push(`${pad(r.id, w.id)}  ${pad(r.title, w.title)}  ${pad(r.status, w.status)}  ${pad(r.state, w.state)}  ${pad(r.next, w.next)}  ${pad(r.dwell, w.dwell)}  ${r.stale}`);
  }
  const byStatus: Record<string, number> = {};
  for (const t of tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
  const summary = Object.entries(byStatus).map(([k, v]) => `${k}: ${v}`).join(" · ");
  lines.push("");
  lines.push(`状态摘要: 共 ${tasks.length} 个任务 · ${summary}`);
  return lines.join("\n");
}

export async function taskMetrics(rt: LaravelRuntime): Promise<string> {
  const projectPath = rt.projectPath;
  try {
    await access(join(projectPath, ".htask"), constants.F_OK);
  } catch {
    return "(no .htask directory — no metrics to compute)";
  }
  const tasks = await readAllTasks(projectPath);
  const { tasks: rows, summary } = computeMetrics(tasks);
  if (rows.length === 0) return "(no tasks)";

  const fmt = (ms: number | null): string => fmtDuration(ms);
  const mark = (r: MetricsRow): string => (r.missing.length === 0 ? "" : ` ⚠️缺${r.missing.join("/")}`);
  const w = {
    id: Math.max(2, ...rows.map((r) => String(r.id).length)),
    ttv: Math.max(3, ...rows.map((r) => fmt(r.ttvMs).length)),
    impl: Math.max(6, ...rows.map((r) => fmt(r.implMs).length)),
    wait: Math.max(10, ...rows.map((r) => fmt(r.waitHumanMs).length)),
    status: Math.max(4, ...rows.map((r) => String(r.status).length)),
  };
  const lines: string[] = [];
  lines.push(`${pad("ID", w.id)}  ${pad("TTV", w.ttv)}  ${pad("实现", w.impl)}  ${pad("等人 accept", w.wait)}  ${pad("状态", w.status)}  备注`);
  for (const r of rows) {
    lines.push(`${pad(r.id, w.id)}  ${pad(fmt(r.ttvMs), w.ttv)}  ${pad(fmt(r.implMs), w.impl)}  ${pad(fmt(r.waitHumanMs), w.wait)}  ${pad(r.status, w.status)}  ${mark(r)}`);
  }
  lines.push("");
  lines.push(
    `汇总: ${summary.complete}/${summary.total} 任务完整 · 平均 TTV ${fmt(summary.avgTtvMs)} · 总等待 ${fmt(summary.totalWaitMs)} vs 总实现 ${fmt(summary.totalImplMs)} · 等待占比 ${summary.waitRatio !== null ? `${(summary.waitRatio * 100).toFixed(1)}%` : "-"}`,
  );
  if (summary.bottlenecks.length > 0) {
    lines.push(`瓶颈: ${summary.bottlenecks.map((b) => `${b.id} (${fmt(b.waitHumanMs)})`).join(" > ")}`);
  }
  if (summary.missingCount > 0) {
    lines.push(`⚠️ ${summary.missingCount} 个任务缺 TTV/等待/实现数据, 未计入汇总`);
  }
  return lines.join("\n");
}

export async function policyGet(rt: LaravelRuntime): Promise<string> {
  const projectPath = rt.projectPath;
  const policy = await loadApprovalPolicy(projectPath);
  const human = (r: boolean): string => (r ? "需人工 accept" : "advance 自动过闸");
  return [
    `审批策略 (来源: ${policy.source})`,
    `  high_risk: ${policy.rules.high_risk} → 高风险 (有 risk): ${human(policy.rules.high_risk)}`,
    `  low_risk: ${policy.rules.low_risk} → 低风险 (无 risk): ${human(policy.rules.low_risk)}`,
    `配置路径: ${join(projectPath, ".htask", "approval.yaml")}`,
    `说明: taskAdvance 时判定; accept 人工显式确认始终有效。`,
  ].join("\n");
}

async function resolveTask(cwd: string, taskId?: string): Promise<TaskRecord | null> {
  if (taskId) return readTask(cwd, taskId);
  return currentTask(cwd);
}

export async function taskAccept(params: { taskId?: string }, rt: LaravelRuntime): Promise<string> {
  const projectPath = rt.projectPath;
  const task = await resolveTask(projectPath, params.taskId);
  if (!task) throw new Error("没有当前任务或任务不存在");
  if (task.status !== "VERIFYING") {
    throw new Error(`拒绝: 任务状态是 ${task.status}, 只有 VERIFYING 可 accept`);
  }
  const verify = Array.isArray(task.verify) ? task.verify : [];
  if (!verify.every((r) => r.exitCode === 0)) {
    throw new Error("拒绝: 验证未全过, 任务应处于 FAILED, 需人工介入");
  }
  await transition(projectPath, task.id, "ACCEPTED", "human");
  await emitEvent(projectPath, { type: "task.waiting_human", taskId: task.id, reason: "merge" });
  return `✅ ${task.id} → ACCEPTED (by=human), 下一步: taskAdvance 或 htask merge`;
}

function skipReason(task: TaskRecord): string {
  switch (task.status) {
    case "CREATED": return "未开始";
    case "PLANNING": return "规划中";
    case "IMPLEMENTING": return "等待实现完成";
    case "REVIEWING": return "等待审查完成";
    case "FAILED": return "任务失败, 需修复后重试";
    case "CANCELLED": return "任务已取消";
    default: return "状态不可自动推进";
  }
}

export async function taskAdvance(
  params: { taskId?: string; noPush?: boolean },
  rt: LaravelRuntime,
): Promise<string> {
  const projectPath = rt.projectPath;
  const noPush = params.noPush === true;
  const task = await resolveTask(projectPath, params.taskId);
  if (!task) throw new Error("没有当前任务或任务不存在");

  if (task.status === "MERGED") {
    return `⏸ ${task.id} 已是终态 (MERGED), 无操作 (幂等)`;
  }

  if (task.status === "VERIFYING") {
    const verify = Array.isArray(task.verify) ? task.verify : [];
    if (!verify.every((r) => r.exitCode === 0)) {
      throw new Error(`${task.id} 验证未全过 (BLOCKED), 需修复后重试`);
    }
    if (task.plan) {
      const policy = await loadApprovalPolicy(projectPath);
      const approval = approvalDecision({ risk: task.plan.risk ?? [], policy });
      if (approval === "human") {
        const risky = (task.plan.risk ?? []).length > 0;
        const why = risky ? "高风险任务" : "低风险但策略需人工";
        return `⏸ ${task.id} 停在 VERIFYING (WAITING_HUMAN): ${why}, 请先 taskAccept`;
      }
    }
    await transition(projectPath, task.id, "ACCEPTED", "auto");
  }

  const cur = await readTask(projectPath, task.id);
  if (cur && cur.status === "ACCEPTED") {
    const res = await doMerge(projectPath, cur, { noPush, by: "auto" });
    const pushNote = res.committed ? "" : " (无代码改动, 仅归档)";
    return `✅ ${cur.id} → MERGED, 全链路自动完成${pushNote}${res.message ? ` · ${res.message}` : ""}`;
  }

  if (cur) {
    return `⏸ ${cur.id} 停在 ${cur.status}: ${skipReason(cur)}`;
  }
  throw new Error(`任务不存在: ${task.id}`);
}