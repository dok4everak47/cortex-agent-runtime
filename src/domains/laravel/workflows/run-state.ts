import { execFileSync } from "child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs"
import { dirname, join } from "path"
import { isSafeSegment, resolveInsideRoot } from "../../../core/paths.js"

export type StepStatus = "pending" | "running" | "success" | "failed" | "skipped"

export type RunStep = {
  step: number
  name: string
  status: StepStatus
  detail?: string
}

export type RunStatus = "running" | "success" | "failed" | "rolled_back"

/**
 * 被这次运行**改动**的既有文件（例如 routes/web.php）。
 *
 * 与 `artifacts`（这次新建的文件）分开记：回滚时新建的应当删除，而既有文件只能
 * 还原内容——直接删掉会把用户自己的代码一起带走。
 * `content` 是改动前的快照；超过上限或读不出来时为 `null`，此时回滚只能保留原样并告警。
 */
export type ModifiedArtifact = { file: string; content: string | null }

export type RollbackSummary = {
  deleted: number
  restored: number
  leftInPlace: string[]
}

/** 快照上限：超过就不存内容，回滚时只保留文件不动。 */
export const MAX_ARTIFACT_SNAPSHOT_BYTES = 256 * 1024

export type RunRecord = {
  id: string
  workflow: string
  entity: string
  args?: Record<string, unknown>
  startedAt: number
  updatedAt: number
  status: RunStatus
  steps: RunStep[]
  artifacts: string[]
  modifiedArtifacts?: ModifiedArtifact[]
  rollbackSummary?: RollbackSummary
}

export function formatRunId(ts: number, workflow: string, entity: string): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, "0")
  const stamp =
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const slug = (s: string) =>
    s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase()
  const w = slug(workflow) || "workflow"
  const e = slug(entity)
  return e ? `${stamp}-${w}-${e}` : `${stamp}-${w}`
}

export class RunStateStore {
  private baseDir: string

  constructor(projectPath: string) {
    this.baseDir = join(projectPath, ".mcp", "runs")
  }

  private ensureDir(): void {
    mkdirSync(this.baseDir, { recursive: true })
  }

  private fileFor(id: string): string {
    // runId 直接拼进路径：`../../secret` 会读到项目外任意 .json。
    if (!isSafeSegment(id)) {
      throw new Error(`invalid run id: ${JSON.stringify(id)}`)
    }
    return resolveInsideRoot(this.baseDir, `${id}.json`)
  }

  save(record: RunRecord): void {
    this.ensureDir()
    writeFileSync(this.fileFor(record.id), JSON.stringify(record, null, 2))
  }

  create(workflow: string, entity: string, args?: Record<string, unknown>): RunRecord {
    const now = Date.now()
    const base = formatRunId(now, workflow, entity)
    let id = base
    let seq = 2
    while (existsSync(this.fileFor(id))) {
      id = `${base}-${seq}`
      seq += 1
    }
    const record: RunRecord = {
      id,
      workflow,
      entity,
      args,
      startedAt: now,
      updatedAt: now,
      status: "running",
      steps: [],
      artifacts: [],
      modifiedArtifacts: [],
    }
    this.save(record)
    return record
  }

  updateStep(record: RunRecord, step: number, status: StepStatus, detail?: string): void {
    const existing = record.steps.find(s => s.step === step)
    if (existing) {
      existing.status = status
      if (detail !== undefined) existing.detail = detail
    } else {
      record.steps.push({ step, name: `step ${step}`, status, detail })
    }
    record.updatedAt = Date.now()
    this.save(record)
  }

  markSuccess(record: RunRecord): void {
    record.status = "success"
    record.updatedAt = Date.now()
    this.save(record)
  }

  markFailed(record: RunRecord): void {
    record.status = "failed"
    record.updatedAt = Date.now()
    this.save(record)
  }

  list(): RunRecord[] {
    if (!existsSync(this.baseDir)) return []
    const records: RunRecord[] = []
    for (const f of readdirSync(this.baseDir)) {
      if (!f.endsWith(".json")) continue
      try {
        records.push(JSON.parse(readFileSync(join(this.baseDir, f), "utf-8")) as RunRecord)
      } catch {
        continue
      }
    }
    return records.sort((a, b) => b.startedAt - a.startedAt).slice(0, 20)
  }

