import { getConfig } from "../mcp.js"
import { isValidEntityName } from "./crud/planner.js"
import { success, failure } from "../../../core/tool-helper.js"
import { executeFeaturePlan } from "./feature/executor.js"

export async function executeCreateFeature(args: Record<string, unknown>) {
  try {
    const entity = String(args.entity ?? "").trim()
    if (!isValidEntityName(entity)) {
      return failure(
        "createFeature",
        new Error(
          `invalid entity name ${JSON.stringify(entity)}: expected a PHP identifier starting with a letter (letters, digits, underscore only)`,
        ),
      )
    }
    if (!entity) {
      return failure("createFeature", new Error("'entity' argument is required"))
    }

    const fields = String(args.fields ?? "")
    const views = args.views !== false
    const api = args.api === true
    const { projectPath } = getConfig()

    const resumeFrom = args.resumeFrom ? String(args.resumeFrom) : undefined
    const { steps, testOutput, runId, runStatus } = await executeFeaturePlan(
      entity,
      fields,
      { views, api },
      projectPath,
      resumeFrom,
    )

    const doneCount = steps.filter(s => s.status === "done").length
    const summary = `Created ${entity} feature: ${doneCount} of ${steps.length} steps completed`

    return success(JSON.stringify({ steps, testOutput, summary, runId, runStatus }, null, 2))
  } catch (err) {
    return failure("createFeature", err)
  }
}
