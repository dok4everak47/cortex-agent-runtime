import { readFileSync, writeFileSync, existsSync } from "fs"
import { join } from "path"
import type { StepResult } from "../planner.js"

function ensureNewline(content: string): string {
  return content.endsWith("\n") ? content : content + "\n"
}

export async function execute(params: Record<string, unknown>, projectPath: string): Promise<StepResult> {
  const entityPascal = params.entityPascal as string
  const entityPlural = params.entityPlural as string

  let routeFile = join(projectPath, "routes", "web.php")
  if (!existsSync(routeFile)) {
    routeFile = join(projectPath, "routes", "api.php")
  }

  if (!existsSync(routeFile)) {
    return { status: "failed", error: "No routes file found (routes/web.php or routes/api.php)" }
  }

  const content = readFileSync(routeFile, "utf-8")
  // 改动前的原文，供回滚还原。
  const before = content
  const importLine = `use App\\Http\\Controllers\\${entityPascal}Controller;`
  const routeLine = `Route::resource('${entityPlural}', ${entityPascal}Controller::class);`

  let next = content
  if (!next.includes(`Route::resource('${entityPlural}'`)) {
    if (!next.includes(`use App\\Http\\Controllers\\${entityPascal}Controller`)) {
      next = next.replace(/(^use\s.*;$)/m, `$1\n${importLine}`)
    }
    next = ensureNewline(next) + `${routeLine}\n`
  }

  const relative = routeFile.replace(projectPath, "").replace(/^\//, "")
  if (next === content) {
    // 无实际改动就不必登记快照
    return { status: "done", file: relative }
  }

  writeFileSync(routeFile, next)

  return { status: "done", file: relative, modifiedFiles: [{ file: relative, before }] }
}
