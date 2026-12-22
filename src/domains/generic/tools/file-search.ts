import { collectPattern } from "../../../core/glob.js"
import { getConfig } from "../../../core/mcp.js"
import { success, failure } from "../../../core/tool-helper.js"
import { hasPathTraversal, relativeInsideRoot } from "../../../core/paths.js"

const EXCLUDED_DIRS = new Set([".git", "node_modules", "vendor"])

function isExcluded(abs: string, projectPath: string): boolean {
  const rel = abs.slice(projectPath.length + 1)
  return rel.split("/").some((seg) => EXCLUDED_DIRS.has(seg))
}

export function collectFiles(root: string, pattern: string): string[] {
  return collectPattern(root, pattern).filter((f) => !isExcluded(f, root))
}

export function executeFileSearch(args: Record<string, unknown>) {
  try {
    const pattern = String(args.pattern ?? "").trim()
    if (!pattern) {
      return failure("fileSearch", new Error("'pattern' argument is required"))
    }
    const { projectPath } = getConfig()
    // 模式本身就是路径的一部分：`../outside/*.txt` 会遍历到项目外。
    if (hasPathTraversal(pattern)) {
      return failure(
        "fileSearch",
        new Error(`pattern must stay inside the project: ${JSON.stringify(pattern)}`),
      )
    }
    const files = collectFiles(projectPath, pattern)
      // 双保险：即使有别的途径收集到越界路径，也只输出根内的。
      .map((f) => relativeInsideRoot(projectPath, f))
      .filter((f): f is string => f !== null)
    return success(files.join("\n") || "(no matches)")
  } catch (err) {
    return failure("fileSearch", err)
  }
}
