import { execFileSync } from "child_process"
import { Logger, getLogger as _getLogger, LogLevel } from "./logger.js"

export { _getLogger as getLogger, Logger, LogLevel }

const logger = _getLogger()

export function resolveProjectPath(): string {
  return process.env.CORTEX_PROJECT_PATH ?? process.env.LARAVEL_PROJECT_PATH ?? process.cwd()
}

export function getConfig() {
  return { projectPath: resolveProjectPath() }
}

/**
 * POSIX-like shell tokenizer.
 *
 * Splits a command line into argv without invoking a shell. Supports:
 *  - single quotes (literal, no escaping inside)
 *  - double quotes (with `\"`, `\\`, `\$`, `` \` ``, `\n` backslash escapes)
 *  - backslash escapes outside quotes
 *  - whitespace separators
 *
 * It intentionally does NOT support:
 *  - command substitution `$(...)` / backticks
 *  - pipes, redirects, `;`, `&&`, `||`, globs, env var expansion
 *
 * If a user-supplied string contains such a shell metacharacter it is kept
 * inside a token (passed verbatim as an argv element), so it cannot be
 * interpreted by a shell — execFileSync never spawns one.
 */
export function tokenizeCommand(command: string): string[] {
  const tokens: string[] = []
  let current = ""
  let hasToken = false
  let i = 0
  const n = command.length

  const pushToken = () => {
    if (hasToken) {
      tokens.push(current)
      current = ""
      hasToken = false
    }
  }

  while (i < n) {
    const ch = command[i]

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      pushToken()
      i++
      continue
    }

    hasToken = true

    if (ch === "'") {
      // Single quotes: everything literal until next '.
      i++
      while (i < n && command[i] !== "'") {
        current += command[i]
        i++
      }
      // Trailing unmatched quote: treat rest literally (no shell to error on it).
      if (i < n) i++ // skip closing '
      continue
    }

    if (ch === '"') {
      i++
      while (i < n && command[i] !== '"') {
        if (command[i] === "\\" && i + 1 < n) {
          const next = command[i + 1]
          if (next === '"' || next === "\\" || next === "$" || next === "`" || next === "\n") {
            current += next
            i += 2
            continue
          }
          current += "\\"
          i++
          continue
        }
        current += command[i]
        i++
      }
      if (i < n) i++ // skip closing "
      continue
    }

    if (ch === "\\" && i + 1 < n) {
      // Outside quotes: backslash escapes any single character.
      current += command[i + 1]
      i += 2
      continue
    }

    current += ch
    i++
  }

  pushToken()
  return tokens
}

export type RunOptions = {
  cwd?: string
  timeout?: number
  env?: NodeJS.ProcessEnv
}

/**
 * Run a command WITHOUT a shell.
 *
 * Accepts either a pre-split argv array (preferred — zero injection risk) or
 * a string that is tokenized with the POSIX-like tokenizer above.
 *
 * The command is executed with execFileSync, which spawns the binary directly
 * and passes every argument as a separate argv entry. Shell metacharacters
 * (`;`, `|`, `&&`, `$()`, backticks, redirections) have no special meaning and
 * end up as literal parts of argv, so hostile input cannot escape into a shell.
 */
/** 一次命令执行的结果。`ok` 是唯一可用于判断成功与否的字段。 */
export type CommandResult = {
  ok: boolean
  output: string
  /** 进程退出码；被信号杀死时为 null。 */
  exitCode: number | null
}

/**
 * 与 {@link runCommand} 相同，但**保留退出码**。
 *
 * `runCommand` 为了给「查看类」调用返回可读文本，会把失败也当成普通输出返回，
 * 于是调用方无法分辨成功与失败——这正是 `test` 步骤永远返回 `done`、
 * 工作流永远报 success 的原因。任何**要据此做判断**的地方都必须用这个版本。
 */
/** 没有显式超时的命令用这个上限：一条挂住的 artisan 就能锁死整个 MCP 服务。 */
export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000

export function runCommandResult(command: string | string[], options: RunOptions = {}): CommandResult {
  const { projectPath } = getConfig()
  const cwd = options.cwd ?? projectPath
  const argv = Array.isArray(command) ? command : tokenizeCommand(command)

  if (argv.length === 0) {
    throw new Error("runCommand: empty command")
  }

  const [file, ...args] = argv
  logger.debug("executing command", { file, args, cwd })

  try {
    const output = execFileSync(file, args, {
      cwd,
      encoding: "utf-8",
      timeout: options.timeout ?? DEFAULT_COMMAND_TIMEOUT_MS,
      env: options.env,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    }).trim()
    logger.debug("command completed", { file })
    return { ok: true, output, exitCode: 0 }
  } catch (err) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; status?: number; signal?: string }
    logger.warn("command failed", { file, exitCode: e.status, signal: e.signal })
    const output =
      [e.stdout?.toString().trim(), e.stderr?.toString().trim()].filter(Boolean).join("\n") ||
      `Command failed with exit code ${e.status ?? (e.signal ? "signal " + e.signal : 1)}`
    return { ok: false, output, exitCode: typeof e.status === "number" ? e.status : null }
  }
}

export function runCommand(command: string | string[], options: RunOptions = {}): string {
  const { projectPath } = getConfig()
  const cwd = options.cwd ?? projectPath
  const argv = Array.isArray(command) ? command : tokenizeCommand(command)

  if (argv.length === 0) {
    throw new Error("runCommand: empty command")
  }

  const [file, ...args] = argv
  logger.debug("executing command", { file, args, cwd })

  try {
    const output = execFileSync(file, args, {
      cwd,
      encoding: "utf-8",
      timeout: options.timeout ?? DEFAULT_COMMAND_TIMEOUT_MS,
      env: options.env,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    }).trim()
    logger.debug("command completed", { file })
    return output
  } catch (err) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; status?: number; signal?: string }
    logger.warn("command failed", { file, exitCode: e.status, signal: e.signal })
    return [e.stdout?.toString().trim(), e.stderr?.toString().trim()].filter(Boolean).join("\n") ||
      `Command failed with exit code ${e.status ?? (e.signal ? "signal " + e.signal : 1)}`
  }
}
