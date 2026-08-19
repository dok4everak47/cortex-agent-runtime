/**
 * cortex-laravel runtime — pi 版 Laravel 域运行层。
 * 从 cortex-agent-runtime src/domains/laravel/mcp.ts + src/core/mcp.ts 移植。
 * 差异点：
 *  - projectPath 不再由全局 env 决定一次，而是按 session 的 ctx.cwd 解析（env 优先）。
 *  - execFileSync 挂了 AbortSignal + 120s 超时，避免把 pi 的 agent 挂死。
 *  - 命令以 argv 数组执行（不经过 shell），从根上消除命令注入。
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface LaravelRuntime {
  projectPath: string;
  phpPath: string;
}

export const EXEC_TIMEOUT_MS = 120_000;

export function resolveProjectPath(cwd: string): string {
  return process.env.CORTEX_PROJECT_PATH ?? process.env.LARAVEL_PROJECT_PATH ?? cwd;
}

export function isLaravelProject(projectPath: string): boolean {
  return existsSync(join(projectPath, "composer.json")) && existsSync(join(projectPath, "artisan"));
}

function hasNixFlake(projectPath: string): boolean {
  return existsSync(join(projectPath, "flake.nix"));
}

/**
 * POSIX-like shell tokenizer (no shell features — quotes + backslash only).
 * Mirrors src/core/mcp.ts tokenizeCommand. Shell metacharacters (`;`, `|`,
 * `&&`, `$()`, backticks, redirects) have no special meaning and end up as
 * literal parts of argv, so hostile input cannot escape into a shell.
 */
export function tokenizeCommand(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let hasToken = false;
  let i = 0;
  const n = command.length;

  const pushToken = () => {
    if (hasToken) {
      tokens.push(current);
      current = "";
      hasToken = false;
    }
  };

  while (i < n) {
    const ch = command[i];

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      pushToken();
      i++;
      continue;
    }

    hasToken = true;

    if (ch === "'") {
      i++;
      while (i < n && command[i] !== "'") {
        current += command[i];
        i++;
      }
      if (i < n) i++;
      continue;
    }

    if (ch === '"') {
      i++;
      while (i < n && command[i] !== '"') {
        if (command[i] === "\\" && i + 1 < n) {
          const next = command[i + 1];
          if (next === '"' || next === "\\" || next === "$" || next === "`" || next === "\n") {
            current += next;
            i += 2;
            continue;
          }
          current += "\\";
          i++;
          continue;
        }
        current += command[i];
        i++;
      }
      if (i < n) i++;
      continue;
    }

    if (ch === "\\" && i + 1 < n) {
      current += command[i + 1];
      i += 2;
      continue;
    }

    current += ch;
    i++;
  }

  pushToken();
  return tokens;
}

/**
 * 解析可用的 nix 可执行文件（增强）：
 *  - 依次尝试 PATH 中的 `nix`、macOS 标准多用户安装、单用户安装。
 *  - 不经过 shell，直接 execFileSync(candidate, ["--version"])。
 */
export function resolveNixBin(): string | undefined {
  const candidates: string[] = [
    "nix",
    "/nix/var/nix/profiles/default/bin/nix",
    join(process.env.HOME ?? "", ".nix-profile", "bin", "nix"),
  ];
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore", windowsHide: true });
      return candidate;
    } catch {
      // 不可用（ENOENT 或执行失败）→ 尝试下一个候选
    }
  }
  return undefined;
}

export function resolvePhpPath(projectPath: string): string {
  const configured = process.env.PHP_PATH;
  if (configured) {
    return configured;
  }
  try {
    execFileSync("php", ["-v"], { stdio: "ignore", windowsHide: true });
    return "php";
  } catch {
    // php 不在 PATH，继续尝试 nix flake
  }
  if (hasNixFlake(projectPath)) {
    const nix = resolveNixBin();
    if (nix) {
      try {
        // argv form (no shell): nix develop <path> --command bash -c "<script>"
        const out = execFileSync(
          nix,
          [
            "develop",
            projectPath,
            "--command",
            "bash",
            "-c",
            "echo NIX_PHP_PATH_____START; which php; echo NIX_PHP_PATH_____END",
          ],
          { cwd: projectPath, encoding: "utf-8", timeout: EXEC_TIMEOUT_MS, windowsHide: true },
        );
        const m = out.match(/NIX_PHP_PATH_____START\n(.+?)\nNIX_PHP_PATH_____END/);
        if (m) {
          return m[1].trim();
        }
      } catch {
        // 回退默认
      }
    }
  }
  return "php";
}

type ExecResult = { ok: true; output: string } | { ok: false; output: string };

/**
 * Internal: run a binary without a shell, with argv array, timeout, and
 * optional AbortSignal. Never invokes /bin/sh.
 */
function execFile(
  file: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
): ExecResult {
  try {
    return {
      ok: true,
      output: execFileSync(file, args, {
        cwd,
        encoding: "utf-8",
        timeout: EXEC_TIMEOUT_MS,
        signal: signal ?? undefined,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      }).trim(),
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, output: "(command aborted by user)" };
    }
    const e = err as {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      status?: number;
      signal?: string;
    };
    const msg = [e.stdout?.toString().trim(), e.stderr?.toString().trim()]
      .filter(Boolean)
      .join("\n");
    return {
      ok: false,
      output: msg || `Command failed with exit code ${e.status ?? (e.signal ? "signal " + e.signal : 1)}`,
    };
  }
}

/**
 * Run a command WITHOUT a shell.
 *
 * Accepts either an argv array (preferred) or a string tokenized with
 * tokenizeCommand. Returns stdout on success or combined stdout/stderr on
 * failure (matches legacy execSync behaviour used by callers).
 */
export function runCommand(
  command: string | string[],
  cwd: string,
  signal?: AbortSignal,
): string {
  const argv = Array.isArray(command) ? command : tokenizeCommand(command);
  if (argv.length === 0) return "";
  const [file, ...args] = argv;
  const result = execFile(file, args, cwd, signal);
  return result.output;
}

export function runArtisan(
  subcommand: string | string[],
  rt: LaravelRuntime,
  signal?: AbortSignal,
): string {
  const extra = Array.isArray(subcommand) ? subcommand : tokenizeCommand(subcommand);
  return runCommand([rt.phpPath, "artisan", ...extra], rt.projectPath, signal);
}

/**
 * Run tinker. The PHP code is passed as a single argv element via
 * `--execute=<script>` — never interpolated into a shell string, so quoting
 * and injection are non-issues.
 */
export function runTinker(script: string, rt: LaravelRuntime, signal?: AbortSignal): string {
  return runCommand(
    [rt.phpPath, "artisan", "tinker", `--execute=${script}`],
    rt.projectPath,
    signal,
  );
}