  get(id: string): RunRecord | null {
    let file: string
    try {
      file = this.fileFor(id)
    } catch {
      return null
    }
    if (!existsSync(file)) return null
    try {
      return JSON.parse(readFileSync(file, "utf-8")) as RunRecord
    } catch {
      return null
    }
  }

  findLast(workflow: string, entity: string, status?: string): RunRecord | null {
    const matches = this.list().filter(r => {
      if (r.workflow !== workflow) return false
      if (r.entity !== entity) return false
      if (status && r.status !== status) return false
      return true
    })
    return matches.length > 0 ? matches[0] : null
  }
}

/**
 * 记录一步产出的文件。
 *
 * 默认按「本次新建」处理——回滚会删掉它。步骤如果只是**改动既有文件**
 * （往 routes/web.php 追加路由之类），必须把改动前的原文作为 `before` 传进来，
 * 否则回滚会把整份文件删掉：CRUD 生成只追加了两行，却让用户原有路由全丢。
 *
 * 这里不用 `existsSync` 去猜：步骤写完文件后文件当然存在，猜出来的结果必然是
 * 「改动」，那新建文件就永远删不掉了。只能由步骤自己声明。
 */
export function recordArtifact(record: RunRecord, file: string, before?: string): void {
  if (record.artifacts.includes(file)) return
  if (record.modifiedArtifacts?.some((m) => m.file === file)) return

  if (before === undefined) {
    record.artifacts.push(file)
    return
  }

  record.modifiedArtifacts ??= []
  record.modifiedArtifacts.push({
    file,
    content: Buffer.byteLength(before, "utf-8") <= MAX_ARTIFACT_SNAPSHOT_BYTES ? before : null,
  })
}

/**
 * 该文件是否已被 git 跟踪。
 *
 * 用来兜住「步骤忘了声明自己是就地改写」的情况：git 认得的文件说明它在本仓库里
 * 早已存在，任何一个“新建”的产出物都不该是它——宁可留着不删，也不能凭一个漏报
 * 把用户的代码删掉。
 */
function isGitTracked(projectPath: string, file: string): boolean {
  if (!existsSync(join(projectPath, ".git"))) return false
  try {
    execFileSync("git", ["ls-files", "--error-unmatch", "--", file], {
      cwd: projectPath,
      stdio: "ignore",
    })
    return true
  } catch {
    return false
  }
}

export function rollbackRun(projectPath: string, runId: string): RunRecord {
  const store = new RunStateStore(projectPath)
  const run = store.get(runId)
  if (!run) throw new Error(`Run ${runId} not found`)

  // 既有文件只还原内容，绝不删除。
  let restored = 0
  const leftInPlace: string[] = []

  let deleted = 0
  for (const file of [...run.artifacts].reverse()) {
    let abs: string
    try {
      abs = resolveInsideRoot(projectPath, file)
    } catch {
      // artifacts 里混进 `../x` 时不能照删——那是项目外的文件。
      leftInPlace.push(file)
      continue
    }
    if (!existsSync(abs)) continue
    // 兜底：git 跟踪的文件不可能是本次新建的，不删。
    if (isGitTracked(projectPath, file)) {
      leftInPlace.push(file)
      continue
    }
    rmSync(abs)
    deleted += 1
  }

  for (const item of [...(run.modifiedArtifacts ?? [])].reverse()) {
    const abs = join(projectPath, item.file)
    if (item.content === null) {
      if (existsSync(abs)) leftInPlace.push(item.file)
      continue
    }
    try {
      mkdirSync(dirname(abs), { recursive: true })
      writeFileSync(abs, item.content)
      restored += 1
    } catch {
      leftInPlace.push(item.file)
    }
  }

  for (const file of [...run.artifacts].reverse()) {
    let dir = join(projectPath, file, "..")
    while (dir !== projectPath && dir.startsWith(projectPath)) {
      try {
        const entries = readdirSync(dir)
        if (entries.length > 0) break
        rmSync(dir, { recursive: true })
        dir = join(dir, "..")
      } catch {
        break
      }
    }
  }

  run.status = "rolled_back"
  run.updatedAt = Date.now()
  run.rollbackSummary = { deleted, restored, leftInPlace }
  store.save(run)
  return run
}
