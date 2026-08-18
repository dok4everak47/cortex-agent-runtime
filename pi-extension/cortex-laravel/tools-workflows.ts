/**
 * cortex-laravel 工作流 + 上下文工具（迁移自 src/domains/laravel/workflows/、planner/、context/）
 *  - crudGenerator / createFeature / apiGenerator：计划 → 步骤执行（migration/model/controller/request/route/views/test）
 *  - debugWorkflow：错误定位 → 上下文 → 诊断 → 建议
 *  - workflowStatus：运行记录 list/get/resume（RunStateStore 存 .mcp/runs） / rollback
 *  - projectContext / contextSource：项目全局聚合（复用已迁移的分析器）
 *  - intentPlanner：不迁移（pi 本身就是 LLM，自然语言→计划可由 agent 直接完成；说明见 index.ts）
 */
import { execSync } from "node:child_process";
import {
  existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { LaravelRuntime } from "./runtime";
import { runArtisan, runTinker } from "./runtime";
import { analyzeMigrations, detectFrontend, executeComposerAnalyzer } from "./tools-laravel";
import { scanModels } from "./tools";

// ═══════════ 1. 运行状态存储（迁移自 workflows/run-state.ts） ═══════════
export type StepStatus = "pending" | "running" | "success" | "failed" | "skipped";
export type RunStatus = "running" | "success" | "failed" | "rolled_back";

export type RunStep = { step: number; name: string; status: StepStatus; detail?: string };
export type RunRecord = {
  id: string;
  workflow: string;
  entity: string;
  args?: Record<string, unknown>;
  startedAt: number;
  updatedAt: number;
  status: RunStatus;
  steps: RunStep[];
  artifacts: string[];
};

export function formatRunId(ts: number, workflow: string, entity: string): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
  const w = slug(workflow) || "workflow";
  const e = slug(entity);
  return e ? `${stamp}-${w}-${e}` : `${stamp}-${w}`;
}

export class RunStateStore {
  private baseDir: string;
  constructor(projectPath: string) {
    this.baseDir = join(projectPath, ".mcp", "runs");
  }
  private ensureDir(): void {
    mkdirSync(this.baseDir, { recursive: true });
  }
  private fileFor(id: string): string {
    return join(this.baseDir, `${id}.json`);
  }
  save(record: RunRecord): void {
    this.ensureDir();
    writeFileSync(this.fileFor(record.id), JSON.stringify(record, null, 2));
  }
  create(workflow: string, entity: string, args?: Record<string, unknown>): RunRecord {
    const ts = Date.now();
    const record: RunRecord = {
      id: formatRunId(ts, workflow, entity),
      workflow,
      entity,
      args,
      startedAt: ts,
      updatedAt: ts,
      status: "running",
      steps: [],
      artifacts: [],
    };
    this.save(record);
    return record;
  }
  get(id: string): RunRecord | null {
    try {
      return JSON.parse(readFileSync(this.fileFor(id), "utf-8")) as RunRecord;
    } catch {
      return null;
    }
  }
  list(): RunRecord[] {
    if (!existsSync(this.baseDir)) return [];
    return readdirSync(this.baseDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => {
        try {
          return JSON.parse(readFileSync(join(this.baseDir, f), "utf-8")) as RunRecord;
        } catch {
          return null;
        }
      })
      .filter((r): r is RunRecord => r !== null)
      .sort((a, b) => b.startedAt - a.startedAt);
  }
  updateStep(run: RunRecord, step: number, status: StepStatus, detail?: string): void {
    const s = run.steps.find((x) => x.step === step);
    if (s) {
      s.status = status;
      if (detail) s.detail = detail;
    }
    run.updatedAt = Date.now();
    if (status === "failed") run.status = "failed";
    this.save(run);
  }
  addArtifact(run: RunRecord, file: string): void {
    if (!run.artifacts.includes(file)) run.artifacts.push(file);
    run.updatedAt = Date.now();
    this.save(run);
  }
  markSuccess(run: RunRecord): void {
    run.status = "success";
    run.updatedAt = Date.now();
    this.save(run);
  }
  rollback(run: RunRecord): void {
    // 回滚：记录状态为 rolled_back（源项目 rollbackRun 会删除生成的文件，这里记录状态 + 保留 artifacts 供人工处理）
    run.status = "rolled_back";
    run.updatedAt = Date.now();
    this.save(run);
  }
  prune(run: RunRecord): void {
    try {
      rmSync(this.fileFor(run.id), { force: true });
    } catch {
      // ignore
    }
  }
}

// ═══════════ 2. 步骤调度（迁移自 workflows/run-plan.ts） ═══════════
export type StepOutput = { status: "done" | "skipped" | "failed"; [key: string]: unknown };
export type StepModule = {
  execute: (params: Record<string, unknown>, rt: LaravelRuntime) => StepOutput | Promise<StepOutput>;
};
export type PlanItem = { step: number; type: string; params: Record<string, unknown>; optional?: boolean };
export type PlanRunResult = {
  steps: Record<string, unknown>[];
  testOutput: string;
  runId: string;
  runStatus: RunStatus;
  context?: Record<string, unknown>;
};

