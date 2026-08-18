/**
 * cortex-laravel — 将 cortex-agent-runtime 的通用域 + Laravel 域工具迁移为 pi 扩展。
 *
 * 已迁移：22 个工具
 *  - 通用域 (5):   gitStatus, fileSearch, projectTree, listRoles, toolStats
 *  - Laravel (17): artisan, migrateStatus, schema, model, routeList,
 *                  envInfo, envInfoSafe, cache, configGet, log, runTest,
 *                  makeModel, makeController, makeMigration,
 *                  migrationAnalyzer, composerAnalyzer, frontendScanner
 *
 * 设计：
 *  - 工具全局注册；Laravel 工具执行时按 session 的 cwd 解析项目路径并自检 Laravel 项目，
 *    非 Laravel 项目会给出明确报错而不是静默隐藏。
 *  - CORTEX_PROJECT_PATH / LARAVEL_PROJECT_PATH 环境变量优先于 ctx.cwd。
 *  - toolStats 统计本扩展每个工具的调用次数/平均耗时（不含 pi 内置工具）。
 *  - session_shutdown 时清理缓存的 phpPath，避免跨项目串状态。
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema, type Static } from "typebox";
import {
  resolveProjectPath,
  resolvePhpPath,
  isLaravelProject,
  type LaravelRuntime,
} from "./runtime";
import {
  executeArtisan,
  executeMigrateStatus,
  executeSchema,
  executeModel,
  executeRouteList,
  requireLaravelProject,
  type RouteFilters,
} from "./tools";
import {
  executeGitStatus,
  executeFileSearch,
  executeProjectTree,
  executeListRoles,
  ToolStats,
} from "./tools-generic";
import {
  executeEnvInfo,
  executeEnvInfoSafe,
  executeCache,
  executeConfigGet,
  executeLog,
  executeRunTest,
  executeMakeModel,
  executeMakeController,
  executeMakeMigration,
  executeMigrationAnalyzer,
  executeComposerAnalyzer,
  executeFrontendScanner,
} from "./tools-laravel";
import {
  executeCrudGenerator,
  executeCreateFeature,
  executeApiGenerator,
  executeDebugWorkflow,
  executeWorkflowStatus,
  buildProjectContext,
} from "./tools-workflows";
import {
  taskStatus, taskMetrics, policyGet, taskAccept, taskAdvance,
} from "./tools-orchestration";
import { registerGate } from "./gate";

// ── 参数 schema ──────────────────────────────────────────────────
const Empty = Type.Object({});
const FileSearchParams = Type.Object({
  pattern: Type.String({ description: "Glob pattern relative to the project root (e.g. 'src/**/*.ts')" }),
});
const ToolStatsParams = Type.Object({
  reset: Type.Optional(Type.Boolean({ description: "If true, reset all tool call statistics first" })),
});
const ArtisanParams = Type.Object({
  command: Type.String({
    description: "The artisan command to run (e.g. 'migrate', 'route:list', 'make:model Foo')",
  }),
});
const SchemaParams = Type.Object({
  action: Type.Union([Type.Literal("tables"), Type.Literal("columns")], {
    description: "Whether to list all tables or show columns of a specific table",
  }),
  table: Type.Optional(Type.String({ description: "Table name (required when action is 'columns')" })),
});
const RouteListParams = Type.Object({
  name: Type.Optional(Type.String({ description: "Filter by route name (e.g. 'notes')" })),
  uri: Type.Optional(Type.String({ description: "Filter by URI pattern (e.g. '/notes')" })),
  method: Type.Optional(
    Type.Union([Type.Literal("GET"), Type.Literal("POST"), Type.Literal("PUT"), Type.Literal("DELETE")], {
      description: "Filter by HTTP method",
    }),
  ),
});
const CacheParams = Type.Object({
  action: Type.Union(
    [Type.Literal("clear"), Type.Literal("configCache"), Type.Literal("configClear"),
     Type.Literal("routeCache"), Type.Literal("routeClear"), Type.Literal("viewClear")],
    { description: "The cache operation to perform" },
  ),
});
const ConfigGetParams = Type.Object({
  key: Type.String({ description: "The config key in dot notation (e.g. 'app.timezone')" }),
});
const LogParams = Type.Object({
  lines: Type.Optional(Type.Number({ description: "Number of recent lines to show (default: 100)" })),
});
const RunTestParams = Type.Object({
  filter: Type.Optional(Type.String({ description: "Test name or class filter (e.g. 'PostTest' or 'test_it_can_create_post')" })),
});
const MakeModelParams = Type.Object({
  name: Type.String({ description: "Model class name (e.g. 'Post', 'User')" }),
  migration: Type.Optional(Type.Boolean({ description: "Create migration file" })),
  factory: Type.Optional(Type.Boolean({ description: "Create factory class" })),
  seed: Type.Optional(Type.Boolean({ description: "Create seeder class" })),
});
const MakeControllerParams = Type.Object({
  name: Type.String({ description: "Controller name (e.g. 'PostController')" }),
  resource: Type.Optional(Type.Boolean({ description: "Generate resource controller with CRUD methods" })),
  model: Type.Optional(Type.String({ description: "Bind to a model for resource controller" })),
  api: Type.Optional(Type.Boolean({ description: "Generate API controller (excludes web methods)" })),
});
const MakeMigrationParams = Type.Object({
  name: Type.String({ description: "Migration name (e.g. 'create_posts_table')" }),
  table: Type.Optional(Type.String({ description: "Table name for create/update operations" })),
  create: Type.Optional(Type.Boolean({ description: "Create the table" })),
});
const CreateFeatureParams = Type.Object({
  entity: Type.String({ description: "Entity name (e.g. 'Post', 'Product')" }),
  fields: Type.Optional(Type.String({ description: "Comma-separated fields, e.g. 'title:string,body:text,likes:integer' (types: string/text/integer/boolean/foreignId/json/datetime)" })),
  views: Type.Optional(Type.Boolean({ description: "Generate Blade views (default: true)" })),
  api: Type.Optional(Type.Boolean({ description: "Generate API controller+route instead of web" })),
});
const CrudGeneratorParams = Type.Object({
  entity: Type.String({ description: "Entity name (e.g. 'Post', 'Product')" }),
  fields: Type.Optional(Type.String({ description: "Comma-separated fields, e.g. 'title:string,body:text'" })),
  table: Type.Optional(Type.String({ description: "Table name (default: pluralized entity)" })),
});
const ApiGeneratorParams = Type.Object({
  entity: Type.String({ description: "Entity name (e.g. 'Post', 'Product')" }),
  fields: Type.Optional(Type.String({ description: "Comma-separated fields, e.g. 'title:string,body:text'" })),
  auth: Type.Optional(Type.Boolean({ description: "Protect routes with auth:sanctum middleware (default: false)" })),
});
const DebugWorkflowParams = Type.Object({
  error: Type.String({ description: "The error message / stack trace to diagnose" }),
  file: Type.Optional(Type.String({ description: "Hint file path or class name (optional)" })),
});
const WorkflowStatusParams = Type.Object({
  action: Type.Union(
    [Type.Literal("list"), Type.Literal("get"), Type.Literal("rollback"), Type.Literal("resume")],
    { description: "Action to perform on workflow runs" },
  ),
  runId: Type.Optional(Type.String({ description: "Run id (required for get/rollback/resume)" })),
});
const ProjectContextParams = Type.Object({
  live: Type.Optional(Type.Boolean({ description: "Include live DB/routes lookups (slower, default: false)" })),
});
const ComposerAnalyzerParams = Type.Object({
  filter: Type.Optional(Type.String({ description: "Filter by package name (partial match, e.g. 'laravel', 'spatie')" })),
  dev: Type.Optional(Type.Boolean({ description: "Include dev dependencies (default: false)" })),
});

