/**
 * cortex-laravel runtime — pi 版 Laravel 域运行层。
 * 从 cortex-agent-runtime src/domains/laravel/mcp.ts + src/core/mcp.ts 移植。
 * 差异点：
 *  - projectPath 不再由全局 env 决定一次，而是按 session 的 ctx.cwd 解析（env 优先）。
 *  - execSync 挂了 AbortSignal + 120s 超时，避免把 pi 的 agent 挂死。
 */
import { execSync } from "node:child_process";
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
 * 解析可用的 nix 可执行文件（增强）：
 *  - 依次尝试 PATH 中的 `nix`、macOS 标准多用户安装、单用户安装。
 *  - 原版假设 `nix` 在 PATH；在本机 nix 位于 /nix/var/nix/profiles/default/bin 但不在 PATH，
 *    不做路径探测会导致 flake 项目的 php 解析直接回落为 "php"（php: command not found）。
 */
export function resolveNixBin(): string | undefined {
  const candidates: string[] = [
    "nix",
    "/nix/var/nix/profiles/default/bin/nix",
    join(process.env.HOME ?? "", ".nix-profile", "bin", "nix"),
  ];
  for (const candidate of candidates) {
    try {
      execSync(`"${candidate}" --version`, { stdio: "ignore", windowsHide: true });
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
    execSync("php -v", { stdio: "ignore", windowsHide: true });
    return "php";
  } catch {
    // php 不在 PATH，继续尝试 nix flake
  }
  if (hasNixFlake(projectPath)) {
    const nix = resolveNixBin();
    if (nix) {
      try {
        const out = execSync(
          `"${nix}" develop "${projectPath}" --command bash -c 'echo NIX_PHP_PATH_____START; which php; echo NIX_PHP_PATH_____END'`,
          { cwd: projectPath, encoding: "utf-8", timeout: EXEC_TIMEOUT_MS },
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

export function runCommand(command: string, cwd: string, signal?: AbortSignal): string {
  try {
    return execSync(command, {
      cwd,
      encoding: "utf-8",
      timeout: EXEC_TIMEOUT_MS,
      signal: signal ?? null,
    })
      .trim();
  } catch (err) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; status?: number };
    if (err instanceof Error && err.name === "AbortError") {
      return "(command aborted by user)";
    }
    const msg = [e.stdout?.toString().trim(), e.stderr?.toString().trim()]
      .filter(Boolean)
      .join("\n");
    return msg || `Command failed with exit code ${e.status ?? 1}`;
  }
}

export function runArtisan(subcommand: string, rt: LaravelRuntime, signal?: AbortSignal): string {
  return runCommand(`${rt.phpPath} artisan ${subcommand}`, rt.projectPath, signal);
}

export function runTinker(script: string, rt: LaravelRuntime, signal?: AbortSignal): string {
  const escaped = script.replace(/'/g, "'\\''");
  return runCommand(`${rt.phpPath} artisan tinker --execute='${escaped}'`, rt.projectPath, signal);
}