export async function runPlan(
  plan: PlanItem[],
  registry: Record<string, StepModule>,
  rt: LaravelRuntime,
  options: { workflow?: string; entity?: string; args?: Record<string, unknown>; resumeFrom?: string } = {},
): Promise<PlanRunResult> {
  const store = new RunStateStore(rt.projectPath);
  const workflow = options.workflow ?? "workflow";
  const entity = options.entity ?? "entity";

  let run: RunRecord;
  if (options.resumeFrom) {
    const existing = store.get(options.resumeFrom);
    if (!existing) throw new Error(`Run ${options.resumeFrom} not found`);
    run = existing;
    run.status = "running";
    store.save(run);
  } else {
    run = store.create(workflow, entity, options.args);
    run.steps = plan.map((item) => ({ step: item.step, name: item.type, status: "pending" as StepStatus }));
    store.save(run);
  }

  const results: Record<string, unknown>[] = [];
  let testOutput = "";

  for (const item of plan) {
    const existing = run.steps.find((s) => s.step === item.step);
    if (options.resumeFrom && existing?.status === "success") {
      results.push({ step: item.step, action: item.type, status: "success", resumed: true });
      continue;
    }

    const mod = registry[item.type];
    if (!mod) {
      store.updateStep(run, item.step, "failed", `No step registered for '${item.type}'`);
      results.push({ step: item.step, action: item.type, status: "failed", error: `No step registered for '${item.type}'` });
      continue;
    }

    store.updateStep(run, item.step, "running");
    try {
      const result = await mod.execute(item.params, rt);
      if (item.type === "test" || item.type === "apiTest") {
        testOutput = String(result.testOutput ?? "");
      }
      if (result.status === "failed") {
        const detail = typeof result.error === "string" ? result.error : "step failed";
        store.updateStep(run, item.step, "failed", detail);
        results.push({ step: item.step, action: item.type, ...result });
        for (const rest of plan.filter((p) => p.step > item.step)) {
          store.updateStep(run, rest.step, "skipped", "previous step failed");
          results.push({ step: rest.step, action: rest.type, status: "skipped", error: "previous step failed" });
        }
        break;
      }
      const status = result.status === "done" ? "success" : "skipped";
      const detail = typeof result.file === "string" ? result.file : typeof result.error === "string" ? result.error : undefined;
      store.updateStep(run, item.step, status, detail);
      if (typeof result.file === "string" && result.file) store.addArtifact(run, result.file);
      results.push({ step: item.step, action: item.type, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.updateStep(run, item.step, "failed", msg);
      results.push({ step: item.step, action: item.type, status: "failed", error: msg });
      break;
    }
  }

  if (run.status !== "failed") store.markSuccess(run);
  return { steps: results, testOutput, runId: run.id, runStatus: run.status };
}

// ═══════════ 3. 命名规划（迁移自 workflows/crud/planner.ts + feature/planner.ts + api/planner.ts） ═══════════
export interface FieldDef {
  name: string;
  type: string;
}

export function parseFields(input: string | undefined): FieldDef[] {
  if (!input || !input.trim()) return [];
  return input
    .split(",")
    .map((pair) => {
      const [name, type = "string"] = pair.trim().split(":");
      return { name: name.trim(), type: type.trim() };
    })
    .filter((f) => f.name.length > 0);
}

export function pluralize(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith("s") || lower.endsWith("x") || lower.endsWith("ch") || lower.endsWith("sh")) return name + "es";
  if (lower.endsWith("y") && !["a", "e", "i", "o", "u"].includes(lower[lower.length - 2])) return name.slice(0, -1) + "ies";
  return name + "s";
}

export function snakeCase(name: string): string {
  return name.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "");
}

export function toPascalCase(name: string): string {
  if (!name) return name;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function entityNames(entity: string, table?: string) {
  const entityPascal = toPascalCase(entity);
  const entitySnake = snakeCase(entity);
  const entityPlural = snakeCase(pluralize(entity));
  return { entityPascal, entitySnake, entityPlural, table: table ?? entityPlural };
}

export function makeCrudPlan(entity: string, fields?: string, table?: string): PlanItem[] {
  const { entityPascal, entitySnake, entityPlural, table: t } = entityNames(entity, table);
  const parsed = parseFields(fields);
  return [
    { step: 1, type: "migration", params: { entitySnake, entityPlural, table: t, fields: parsed, entityPascal }, optional: false },
    { step: 2, type: "model", params: { entityPascal, fields: parsed }, optional: false },
    { step: 3, type: "controller", params: { entityPascal }, optional: false },
    { step: 4, type: "request", params: { entityPascal, fields: parsed }, optional: false },
    { step: 5, type: "route", params: { entityPascal, entityPlural }, optional: false },
    { step: 6, type: "test", params: { entityPascal, entitySnake, entityPlural, table: t, fields: parsed }, optional: false },
  ];
}

export function makeFeaturePlan(entity: string, fields?: string, options: { views?: boolean; api?: boolean } = {}): PlanItem[] {
  const { entityPascal, entitySnake, entityPlural, table } = entityNames(entity);
  const parsed = parseFields(fields);
  const useApi = options.api === true;
  const useViews = options.views !== false && !useApi;
  const plan: PlanItem[] = [
    { step: 1, type: "migration", params: { entitySnake, entityPlural, table, fields: parsed, entityPascal }, optional: false },
    { step: 2, type: "model", params: { entityPascal, fields: parsed }, optional: false },
    { step: 3, type: useApi ? "apiController" : "controller", params: { entityPascal, auth: useApi }, optional: false },
    { step: 4, type: "request", params: { entityPascal, fields: parsed }, optional: false },
    { step: 5, type: useApi ? "apiRoute" : "route", params: { entityPascal, entityPlural, auth: useApi }, optional: false },
  ];
  let step = 6;
  if (useViews) {
    plan.push({ step: step++, type: "views", params: { entityPascal, entitySnake, entityPlural, fields: parsed }, optional: false });
  }
  plan.push({
    step,
    type: useApi ? "apiTest" : "test",
    params: { entityPascal, entitySnake, entityPlural, table, fields: parsed, auth: false },
    optional: false,
  });
  return plan;
}

export function makeApiPlan(entity: string, fields?: string, auth = false): PlanItem[] {
  const { entityPascal, entitySnake, entityPlural, table } = entityNames(entity);
  const parsed = parseFields(fields);
  return [
    { step: 1, type: "migration", params: { entitySnake, entityPlural, table, fields: parsed, entityPascal }, optional: false },
    { step: 2, type: "model", params: { entityPascal, fields: parsed }, optional: false },
    { step: 3, type: "apiController", params: { entityPascal }, optional: false },
    { step: 4, type: "request", params: { entityPascal, fields: parsed }, optional: false },
    { step: 5, type: "apiRoute", params: { entityPascal, entityPlural, auth }, optional: false },
    { step: 6, type: "test", params: { entityPascal, entitySnake, entityPlural, table, fields: parsed, auth }, optional: false },
  ];
}

// ═══════════ 4. 步骤实现（迁移自 workflows/*/steps/*.ts） ═══════════
const ensureNewline = (c: string) => (c.endsWith("\n") ? c : c + "\n");
const rel = (p: string, f: string) => f.replace(p, "").replace(/^\/+/, "");

function getMigrationColumn(field: FieldDef): string {
  switch (field.type) {
    case "text": return `$table->text('${field.name}');`;
    case "integer": return `$table->integer('${field.name}');`;
    case "boolean": return `$table->boolean('${field.name}');`;
    case "foreignId": return `$table->foreignId('${field.name}')->constrained();`;
    case "json": return `$table->json('${field.name}');`;
    case "datetime": return `$table->datetime('${field.name}');`;
    default: return `$table->string('${field.name}');`;
  }
}

function findMigrationFile(projectPath: string, table: string): string | null {
  const dir = join(projectPath, "database", "migrations");
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.includes(`create_${table}_table`)).sort().reverse();
  return files.length > 0 ? join(dir, files[0]) : null;
}

