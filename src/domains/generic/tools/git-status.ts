import { runCommand } from "../../../core/mcp.js"
import { getConfig } from "../../../core/mcp.js"
import { success, failure } from "../../../core/tool-helper.js"

export function executeGitStatus() {
  try {
    const { projectPath } = getConfig()
    const output = runCommand(
      ["git", "status", "--short", "--branch"],
      { cwd: projectPath },
    )
    return success(output || "(clean working tree)")
  } catch (err) {
    return failure("gitStatus", err)
  }
}
