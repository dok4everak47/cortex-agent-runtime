import { execFileSync } from "child_process"
import { existsSync } from "fs"
import { join } from "path"
import {
  getLogger,
  Logger,
  LogLevel,
  runCommand,
  runCommandResult,
  resolveProjectPath,
  tokenizeCommand,
  type CommandResult,
} from "../../core/mcp.js"

export { getLogger, Logger, LogLevel, runCommand, runCommandResult, type CommandResult }

const logger = getLogger()

function hasNixFlake(projectPath: string): boolean {
  return existsSync(join(projectPath, "flake.nix"))
}

function resolvePhpPath(projectPath: string): string {
  const configured = process.env.PHP_PATH
  if (configured) {
    logger.debug("php path from env", { PHP_PATH: configured })
    return configured
  }
  try {
    execFileSync("php", ["-v"], { stdio: "ignore", windowsHide: true })
    logger.debug("php found in PATH")
    return "php"
  } catch {
    logger.debug("php not in PATH")
  }
  if (hasNixFlake(projectPath)) {
    try {
      // Use argv form (no shell): nix develop <path> --command which php
      const out = execFileSync(
        "nix",
        ["develop", projectPath, "--command", "bash", "-c", "echo NIX_PHP_PATH_____START; which php; echo NIX_PHP_PATH_____END"],
        { cwd: projectPath, encoding: "utf-8", timeout: 120_000, windowsHide: true },
      )
      const m = out.match(/NIX_PHP_PATH_____START\n(.+?)\nNIX_PHP_PATH_____END/)
      if (m) {
        logger.debug("php path from nix flake", { phpPath: m[1].trim() })
        return m[1].trim()
      }
    } catch {
      logger.debug("nix flake php lookup failed, falling back to default")
    }
  }
  return "php"
}

let cachedPhpPath: string | undefined

export function getConfig() {
  const projectPath = resolveProjectPath()
  if (!cachedPhpPath) {
    cachedPhpPath = resolvePhpPath(projectPath)
  }
  return { projectPath, phpPath: cachedPhpPath }
}

/**
 * Reset the cached PHP path. Useful in tests or when switching projects within
 * the same process (e.g. pi extension session_shutdown).
 */
export function resetPhpPathCache(): void {
  cachedPhpPath = undefined
}

/**
 * Run an artisan subcommand.
 *
 * Accepts either an argv array (preferred) or a string. Strings are tokenized
 * without invoking a shell (see core/mcp.ts tokenizeCommand). The first token
 * must be the artisan command name (e.g. "migrate", "make:model"); the rest
 * are passed as separate argv entries, so hostile input like
 * "migrate; rm -rf /" is passed to artisan as a single argument and rejected
 * by artisan, not executed by a shell.
 */
export function runArtisan(subcommand: string | string[]): string {
  const { phpPath, projectPath } = getConfig()
  // Tokenize the subcommand string without a shell, so that e.g.
  // `make:model Foo --resource` becomes ["make:model", "Foo", "--resource"].
  const extra = Array.isArray(subcommand) ? subcommand : tokenizeCommand(subcommand)
  logger.debug("running artisan", { subcommand: extra })
  return runCommand([phpPath, "artisan", ...extra], { cwd: projectPath })
}

/**
 * Run a tinker script. The PHP code is passed as a single argv element via
 * `--execute=<script>`, never interpolated into a shell string. This makes
 * quoting issues and shell injection impossible; any quotes or `$` in the
 * script go straight to PHP.
 */
/** 与 runArtisan 相同，但保留退出码；需要判断成败时用它。 */
export function runArtisanResult(command: string): CommandResult {
  const { phpPath, projectPath } = getConfig()
  return runCommandResult([phpPath, "artisan", ...tokenizeCommand(command)], { cwd: projectPath })
}

export function runTinker(script: string): string {
  const { phpPath, projectPath } = getConfig()
  logger.debug("running tinker", { scriptLength: script.length })
  return runCommand([phpPath, "artisan", "tinker", `--execute=${script}`], { cwd: projectPath })
}
