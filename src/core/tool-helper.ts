import { execFileSync } from "child_process"
import { getLogger } from "./mcp.js"
import { tokenizeCommand } from "./mcp.js"

export function success(text: string): { content: { type: "text"; text: string }[]; isError: false } {
  return { content: [{ type: "text", text }], isError: false }
}

export function failure(toolName: string, err: unknown): { content: { type: "text"; text: string }[]; isError: true } {
  const msg = err instanceof Error ? err.message : String(err)
  getLogger().error(`${toolName} failed`, { error: msg })
  return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true }
}

/**
 * Safe command execution — NEVER invokes a shell.
 *
 * Accepts either an argv array (preferred) or a string tokenized with the
 * shell-like tokenizer in core/mcp.ts. Shell metacharacters have no special
 * meaning; they're passed as literal argv entries.
 */
export function execSafe(cmd: string | string[], cwd?: string): string {
  const argv = Array.isArray(cmd) ? cmd : tokenizeCommand(cmd)
  if (argv.length === 0) return ""
  const [file, ...args] = argv
  getLogger().debug("execSafe", { file, args, cwd })
  try {
    return execFileSync(file, args, {
      cwd,
      encoding: "utf-8",
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    }).trim()
  } catch (err) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; status?: number }
    const msg = [e.stdout?.toString().trim(), e.stderr?.toString().trim()].filter(Boolean).join("\n")
    getLogger().warn("execSafe failed", { file, exitCode: e.status })
    return msg || `Command failed with exit code ${e.status ?? 1}`
  }
}
