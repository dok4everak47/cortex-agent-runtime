import { resolve, sep } from "node:path"

export interface FieldDef {
  name: string
  type: string
}

export type PlanItem = {
  step: number
  type: "migration" | "model" | "controller" | "request" | "route" | "test"
  params: Record<string, unknown>
  optional: boolean
}

export type StepResult = {
  status: "done" | "skipped" | "failed"
  file?: string
  error?: string
  testOutput?: string
  /**
   * 本步**改动**了既有文件时，在这里带上改动前的内容。
   *
   * `file` 一律被当作「本次新建」。回滚会删除新建文件，所以任何「往既有文件里
   * 追加/改写」的步骤都必须在这里登记——否则回滚会把用户的文件删掉
   * （例如 routes/web.php 只是追加了两行路由）。
   */
  modifiedFiles?: { file: string; before: string }[]
}

export function parseFields(input: string | undefined): FieldDef[] {
  if (!input || !input.trim()) return []
  return input.split(",").map(pair => {
    const [name, type = "string"] = pair.trim().split(":")
    return { name, type }
  })
}

export function pluralize(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith("s") || lower.endsWith("x") || lower.endsWith("ch") || lower.endsWith("sh")) return name + "es"
  if (lower.endsWith("y") && !["a", "e", "i", "o", "u"].includes(lower[lower.length - 2])) return name.slice(0, -1) + "ies"
  return name + "s"
}

/**
 * 实体名只允许 PHP 标识符：字母开头，后接字母/数字/下划线。
 *
 * 实体名会被派生成 `entityPlural` 等值并**直接当目录名**用
 * （`resources/views/<entityPlural>/`），所以 `entity = "../../../../tmp/x"`
 * 会在项目外写文件。这里在入口就拒绝，而不是指望下游每处都做路径校验。
 */
export const ENTITY_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/

export function isValidEntityName(name: string): boolean {
  return ENTITY_NAME_RE.test(name)
}

/**
 * 把相对片段拼到项目根下，并断言结果没有跑出项目目录。
 *
 * 入口校验（`isValidEntityName`）是第一道防线；这里是第二道——即使将来某个调用方
 * 绕过入口、或派生出新的路径片段，写文件前也只会落在项目内。
 */
export function resolveInside(projectPath: string, ...segments: string[]): string {
  const root = resolve(projectPath)
  const abs = resolve(root, ...segments)
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error(`refusing to write outside the project: ${segments.join("/")} -> ${abs}`)
  }
  return abs
}

export function snakeCase(name: string): string {
  return name.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "")
}

export function toPascalCase(name: string): string {
  if (!name) return name
  return name.charAt(0).toUpperCase() + name.slice(1)
}

export function makePlan(entity: string, _fields?: string, _table?: string): PlanItem[] {
  const entityPascal = toPascalCase(entity)
  const entitySnake = snakeCase(entity)
  const entityPlural = snakeCase(pluralize(entity))
  const table = _table ?? entityPlural
  const fields = parseFields(_fields)

  return [
    {
      step: 1,
      type: "migration",
      params: { entitySnake, entityPlural, table, fields },
      optional: false,
    },
    {
      step: 2,
      type: "model",
      params: { entityPascal, fields },
      optional: false,
    },
    {
      step: 3,
      type: "controller",
      params: { entityPascal },
      optional: false,
    },
    {
      step: 4,
      type: "request",
      params: { entityPascal, fields },
      optional: false,
    },
    {
      step: 5,
      type: "route",
      params: { entityPascal, entityPlural },
      optional: false,
    },
    {
      step: 6,
      type: "test",
      params: { entityPascal, entitySnake, entityPlural, table, fields },
      optional: false,
    },
  ]
}