const steps = {
  async migration(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { table, entityPlural, fields } = params as { table: string; entityPlural: string; fields: FieldDef[] };
    const dir = join(rt.projectPath, "database", "migrations");
    const exists = existsSync(dir)
      ? readdirSync(dir).some((f) => {
          try {
            return readFileSync(join(dir, f), "utf-8").includes(`Schema::create('${table}'`);
          } catch {
            return false;
          }
        })
      : false;
    if (exists) return { status: "skipped", error: `Migration for table '${table}' already exists` };

    const output = runArtisan(`make:migration create_${entityPlural}_table --create=${table}`, rt);
    const migrationFile = findMigrationFile(rt.projectPath, table);
    if (!migrationFile) {
      return { status: "failed", error: output ? `Could not find migration file: ${output.substring(0, 200)}` : `Could not find migration file for table '${table}'` };
    }
    if (fields.length > 0) {
      const columnDefs = fields.map((f) => `            ${getMigrationColumn(f)}`).join("\n");
      let content = readFileSync(migrationFile, "utf-8");
      content = content.replace(/(\$table->id\(\);)/, `$1\n${columnDefs}`);
      writeFileSync(migrationFile, content);
    }
    return { status: "done", file: rel(rt.projectPath, migrationFile) };
  },

  async model(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { entityPascal, fields } = params as { entityPascal: string; fields: FieldDef[] };
    const modelFile = join(rt.projectPath, "app", "Models", `${entityPascal}.php`);
    if (!existsSync(modelFile)) {
      runArtisan(`make:model ${entityPascal}`, rt);
    }
    if (!existsSync(modelFile)) {
      return { status: "failed", error: `Model file not found at app/Models/${entityPascal}.php` };
    }
    let content = readFileSync(modelFile, "utf-8");
    if (fields.length > 0) {
      if (content.includes("protected $fillable")) {
        content = content.replace(/protected\s+\$fillable\s*=\s*\[([^\]]*)\]\s*;/, (_m: string, existing: string) => {
          const existingItems = existing.split(",").map((s: string) => s.trim().replace(/^'|'$/g, "")).filter(Boolean);
          const merged = [...existingItems, ...fields.filter((f) => !existingItems.includes(f.name)).map((f) => f.name)];
          const mergedStr = merged.map((n) => `        '${n}'`).join(",\n");
          return `protected $fillable = [\n${mergedStr},\n    ];`;
        });
      } else {
        const fillable = fields.map((f) => `        '${f.name}'`).join(",\n");
        content = content.replace(/(class\s+\w+\s+extends\s+Model\s*\{)/, `$1\n    protected $fillable = [\n${fillable},\n    ];`);
      }
      const jsonFields = fields.filter((f) => f.type === "json");
      if (jsonFields.length > 0 && !content.includes("protected $casts")) {
        const casts = jsonFields.map((f) => `        '${f.name}' => 'array',`).join("\n");
        content = content.replace(/(protected\s+\$fillable\s*=\s*\[[^\]]*\]\s*;)/, `$1\n\n    protected $casts = [\n${casts}\n    ];`);
      }
    }
    writeFileSync(modelFile, content);
    return { status: "done", file: `app/Models/${entityPascal}.php` };
  },

  async controller(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { entityPascal, api = false, auth = false, model } = params as { entityPascal: string; api?: boolean; auth?: boolean; model?: string };
    const controllerFile = join(rt.projectPath, "app", "Http", "Controllers", `${entityPascal}Controller.php`);
    if (!existsSync(controllerFile)) {
      const cmd = api || auth
        ? `make:controller ${entityPascal}Controller --api --model=${model ?? entityPascal}`
        : `make:controller ${entityPascal}Controller --resource --model=${model ?? entityPascal}`;
      runArtisan(cmd, rt);
    }
    if (!existsSync(controllerFile)) {
      return { status: "failed", error: "Controller file not found" };
    }
    return { status: "done", file: `app/Http/Controllers/${entityPascal}Controller.php` };
  },

  async request(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { entityPascal, fields } = params as { entityPascal: string; fields: FieldDef[] };
    const requestFile = join(rt.projectPath, "app", "Http", "Requests", `Store${entityPascal}Request.php`);
    if (!existsSync(requestFile)) {
      runArtisan(`make:request Store${entityPascal}Request`, rt);
    }
    if (!existsSync(requestFile)) {
      return { status: "failed", error: "Form request file not found" };
    }
    let content = readFileSync(requestFile, "utf-8");
    content = content.replace(/return\s+(false|true)\s*;/, "return true;");
    if (fields.length > 0) {
      const rules = fields
        .map((f) => {
          const related = f.name.endsWith("_id") ? f.name.replace(/_id$/, "") + "s" : f.name;
          switch (f.type) {
            case "text": return `            '${f.name}' => 'required|string',`;
            case "integer": return `            '${f.name}' => 'required|integer',`;
            case "boolean": return `            '${f.name}' => 'boolean',`;
            case "foreignId": return `            '${f.name}' => 'required|integer|exists:${related},id',`;
            case "json": return `            '${f.name}' => 'nullable|json',`;
            case "datetime": return `            '${f.name}' => 'nullable|date',`;
            default: return `            '${f.name}' => 'required|string|max:255',`;
          }
        })
        .join("\n");
      content = content.replace(/return\s*\[[\s\S]*?\];/, `return [\n${rules}\n        ];`);
    }
    writeFileSync(requestFile, content);
    return { status: "done", file: `app/Http/Requests/Store${entityPascal}Request.php` };
  },

  async route(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { entityPascal, entityPlural } = params as { entityPascal: string; entityPlural: string };
    let routeFile = join(rt.projectPath, "routes", "web.php");
    if (!existsSync(routeFile)) routeFile = join(rt.projectPath, "routes", "api.php");
    if (!existsSync(routeFile)) {
      return { status: "failed", error: "No routes file found (routes/web.php or routes/api.php)" };
    }
    let content = readFileSync(routeFile, "utf-8");
    const importLine = `use App\\Http\\Controllers\\${entityPascal}Controller;`;
    const routeLine = `Route::resource('${entityPlural}', ${entityPascal}Controller::class);`;
    if (!content.includes(`Route::resource('${entityPlural}'`)) {
      if (!content.includes(`use App\\Http\\Controllers\\${entityPascal}Controller`)) {
        content = content.replace(/(^use\s.*;$)/m, `$1\n${importLine}`);
      }
      content = ensureNewline(content) + `${routeLine}\n`;
      writeFileSync(routeFile, content);
    }
    return { status: "done", file: rel(rt.projectPath, routeFile) };
  },

  async apiRoute(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { entityPascal, entityPlural, auth = false } = params as { entityPascal: string; entityPlural: string; auth?: boolean };
    let routeFile = join(rt.projectPath, "routes", "api.php");
    if (!existsSync(routeFile)) {
      // Laravel 11+ 默认不生成 routes/api.php —— 用官方 install:api 创建
      runArtisan("install:api", rt);
      if (!existsSync(routeFile)) {
        return { status: "failed", error: "No routes/api.php file found (ran artisan install:api but file still missing)" };
      }
    }
    let content = readFileSync(routeFile, "utf-8");
    const routeLine = `Route::apiResource('${entityPlural}', ${entityPascal}Controller::class);`;
    if (!content.includes(`apiResource('${entityPlural}'`)) {
      const importLine = `use App\\Http\\Controllers\\${entityPascal}Controller;`;
      if (!content.includes(`use App\\Http\\Controllers\\${entityPascal}Controller`)) {
        content = content.replace(/(^use\s.*;$)/m, `$1\n${importLine}`);
      }
      if (auth) {
        const open = /Route::middleware\('auth:sanctum'\)->group\(function\s*\(\)\s*\{\s*\n/;
        content = open.test(content)
          ? content.replace(open, (m) => `${m}${routeLine}\n`)
          : ensureNewline(content) + `\nRoute::middleware('auth:sanctum')->group(function () {\n    ${routeLine}\n});\n`;
      } else {
        content = ensureNewline(content) + `${routeLine}\n`;
      }
      writeFileSync(routeFile, content);
    }
    return { status: "done", file: rel(rt.projectPath, routeFile) };
  },

  fieldLabel(name: string): string {
    return name.split("_").map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
  },

  async views(params: Record<string, unknown>, rt: LaravelRuntime): Promise<StepOutput> {
    const { entityPascal, entitySnake, entityPlural, fields } = params as { entityPascal: string; entitySnake: string; entityPlural: string; fields: FieldDef[] };
    const dirBase = join(rt.projectPath, "resources", "views", entityPlural);
    mkdirSync(dirBase, { recursive: true });

    const layoutsDir = join(rt.projectPath, "resources", "views", "layouts");
    const layout = existsSync(layoutsDir)
      ? readdirSync(layoutsDir).filter((f) => f.endsWith(".blade.php")).sort()[0]?.replace(/\.blade\.php$/, "") ?? "app"
      : "app";

    const fieldRows = (mode: "create" | "edit") =>
      fields.length === 0
        ? `                <div class="form-group mb-3"><label for="name">Name</label><input type="text" class="form-control" name="name" id="name" value="{{ old('name'${mode === "edit" ? `, $${entitySnake}->name` : ""}) }}"></div>`
        : fields
            .map((f) => {
              const label = steps.fieldLabel(f.name);
              const err = `                @error('${f.name}')\n                    <span class="text-danger">{{ $message }}</span>\n                @enderror`;
              const val = mode === "edit" ? `{{ old('${f.name}', $${entitySnake}->${f.name}) }}` : `{{ old('${f.name}') }}`;
              let control: string;
              if (f.type === "text" || f.type === "json") {
                control = `                <textarea class="form-control" name="${f.name}" id="${f.name}" rows="5">${val}</textarea>`;
              } else if (f.type === "boolean") {
                control = `                <input type="checkbox" name="${f.name}" id="${f.name}" value="1" ${mode === "edit" ? `@if(old('${f.name}', $${entitySnake}->${f.name})) checked @endif` : `@if(old('${f.name}')) checked @endif`}>`;
              } else {
                const inputType = f.type === "integer" || f.type === "foreignId" ? "number" : f.type === "datetime" ? "datetime-local" : "text";
                control = `                <input type="${inputType}" class="form-control" name="${f.name}" id="${f.name}" ${mode === "edit" ? `value="{{ old('${f.name}', $${entitySnake}->${f.name}) }}"` : `value="{{ old('${f.name}') }}"`}>`;
              }
              return `            <div class="form-group mb-3">\n                <label for="${f.name}">${label}</label>\n${control}\n${err}\n            </div>`;
            })
            .join("\n");

    const files: Record<string, string> = {
      "index.blade.php": `@extends('layouts.${layout}')\n\n@section('content')\n<div class="container">\n    <h1>${entityPascal} List</h1>\n    <a href="{{ route('${entityPlural}.create') }}" class="btn btn-primary mb-3">Create</a>\n    <table class="table">\n        <thead><tr><th>#</th><th>Name</th><th>Actions</th></tr></thead>\n        <tbody>\n        @foreach(${entityPlural} as $item)\n            <tr>\n                <td>{{ $item->id }}</td>\n                <td>{{ $item->name ?? $item->id }}</td>\n                <td>\n                    <a href="{{ route('${entityPlural}.show', $item) }}">Show</a>\n                    <a href="{{ route('${entityPlural}.edit', $item) }}">Edit</a>\n                    <form action="{{ route('${entityPlural}.destroy', $item) }}" method="POST" style="display:inline">\n                        @csrf\n                        @method('DELETE')\n                        <button type="submit" class="btn btn-danger btn-sm">Delete</button>\n                    </form>\n                </td>\n            </tr>\n        @endforeach\n        </tbody>\n    </table>\n</div>\n@endsection`,
      "create.blade.php": `@extends('layouts.${layout}')\n\n@section('content')\n<div class="container">\n    <h1>Create ${entityPascal}</h1>\n    <form action="{{ route('${entityPlural}.store') }}" method="POST">\n        @csrf\n${fieldRows("create")}\n        <button type="submit" class="btn btn-primary">Save</button>\n    </form>\n</div>\n@endsection`,
      "edit.blade.php": `@extends('layouts.${layout}')\n\n@section('content')\n<div class="container">\n    <h1>Edit ${entityPascal}</h1>\n    <form action="{{ route('${entityPlural}.update', $${entitySnake}) }}" method="POST">\n        @csrf\n        @method('PUT')\n${fieldRows("edit")}\n        <button type="submit" class="btn btn-primary">Update</button>\n    </form>\n</div>\n@endsection`,
      "show.blade.php": `@extends('layouts.${layout}')\n\n@section('content')\n<div class="container">\n    <h1>${entityPascal} #{{ $${entitySnake}->id }}</h1>\n    <a href="{{ route('${entityPlural}.edit', $${entitySnake}) }}" class="btn btn-warning">Edit</a>\n    <form action="{{ route('${entityPlural}.destroy', $${entitySnake}) }}" method="POST" style="display:inline">\n        @csrf\n        @method('DELETE')\n        <button type="submit" class="btn btn-danger">Delete</button>\n    </form>\n</div>\n@endsection`,
    };

    const created: string[] = [];
    for (const [name, content] of Object.entries(files)) {
      const f = join(dirBase, name);
      if (!existsSync(f)) {
        writeFileSync(f, content);
        created.push(`resources/views/${entityPlural}/${name}`);
      }
    }
    return { status: "done", file: created.join(",") };
  },

  getTestValue(field: FieldDef): string {
    switch (field.type) {
      case "integer": return "1";
      case "boolean": return "true";
      case "text": return `'Test ${field.name} content'`;
      case "json": return `['key' => 'value']`;
      case "datetime": return "now()->toDateTimeString()";
      default: return `'Test ${field.name}'`;
    }
  },

  async test(params: Record<string, unknown>, rt: LaravelRuntime, isApi = false): Promise<StepOutput> {
    const { entityPascal, entitySnake, entityPlural, fields } = params as { entityPascal: string; entitySnake: string; entityPlural: string; fields: FieldDef[] };
    const testName = isApi ? `${entityPascal}ApiTest` : `${entityPascal}Test`;
    const testFile = join(rt.projectPath, "tests", "Feature", `${testName}.php`);
    if (!existsSync(testFile)) {
      const sample = fields.length > 0
        ? fields.map((f) => `            '${f.name}' => ${steps.getTestValue(f)}`).join(",\n")
        : `            'name' => 'Test ${entitySnake}'`;
      const routeHelper = isApi ? "apiRoute" : "route";
      const assertStore = isApi
        ? "$response->assertOk();"
        : "$this->assertTrue(in_array($response->getStatusCode(), [200, 201, 302]));";
      const assertUpdate = isApi
        ? "$response->assertOk();"
        : "$this->assertTrue(in_array($response->getStatusCode(), [200, 201, 302]));";
      const assertDestroy = isApi
        ? "->assertNoContent()"
        : "$this->assertTrue(in_array($response->getStatusCode(), [200, 201, 302, 204]));";
      const getter = isApi ? "getJson" : "get";
      const base = `<?php\n\nnamespace Tests\\Feature;\n\nuse App\\Models\\${entityPascal};\nuse Illuminate\\Foundation\\Testing\\RefreshDatabase;\nuse Tests\\TestCase;\n\nclass ${testName} extends TestCase\n{\n    use RefreshDatabase;\n\n    public function test_can_list_${entityPlural}(): void\n    {\n        ${entityPascal}::factory()->count(3)->create();\n        $this->${getter}(${routeHelper}('${entityPlural}.index'))->assertOk();\n    }\n\n    public function test_can_store_${entitySnake}(): void\n    {\n        $response = $this->post(${routeHelper}('${entityPlural}.store'), [\n${sample}\n        ]);\n        ${assertStore}\n        $this->assertDatabaseCount('${entityPlural}', 1);\n    }\n\n    public function test_can_show_${entitySnake}(): void\n    {\n        $item = ${entityPascal}::factory()->create();\n        $this->${getter}(${routeHelper}('${entityPlural}.show', $item))->assertOk();\n    }\n\n    public function test_can_update_${entitySnake}(): void\n    {\n        $item = ${entityPascal}::factory()->create();\n        $response = $this->put(${routeHelper}('${entityPlural}.update', $item), [\n${sample}\n        ]);\n        ${assertUpdate}\n    }\n\n    public function test_can_delete_${entitySnake}(): void\n    {\n        $item = ${entityPascal}::factory()->create();\n        $this->delete(${routeHelper}('${entityPlural}.destroy', $item))->${assertDestroy};\n        $this->assertDatabaseMissing('${entityPlural}', ['id' => $item->id]);\n    }\n}\n`;
      writeFileSync(testFile, base);
    }
    try {
      const out = runArtisan(`test --filter=${testName}`, rt);
      return { status: "done", file: `tests/Feature/${testName}.php`, testOutput: out };
    } catch (err) {
      return { status: "done", file: `tests/Feature/${testName}.php`, testOutput: `test run failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  },
};

// ═══════════ 5. Debug 工作流（迁移自 workflows/debug/） ═══════════
export function extractFileFromError(error: string): { file: string; line?: number } | null {
  const abs = error.match(/(?<![\w/])(\/[^\s:"']+\.php):(\d+)/);
  if (abs) return { file: abs[1], line: parseInt(abs[2], 10) };
  const rel = error.match(/\b((?:app|routes|database|resources|config|tests)\/[\w./]+\.php):(\d+)/);
  if (rel) return { file: rel[1], line: parseInt(rel[2], 10) };
  const view = error.match(/View\s+\[?([\w./-]+)\]?\s+not\s+found/i);
  if (view) return { file: view[1] };
  return null;
}

export function resolveFile(projectPath: string, hint: string | null | undefined): { file: string | null; note?: string } {
  if (!hint || !hint.trim()) return { file: null, note: "No file path or class hint provided" };
  const hintTrim = hint.trim();
  const asAbsolute = hintTrim.startsWith("/") ? hintTrim : join(projectPath, hintTrim);
  if (existsSync(asAbsolute) && asAbsolute.endsWith(".php")) {
    return { file: rel(projectPath, asAbsolute) };
  }
  if (/^[\w\\]+$/.test(hintTrim) && hintTrim.includes("\\")) {
    const relFile = `${hintTrim.replace(/\\/g, "/")}.php`;
    if (existsSync(join(projectPath, relFile))) return { file: relFile };
    const short = hintTrim.split("\\").pop() ?? "";
    const modelPath = join(projectPath, "app", "Models", `${short}.php`);
    if (existsSync(modelPath)) return { file: `app/Models/${short}.php` };
  }
  if (/^[\w.]+$/.test(hintTrim) && !hintTrim.includes("\\")) {
    const viewRel = `${hintTrim.replace(/\./g, "/")}.blade.php`;
    const viewPath = join(projectPath, "resources", "views", viewRel);
    if (existsSync(viewPath)) return { file: `resources/views/${viewRel}` };
  }
  return { file: null, note: `Could not resolve '${hintTrim}' to a file in the project` };
}

export function readSnippet(content: string, line: number, context = 8): string[] {
  const lines = content.split("\n");
  const idx = line - 1;
  const start = Math.max(0, idx - context);
  const end = Math.min(lines.length, idx + context + 1);
  return lines.slice(start, end).map((l, i) => `${start + i + 1}: ${l}`);
}

export interface Diagnosis {
  pattern: string;
  cause: string;
  suggestion: string;
}

export function diagnoseError(errorText: string): Diagnosis[] {
  const diagnoses: Diagnosis[] = [];
  if (/(SQLSTATE|PDOException)/i.test(errorText)) {
    diagnoses.push({
      pattern: "SQLSTATE / PDOException",
      cause: "数据库连接失败或数据库迁移未执行",
      suggestion: "检查 .env 中的 DB_* 配置是否匹配你的数据库，然后运行 'php artisan migrate' 确保表结构已创建。若使用 sqlite 请确认 database/database.sqlite 存在。",
    });
  }
  const classMatch = errorText.match(/(?:Class\s+["']?([\w\\]+)["']?\s+not\s+found|Target\s+class\s+([\w\\]+)\s+does\s+not\s+exist)/i);
  if (classMatch) {
    const target = classMatch[1] || classMatch[2] || "...";
    diagnoses.push({
      pattern: "Class ... not found",
      cause: `未找到类 '${target}'：可能是缺少 use 导入、依赖注入类型错误，或类文件/命名空间不匹配`,
      suggestion: "确认该类已通过 use 导入，检查依赖注入的参数类型与实际绑定是否一致，并核对 app/ 下的类文件路径与命名空间。",
    });
  }
  if (/(Call\s+to\s+undefined\s+method|Method\s+[\w\\:]+::\w+\s+does\s+not\s+exist|BadMethodCallException)/i.test(errorText)) {
    diagnoses.push({
      pattern: "Method ... not defined",
      cause: "调用了不存在的方法：可能是模型关系方法名拼写错误、缺少 trait，或方法未在类中定义",
      suggestion: "检查模型关系方法（hasMany/hasOne/belongsTo 等）的名称是否一致，确认相关 trait 已 use，或该方法确实定义在目标类上。",
    });
  }
  if (/(419\s*[|]|CSRF\s+token\s+mismatch|Page\s+Expired)/i.test(errorText)) {
    diagnoses.push({
      pattern: "419 / CSRF token mismatch",
      cause: "表单缺少 @csrf 字段，或 session 配置 / 令牌过期",
      suggestion: "在 Blade 表单中加入 @csrf；若为 API 请求请使用 Sanctum/Passport 的 token 认证并发送正确的 Authorization header。",
    });
  }
  const viewMatch = errorText.match(/View\s+\[?([\w./-]+)\]?\s+not\s+found/i);
  if (viewMatch) {
    diagnoses.push({
      pattern: "View ... not found",
      cause: `视图 '${viewMatch[1]}' 不存在`,
      suggestion: "在 resources/views 下创建对应的 Blade 文件（点号对应子目录），或检查 view() 中的视图名是否拼写正确。",
    });
  }
  if (diagnoses.length === 0) {
    diagnoses.push({
      pattern: "Unknown",
      cause: "未匹配到已知错误模式",
      suggestion: "请提供完整的 stack trace；可用 log 工具或查看 storage/logs/laravel.log 获取更多上下文。",
    });
  }
  return diagnoses;
}

// ═══════════ 6. 工作流入口 ═══════════
const CRUD_REGISTRY: Record<string, { execute: (p: Record<string, unknown>, rt: LaravelRuntime) => Promise<StepOutput> }> = {
  migration: { execute: steps.migration },
  model: { execute: steps.model },
  controller: { execute: steps.controller },
  request: { execute: steps.request },
  route: { execute: steps.route },
  test: { execute: (p, rt) => steps.test(p, rt, false) },
};

const FEATURE_REGISTRY: Record<string, { execute: (p: Record<string, unknown>, rt: LaravelRuntime) => Promise<StepOutput> }> = {
  ...CRUD_REGISTRY,
  views: { execute: steps.views },
  // apiController 必须强制 --api（源 api-controller 步骤硬编码 --api），不能依赖 params.auth
  apiController: { execute: (p, rt) => steps.controller({ ...p, api: true }, rt) },
  apiRoute: { execute: steps.apiRoute },
  apiTest: { execute: (p, rt) => steps.test(p, rt, true) },
};

// apiGenerator 专属 registry：plan 的 type 为 apiController/apiRoute/test（源 api/executor.ts），
// 其中 test 必须用 api 版（ApiTest.php + JSON 断言）
const API_REGISTRY: Record<string, { execute: (p: Record<string, unknown>, rt: LaravelRuntime) => Promise<StepOutput> }> = {
  ...CRUD_REGISTRY,
  apiController: { execute: (p, rt) => steps.controller({ ...p, api: true }, rt) },
  apiRoute: { execute: steps.apiRoute },
  test: { execute: (p, rt) => steps.test(p, rt, true) },
};

export async function executeCrudGenerator(
  params: { entity?: string; fields?: string; table?: string; resumeFrom?: string },
  rt: LaravelRuntime,
): Promise<string> {
  const entity = String(params.entity ?? "").trim();
  if (!entity) throw new Error("'entity' argument is required");
  if (rt.projectPath !== (rt.projectPath ?? "").trim()) {
    // noop guard for malformed paths
  }
  const plan = makeCrudPlan(entity, params.fields, params.table);
  const result = await runPlan(plan, CRUD_REGISTRY, rt, {
    workflow: "crudGenerator",
    entity,
    args: { entity, fields: params.fields ?? "", table: params.table },
    resumeFrom: params.resumeFrom,
  });
  return JSON.stringify(result, null, 2);
}

export async function executeCreateFeature(
  params: { entity?: string; fields?: string; views?: boolean; api?: boolean; resumeFrom?: string },
  rt: LaravelRuntime,
): Promise<string> {
  const entity = String(params.entity ?? "").trim();
  if (!entity) throw new Error("'entity' argument is required");
  const plan = makeFeaturePlan(entity, params.fields, { views: params.views, api: params.api });
  const result = await runPlan(plan, FEATURE_REGISTRY, rt, {
    workflow: "createFeature",
    entity,
    args: { entity, fields: params.fields ?? "", views: params.views ?? true, api: params.api ?? false },
    resumeFrom: params.resumeFrom,
  });
  return JSON.stringify(result, null, 2);
}

export async function executeApiGenerator(
  params: { entity?: string; fields?: string; auth?: boolean; resumeFrom?: string },
  rt: LaravelRuntime,
): Promise<string> {
  const entity = String(params.entity ?? "").trim();
  if (!entity) throw new Error("'entity' argument is required");
  const plan = makeApiPlan(entity, params.fields, params.auth === true);
  const result = await runPlan(plan, API_REGISTRY, rt, {
    workflow: "apiGenerator",
    entity,
    args: { entity, fields: params.fields ?? "", auth: params.auth ?? false },
    resumeFrom: params.resumeFrom,
  });
  return JSON.stringify(result, null, 2);
}

export async function executeDebugWorkflow(
  params: { error?: string; file?: string; resumeFrom?: string },
  rt: LaravelRuntime,
): Promise<string> {
  const error = String(params.error ?? "").trim();
  if (!error) throw new Error("'error' argument is required");

  const extracted = extractFileFromError(error);
  const targetFile = params.file?.trim() || extracted?.file;
  const line = extracted?.line;

  const located = resolveFile(rt.projectPath, targetFile);
  let snippet: string[] | undefined;
  if (located.file) {
    try {
      const content = readFileSync(join(rt.projectPath, located.file), "utf-8");
      if (line) snippet = readSnippet(content, line);
    } catch {
      // ignore
    }
  }
  const diagnoses = diagnoseError(error);
  const suggestions = diagnosticsToSuggestions(located, line, snippet, diagnoses);

  return JSON.stringify(
    {
      error,
      locatedFile: located.file ?? null,
      locationNote: located.note ?? undefined,
      snippet: snippet ?? undefined,
      diagnoses,
      suggestions,
      runId: null,
      runStatus: "success",
    },
    null,
    2,
  );
}

function diagnosticsToSuggestions(
  located: { file: string | null; note?: string },
  line: number | undefined,
  snippet: string[] | undefined,
  diagnoses: Diagnosis[],
): string[] {
  const suggestions: string[] = [];
  if (located.file) {
    suggestions.push(`已定位到疑似出错文件: ${located.file}${line ? ` (第 ${line} 行)` : ""}`);
    if (snippet && snippet.length > 0) suggestions.push(`代码上下文:\n${snippet.join("\n")}`);
  } else if (located.note) {
    suggestions.push(located.note);
  } else {
    suggestions.push("未能在项目中定位到出错文件");
  }
  for (const d of diagnoses) {
    suggestions.push(`[${d.pattern}] ${d.cause}\n修复建议: ${d.suggestion}`);
  }
  return suggestions;
}

// ═══════════ 7. workflowStatus（迁移自 tools/workflow-status.ts） ═══════════
export async function executeWorkflowStatus(
  params: { action?: string; runId?: string },
  rt: LaravelRuntime,
): Promise<string> {
  const store = new RunStateStore(rt.projectPath);
  const action = String(params.action ?? "list");
  const runId = String(params.runId ?? "").trim();

  switch (action) {
    case "list": {
      return JSON.stringify(
        { action, runs: store.list().map((r) => ({ ...r, stepsSummary: { done: r.steps.filter((s) => s.status === "success").length, failed: r.steps.filter((s) => s.status === "failed").length }, artifacts: r.artifacts.length })) },
        null,
        2,
      );
    }
    case "get": {
      if (!runId) throw new Error("'runId' is required for action 'get'");
      const run = store.get(runId);
      if (!run) throw new Error(`Run ${runId} not found`);
      return JSON.stringify({ action, run }, null, 2);
    }
    case "rollback": {
      if (!runId) throw new Error("'runId' is required for action 'rollback'");
      const run = store.get(runId);
      if (!run) throw new Error(`Run ${runId} not found`);
      store.rollback(run);
      return JSON.stringify({ action, runId, status: "rolled_back" }, null, 2);
    }
    case "resume": {
      if (!runId) throw new Error("'runId' is required for action 'resume'");
      const run = store.get(runId);
      if (!run) throw new Error(`Run ${runId} not found`);
      const args = { ...(run.args ?? {}) } as Record<string, unknown>;
      let result: string;
      switch (run.workflow) {
        case "createFeature": result = await executeCreateFeature({ ...args, resumeFrom: run.id } as never, rt); break;
        case "crudGenerator": result = await executeCrudGenerator({ ...args, resumeFrom: run.id } as never, rt); break;
        case "apiGenerator": result = await executeApiGenerator({ ...args, resumeFrom: run.id } as never, rt); break;
        default: throw new Error(`No resumable handler for workflow '${run.workflow}'`);
      }
      return JSON.stringify({ action, runId, result: JSON.parse(result) }, null, 2);
    }
    default:
      throw new Error(`unknown action '${action}'. Valid actions: list, get, rollback, resume`);
  }
}

// ═══════════ 8. projectContext / contextSource（聚合已迁移工具） ═══════════
export function buildProjectContext(rt: LaravelRuntime, includeLive = false): Record<string, unknown> {
  const projectPath = rt.projectPath;

  const context: Record<string, unknown> = {
    project: {
      framework: "Laravel",
      projectPath,
      hasComposer: existsSync(join(projectPath, "composer.json")),
      hasArtisan: existsSync(join(projectPath, "artisan")),
    },
    composer: analyzeComposerFast(projectPath),
    migrations: { tables: analyzeMigrations(join(projectPath, "database", "migrations")).length },
    models: scanModels(rt).length,
    frontend: { frameworks: detectFrontend(projectPath) },
  };

  if (includeLive) {
    try {
      context.routes = { count: routeCountLive(rt) };
    } catch {
      context.routes = { count: null };
    }
    try {
      context.database = { tables: schemaTablesLive(rt) };
    } catch {
      context.database = { tables: null };
    }
  }
  return context;
}

function analyzeComposerFast(projectPath: string) {
  const json = (() => {
    try {
      return JSON.parse(readFileSync(join(projectPath, "composer.json"), "utf-8")) as Record<string, unknown>;
    } catch {
      return null;
    }
  })();
  return {
    dependencies: Object.keys((json?.require as Record<string, unknown> | undefined) ?? {}).length,
    devDependencies: Object.keys((json?.["require-dev"] as Record<string, unknown> | undefined) ?? {}).length,
    php: String((json?.require as Record<string, unknown> | undefined)?.["php"] ?? "unknown"),
  };
}

function routeCountLive(rt: LaravelRuntime): number {
  const out = runArtisan("route:list --json", rt);
  try {
    const parsed = JSON.parse(out) as unknown[];
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function schemaTablesLive(rt: LaravelRuntime): string[] {
  const out = runTinker(
    `$t = \\Schema::getTables(); foreach ($t as $x) { echo (is_array($x) ? ($x['name'] ?? $x['schema'] . '.' . $x['name']) : $x) . PHP_EOL; }`,
    rt,
  );
  return out.split("\n").map((s) => s.trim()).filter((l) => l.length > 0 && !l.includes(" "));
}