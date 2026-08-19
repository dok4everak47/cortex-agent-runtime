import { runCommand, getConfig } from "../../../core/mcp.js"
import { success, failure } from "../../../core/tool-helper.js"

export function executeLog(args: Record<string, unknown>) {
  try {
    const rawCount = typeof args.lines === "number" ? args.lines : Number(args.lines ?? 100)
    const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.min(Math.floor(rawCount), 10000) : 100
    const { projectPath } = getConfig()
    // argv form: no shell, count is an integer, path is a fixed argument.
    const output = runCommand(
      ["tail", "-n", String(count), "storage/logs/laravel.log"],
      { cwd: projectPath },
    )
    return success(output || "(log file is empty)")
  } catch (err) {
    return failure("log", err)
  }
}