const TaskIdParams = Type.Object({
  taskId: Type.Optional(Type.String({ description: "Task ID; defaults to current task from .htask/state.json" })),
});
const TaskAdvanceParams = Type.Object({
  taskId: Type.Optional(Type.String({ description: "Task ID; defaults to current task from .htask/state.json" })),
  noPush: Type.Optional(Type.Boolean({ description: "Skip git push (default: false → pushes)" })),
});

// ── 注册 helper ──────────────────────────────────────────────────
interface ToolSpec<P extends TSchema> {
  name: string;
  label: string;
  description: string;
  snippet: string;
  params: P;
  needLaravel: boolean;
  run: (p: Static<P>, rt: LaravelRuntime, signal: AbortSignal | undefined, cwd: string) => string | Promise<string>;
}

export default function cortexLaravelExtension(pi: ExtensionAPI) {
  const state: { projectPath?: string; phpPath?: string; stats: ToolStats } = {
    stats: new ToolStats(),
  };

  const getRuntime = (cwd: string): LaravelRuntime => {
    const projectPath = state.projectPath ?? resolveProjectPath(cwd);
    const phpPath = state.phpPath ?? resolvePhpPath(projectPath);
    state.projectPath = projectPath;
    state.phpPath = phpPath;
    return { projectPath, phpPath };
  };

  const register = <P extends TSchema>(spec: ToolSpec<P>) => {
    pi.registerTool({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      promptSnippet: spec.snippet,
      parameters: spec.params,
      async execute(_toolCallId, params, signal, _onUpdate, ctx) {
        const rt = getRuntime(ctx.cwd);
        if (spec.needLaravel) requireLaravelProject(rt);
        const start = performance.now();
        try {
          const text = await spec.run(params, rt, signal, ctx.cwd);
          state.stats.record(spec.name, performance.now() - start);
          return { content: [{ type: "text", text }], details: {} };
        } catch (err) {
          state.stats.record(spec.name, performance.now() - start);
          throw err;
        }
      },
    });
  };

  // ── 通用域（无需 Laravel 守卫） ──
  register({
    name: "gitStatus", label: "Git Status", needLaravel: false, params: Empty,
    description: "Show a git status summary (branch, staged and unstaged changes).",
    snippet: "gitStatus: git status summary (branch, staged/unstaged changes)",
    run: (_p, _rt, _sig, cwd) => executeGitStatus(cwd),
  });
  register({
    name: "fileSearch", label: "File Search", needLaravel: false, params: FileSearchParams,
    description: "Search for files by glob pattern, excluding .git, node_modules and vendor.",
    snippet: "fileSearch: search files by glob (excl. .git/node_modules/vendor)",
    run: (p, _rt, _sig, cwd) => executeFileSearch(p, cwd),
  });
  register({
    name: "projectTree", label: "Project Tree", needLaravel: false, params: Empty,
    description: "Show a two-level directory tree of the project, excluding .git, node_modules and vendor.",
    snippet: "projectTree: two-level directory tree",
    run: (_p, _rt, _sig, cwd) => executeProjectTree(cwd),
  });
  register({
    name: "listRoles", label: "List Roles", needLaravel: false, params: Empty,
    description: "List the roles available in this project (explorer / engineer / maintainer) and the tools each role owns.",
    snippet: "listRoles: list project roles and their tool ownership",
    run: () => executeListRoles(),
  });
  register({
    name: "toolStats", label: "Tool Stats", needLaravel: false, params: ToolStatsParams,
    description: "Return call statistics for cortex tools (calls / avg duration / last called). Pass reset=true to clear first.",
    snippet: "toolStats: cortex tool call statistics",
    run: (p) => {
      if (p.reset === true) state.stats.reset();
      return JSON.stringify(state.stats.report(), null, 2);
    },
  });

  // ── Laravel 域：第一批（核心 5 个） ──
  register({
    name: "artisan", label: "Artisan", needLaravel: true, params: ArtisanParams,
    description:
      "Run a whitelisted Laravel artisan command (make:*, migrate*, route:list, cache/config/view ops, test, env). Returns stdout and stderr. Shell metacharacters and --force are rejected.",
    snippet: "artisan: run whitelisted Laravel artisan commands",
    run: (p, rt, sig) => executeArtisan(p, rt, sig),
  });
  register({
    name: "migrateStatus", label: "Migration Status", needLaravel: true, params: Empty,
    description: "Show the status of Laravel migrations. Lists which migrations have been run and which are pending.",
    snippet: "migrateStatus: Laravel migration run/pending status",
    run: (_p, rt, sig) => executeMigrateStatus(rt, sig),
  });
  register({
    name: "schema", label: "DB Schema", needLaravel: true, params: SchemaParams,
    description:
      "Inspect the Laravel database schema: list all tables, or show column details (name, type, nullability, default) for a specific table.",
    snippet: "schema: list Laravel DB tables or inspect columns",
    run: (p, rt, sig) => executeSchema(p, rt, sig),
  });
  register({
    name: "model", label: "Eloquent Models", needLaravel: true, params: Empty,
    description: "List Eloquent models in the Laravel application by scanning app/Models and verifying they extend Model.",
    snippet: "model: list Eloquent models in app/Models",
    run: (_p, rt, sig) => executeModel(rt, sig),
  });
  register({
    name: "routeList", label: "Route List", needLaravel: true, params: RouteListParams,
    description: "List Laravel routes with optional filtering by route name, URI pattern, or HTTP method.",
    snippet: "routeList: list/filter Laravel routes",
    run: (p, rt, sig) => executeRouteList(p as RouteFilters, rt, sig),
  });

  // ── Laravel 域：第二批（环境/缓存/配置/日志/测试/生成器/分析器） ──
  register({
    name: "envInfo", label: "Env Info", needLaravel: true, params: Empty,
    description: "Show Laravel environment info: APP_ENV, APP_DEBUG, and database connection status.",
    snippet: "envInfo: Laravel APP_ENV/APP_DEBUG/database connection status",
    run: (_p, rt, sig) => executeEnvInfo(rt, sig),
  });
  register({
    name: "envInfoSafe", label: "Env Info (Redacted)", needLaravel: true, params: Empty,
    description: "Show the Laravel .env file with sensitive values (keys, passwords, secrets, tokens) redacted.",
    snippet: "envInfoSafe: .env contents with secrets redacted",
    run: (_p, rt) => executeEnvInfoSafe(rt.projectPath),
  });
  register({
    name: "cache", label: "Cache Ops", needLaravel: true, params: CacheParams,
    description: "Manage Laravel caches: clear all caches, or cache config/routes for performance.",
    snippet: "cache: clear/config-cache/route/view Laravel caches",
    run: (p, rt, sig) => executeCache(p, rt, sig),
  });
  register({
    name: "configGet", label: "Config Get", needLaravel: true, params: ConfigGetParams,
    description: "Get a Laravel config value by key (e.g. 'app.name', 'database.default', 'mail.default').",
    snippet: "configGet: read Laravel config value by dot-notated key",
    run: (p, rt, sig) => executeConfigGet(p, rt, sig),
  });
  register({
    name: "log", label: "Laravel Log", needLaravel: true, params: LogParams,
    description: "View recent entries from the Laravel log file (storage/logs/laravel.log).",
    snippet: "log: recent Laravel log entries (tail)",
    run: (p, rt, sig) => executeLog(p, rt, sig),
  });
  register({
    name: "runTest", label: "Run Tests", needLaravel: true, params: RunTestParams,
    description: "Run PHPUnit tests with optional name/class filter.",
    snippet: "runTest: run PHPUnit tests (optional filter)",
    run: (p, rt, sig) => executeRunTest(p, rt, sig),
  });
  register({
    name: "makeModel", label: "Make Model", needLaravel: true, params: MakeModelParams,
    description: "Create a new Eloquent model class, optionally with migration/factory/seeder.",
    snippet: "makeModel: scaffold Eloquent model (+migration/factory/seeder)",
    run: (p, rt, sig) => executeMakeModel(p, rt, sig),
  });
  register({
    name: "makeController", label: "Make Controller", needLaravel: true, params: MakeControllerParams,
    description: "Create a new controller class, optionally resource/API controller bound to a model.",
    snippet: "makeController: scaffold controller (plain/resource/API)",
    run: (p, rt, sig) => executeMakeController(p, rt, sig),
  });
  register({
    name: "makeMigration", label: "Make Migration", needLaravel: true, params: MakeMigrationParams,
    description: "Create a new migration file, optionally for a table (create or alter).",
    snippet: "makeMigration: scaffold migration file",
    run: (p, rt, sig) => executeMakeMigration(p, rt, sig),
  });
  register({
    name: "migrationAnalyzer", label: "Migration Analyzer", needLaravel: true, params: Empty,
    description: "Parse Laravel migration files and extract the inferred schema (tables, columns, types, foreign keys, timestamps).",
    snippet: "migrationAnalyzer: parse migrations into schema (no DB needed)",
    run: (_p, rt) => executeMigrationAnalyzer(rt.projectPath),
  });
  register({
    name: "composerAnalyzer", label: "Composer Analyzer", needLaravel: true, params: ComposerAnalyzerParams,
    description: "List Laravel project dependencies from composer.json and composer.lock, with filter and dev-dependency options.",
    snippet: "composerAnalyzer: project dependencies from composer.lock",
    run: (p, rt) => executeComposerAnalyzer(p, rt.projectPath),
  });
  register({
    name: "frontendScanner", label: "Frontend Scanner", needLaravel: true, params: Empty,
    description: "Scan Laravel frontend structure: views, JS, CSS files, and detect framework (blade/vue/react/livewire/tailwind/vite).",
    snippet: "frontendScanner: views/js/css structure + framework detection",
    run: (_p, rt) => executeFrontendScanner(rt.projectPath),
  });

  // ── 工作流 + 上下文批（Laravel） ──
  // 注：intentPlanner（源项目 LLM 意图→计划工具）不迁移——pi 本身就是 LLM，
  // 自然语言请求→执行计划可由 agent 直接完成，该工具与 pi 的 agent 循环重复。
  register({
    name: "crudGenerator", label: "CRUD Generator", needLaravel: true, params: CrudGeneratorParams,
    description:
      "Generate a full CRUD stack for an entity: migration + model + resource controller + form request + route + feature test. Returns step results with runId.",
    snippet: "crudGenerator: scaffold full CRUD (migration/model/controller/request/route/test)",
    run: (p, rt) => executeCrudGenerator(p, rt),
  });
  register({
    name: "createFeature", label: "Feature Generator", needLaravel: true, params: CreateFeatureParams,
    description:
      "Generate a full feature with Blade views: migration + model + controller + form request + route + views + test. Set api=true for API-style without views.",
    snippet: "createFeature: scaffold feature with Blade views (or API variant)",
    run: (p, rt) => executeCreateFeature(p, rt),
  });
  register({
    name: "apiGenerator", label: "API Generator", needLaravel: true, params: ApiGeneratorParams,
    description:
      "Generate a REST API stack: migration + model + API controller + form request + apiResource route + test. Optionally auth:sanctum protected.",
    snippet: "apiGenerator: scaffold REST API (migration/model/apiController/apiRoute/test)",
    run: (p, rt) => executeApiGenerator(p, rt),
  });
  register({
    name: "debugWorkflow", label: "Debug Workflow", needLaravel: true, params: DebugWorkflowParams,
    description:
      "Diagnose a Laravel error: locate the offending file, read code context, match known error patterns (SQLSTATE/class not found/method missing/CSRF/view missing), and produce fix suggestions.",
    snippet: "debugWorkflow: locate + diagnose + suggest fixes for a Laravel error",
    run: (p, rt) => executeDebugWorkflow(p, rt),
  });
  register({
    name: "workflowStatus", label: "Workflow Status", needLaravel: true, params: WorkflowStatusParams,
    description:
      "List/inspect/rollback/resume workflow runs recorded by the generators (stored in .mcp/runs).",
    snippet: "workflowStatus: list/get/rollback/resume generator runs",
    run: (p, rt) => executeWorkflowStatus(p, rt),
  });
  register({
    name: "projectContext", label: "Project Context", needLaravel: true, params: ProjectContextParams,
    description:
      "Aggregate a project overview: composer deps, migration-inferred tables, model count, frontend frameworks. Set live=true to include live DB tables and route count.",
    snippet: "projectContext: aggregate project overview (deps/tables/models/frontend)",
    run: (p, rt) => JSON.stringify(buildProjectContext(rt, p.live === true), null, 2),
  });
  register({
    name: "contextSource", label: "Context Source", needLaravel: true, params: Empty,
    description:
      "Explain where each piece of project context comes from (static file parse vs live command) and how fresh it is.",
    snippet: "contextSource: provenance of project context modules",
    run: (_p, rt) => {
      const ctx = buildProjectContext(rt, true);
      const sources = [
        { module: "composer", source: "composer.json + composer.lock（静态解析）", fresh: "随文件变化", cache: false },
        { module: "migrations", source: "database/migrations/*.php 正则解析（无 DB）", fresh: "随文件变化", cache: false },
        { module: "models", source: "artisan tinker 扫描 app/Models（实时）", fresh: "每次调用", cache: false },
        { module: "frontend", source: "resources/ 扫描 + package.json 标记匹配", fresh: "随文件变化", cache: false },
        { module: "routes", source: "artisan route:list --json（实时）", fresh: ctx.routes?.count != null ? "live" : "不可用", cache: false },
        { module: "database", source: "artisan tinker Schema::getTables（实时）", fresh: ctx.database?.tables != null ? "live" : "不可用(DB 未连接)", cache: false },
      ];
      return JSON.stringify(sources, null, 2);
    },
  });

  // ── 编排域（通用，无需 Laravel 守卫；状态存储兼容 .htask） ──
  register({
    name: "taskStatus", label: "Task Status", needLaravel: false, params: Empty,
    description:
      "List all orchestration tasks (id/title/status/state/next step/dwell time/stale) as an aligned table; returns a hint when .htask is absent or empty.",
    snippet: "taskStatus: list .htask orchestration tasks with triage state",
    run: (_p, rt) => taskStatus(rt),
  });
  register({
    name: "taskMetrics", label: "Task Metrics", needLaravel: false, params: Empty,
    description:
      "Output orchestration metrics report (TTV table + wait ratio + bottleneck ranking); marks tasks missing data with ⚠️.",
    snippet: "taskMetrics: TTV / wait-ratio / bottleneck metrics for tasks",
    run: (_p, rt) => taskMetrics(rt),
  });
  register({
    name: "policyGet", label: "Approval Policy", needLaravel: false, params: Empty,
    description:
      "Show the approval policy: source (default/file) + high/low-risk rules + approval.yaml path.",
    snippet: "policyGet: approval policy source and high/low-risk rules",
    run: (_p, rt) => policyGet(rt),
  });
  register({
    name: "taskAccept", label: "Accept Task", needLaravel: false, params: TaskIdParams,
    description:
      "Accept the current/target task: VERIFYING + all verify passed → ACCEPTED (by=human); rejects with a clear error otherwise.",
    snippet: "taskAccept: human accept of VERIFYING task (→ ACCEPTED)",
    run: (p, rt) => taskAccept(p, rt),
  });
  register({
    name: "taskAdvance", label: "Advance Task", needLaravel: false, params: TaskAdvanceParams,
    description:
      "Auto-advance the task: MERGED no-op; VERIFYING with failed verify → BLOCKED error; human approval → WAITING_HUMAN (no advance); auto/no-plan → ACCEPTED → merge (git add/commit, push unless noPush 或 CORTEX_CONFIRM_OFF=1 仅限脚本)。",
    snippet: "taskAdvance: auto-advance task through to merge (git commit + push)",
    run: (p, rt) => taskAdvance(p, rt),
  });

  // ── 写操作确认闸门：taskAdvance/taskAccept/workflowStatus(resume·rollback) 执行前弹窗 ──
  registerGate(pi);

  // ── 生命周期管理 ──
  pi.on("session_start", (_event, ctx) => {
    state.projectPath = resolveProjectPath(ctx.cwd);
    state.phpPath = undefined;
    const laravel = isLaravelProject(state.projectPath);
    const count = 34; // 5 generic + 24 laravel + 5 orchestration
    ctx.ui.notify(
      laravel
        ? `cortex-laravel: ${count} tools active → ${state.projectPath}`
        : `cortex-laravel: ${state.projectPath} is not a Laravel project — generic tools active, Laravel tools guard. Set CORTEX_PROJECT_PATH/LARAVEL_PROJECT_PATH to enable.`,
      laravel ? "info" : "warn",
    );
  });

  pi.on("session_shutdown", () => {
    state.projectPath = undefined;
    state.phpPath = undefined;
  });
}