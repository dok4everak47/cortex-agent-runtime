/**
 * cortex-laravel 通用域工具（迁移自 src/domains/generic/ + src/core/）：
 * gitStatus / fileSearch / projectTree / listRoles / toolStats
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync, type Stats } from "node:fs";
import { join } from "node:path";

// ── glob（迁移自 src/core/glob.ts） ──────────────────────────────
function hasGlobMeta(pattern: string): boolean {
  return pattern.includes("*");
}

function matchGlobSegment(name: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(name);
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function statSafe(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

export function collectPattern(root: string, pattern: string): string[] {
  if (!hasGlobMeta(pattern)) {
    const full = join(root, pattern);
    return existsSync(full) ? [full] : [];
  }

  const segments = pattern.split("/");
  const results: string[] = [];

  const walk = (remaining: string[], current: string): void => {
    if (remaining.length === 0) return;
    const [seg, ...rest] = remaining;

    if (seg === "**") {
      walk(rest, current);
      for (const entry of readdirSafe(current)) {
        const full = join(current, entry);
        if (statSafe(full)?.isDirectory()) {
          walk(remaining, full);
        }
      }
      return;
    }

    if (seg.includes("*")) {
      for (const entry of readdirSafe(current)) {
        if (!matchGlobSegment(entry, seg)) continue;
        const full = join(current, entry);
        const stat = statSafe(full);
        if (rest.length === 0) {
          if (stat?.isFile()) results.push(full);
        } else if (stat?.isDirectory()) {
          walk(rest, full);
        }
      }
      return;
    }

    const full = join(current, seg);
    const stat = statSafe(full);
    if (rest.length === 0) {
      if (stat?.isFile()) results.push(full);
    } else if (stat?.isDirectory()) {
      walk(rest, full);
    }
  };

  walk(segments, root);
  return results;
}

// ── gitStatus（迁移自 domains/generic/tools/git-status.ts） ──────
export function executeGitStatus(projectPath: string): string {
  try {
    const output = execFileSync("git", ["status", "--short", "--branch"], {
      cwd: projectPath,
      encoding: "utf-8",
      windowsHide: true,
    }).trim();
    return output || "(clean working tree)";
  } catch (err) {
    const e = err as { stderr?: string | Buffer; message?: string };
    throw new Error(e.stderr?.toString().trim() || e.message || "git status failed");
  }
}

// ── fileSearch（迁移自 domains/generic/tools/file-search.ts） ────
const EXCLUDED_DIRS_GENERIC = new Set([".git", "node_modules", "vendor"]);

function isExcluded(abs: string, projectPath: string): boolean {
  const rel = abs.slice(projectPath.length + 1);
  return rel.split("/").some((seg) => EXCLUDED_DIRS_GENERIC.has(seg));
}

export function executeFileSearch(args: { pattern?: string }, projectPath: string): string {
  const pattern = String(args.pattern ?? "").trim();
  if (!pattern) {
    throw new Error("'pattern' argument is required");
  }
  const files = collectPattern(projectPath, pattern).filter((f) => !isExcluded(f, projectPath));
  const rel = files.map((f) => f.slice(projectPath.length + 1));
  return rel.join("\n") || "(no matches)";
}

// ── projectTree（迁移自 domains/generic/tools/project-tree.ts） ──
const MAX_DEPTH = 2;

function isExcludedName(name: string): boolean {
  return EXCLUDED_DIRS_GENERIC.has(name);
}

function walk(dir: string, depth: number, lines: string[], prefix: string): void {
  if (depth > MAX_DEPTH) return;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  entries.sort();
  for (const entry of entries) {
    if (isExcludedName(entry)) continue;
    const full = join(dir, entry);
    let isDir = false;
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      continue;
    }
    lines.push(prefix + entry + (isDir ? "/" : ""));
    if (isDir) walk(full, depth + 1, lines, prefix + "  ");
  }
}

export function executeProjectTree(projectPath: string): string {
  const lines: string[] = [];
  walk(projectPath, 1, lines, "");
  return lines.join("\n") || "(empty project)";
}

// ── listRoles（迁移自 core/tools/list-roles.ts + 两个 manifest 的 roles） ──
export interface RoleManifest {
  id: string;
  name: string;
  description: string;
  tools: string[];
}

export const PROJECT_ROLES: RoleManifest[] = [
  {
    id: "explorer",
    name: "探索者",
    description: "项目探索：查看 git 状态、搜索文件、浏览目录结构",
    tools: ["gitStatus", "fileSearch", "projectTree"],
  },
  {
    id: "engineer",
    name: "工程师",
    description: "核心编码：artisan、schema、model、路由、测试、生成器、调试、项目上下文等",
    tools: [
      "artisan", "schema", "model", "routeList", "runTest",
      "makeModel", "makeController", "makeMigration",
      "migrationAnalyzer", "composerAnalyzer",
      "crudGenerator", "createFeature", "apiGenerator",
      "debugWorkflow", "projectContext", "intentPlanner",
      "workflowStatus", "envInfoSafe", "configGet",
      "log", "frontendScanner", "cache", "migrateStatus", "envInfo",
      "gitStatus", "fileSearch", "projectTree",
    ],
  },
  {
    id: "maintainer",
    name: "维护者",
    description: "运维维护：迁移、缓存、日志、环境信息、配置、测试、工作流状态",
    tools: [
      "artisan", "migrateStatus", "cache", "log", "envInfo",
      "envInfoSafe", "configGet", "runTest", "workflowStatus", "composerAnalyzer",
    ],
  },
];

export function executeListRoles(): string {
  return JSON.stringify(PROJECT_ROLES, null, 2);
}

// ── toolStats（迁移自 core/tools/tool-stats.ts，改为扩展级调用统计） ──
export interface ToolStatEntry {
  name: string;
  calls: number;
  totalMs: number;
  lastCalledAt: number;
}

export class ToolStats {
  private map = new Map<string, ToolStatEntry>();

  record(name: string, ms: number): void {
    const entry = this.map.get(name) ?? { name, calls: 0, totalMs: 0, lastCalledAt: Date.now() };
    entry.calls += 1;
    entry.totalMs += ms;
    entry.lastCalledAt = Date.now();
    this.map.set(name, entry);
  }

  report(): { tools: ToolStatEntry[]; totalCalls: number } {
    const tools = [...this.map.values()]
      .map((t) => ({ ...t, avgDurationMs: t.calls > 0 ? t.totalMs / t.calls : 0 }))
      .sort((a, b) => b.calls - a.calls);
    return { tools, totalCalls: tools.reduce((n, t) => n + t.calls, 0) };
  }

  reset(): void {
    this.map.clear();
  }
}