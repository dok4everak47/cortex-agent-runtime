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
      timeout: options.timeout,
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
