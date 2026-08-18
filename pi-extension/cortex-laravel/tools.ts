/**
 * cortex-laravel 工具实现 — 从 cortex-agent-runtime 移植（artisan / schema / model / migrateStatus / routeList）。
 * 差异点：MCP 的 handler(args) → pi 的事件型 execute；错误由 throw 表达（pi 会标记为 isError）。
 */
import type { LaravelRuntime } from "./runtime";
import { isLaravelProject, runArtisan, runTinker } from "./runtime";
import { defaultPolicy, validateArguments } from "./policy";

const ALLOWED_ARTISAN_COMMANDS = defaultPolicy.getAllowedCommands();

export function requireLaravelProject(rt: LaravelRuntime): void {
  if (!isLaravelProject(rt.projectPath)) {
    throw new Error(
      `${rt.projectPath} is not a Laravel project (composer.json + artisan required). ` +
        "Set CORTEX_PROJECT_PATH/LARAVEL_PROJECT_PATH to a Laravel app, or open pi in one.",
    );
  }
}

// ---- artisan ----
export function executeArtisan(
  params: { command: string },
  rt: LaravelRuntime,
  signal?: AbortSignal,
) {
  const command = String(params.command ?? "").trim();
  if (!command) {
    throw new Error("'command' argument is required");
  }

  const decision = defaultPolicy.evaluate(command);
  if (!decision.allowed) {
    throw new Error(
      `command '${command.split(/\s+/)[0]}' is not allowed. Allowed commands: ${ALLOWED_ARTISAN_COMMANDS.join(", ")}`,
    );
  }

  const argCheck = validateArguments(command);
  if (!argCheck.allowed) {
    throw new Error(`command rejected: ${argCheck.reason}`);
  }

  return runArtisan(command, rt, signal);
}

// ---- migrateStatus ----
export function executeMigrateStatus(rt: LaravelRuntime, signal?: AbortSignal) {
  return runArtisan("migrate:status", rt, signal);
}

// ---- schema ----
const TABLES_SCRIPT = `
  $tables = \\Schema::getTables();
  foreach ($tables as $t) {
    echo (is_array($t) ? ($t['name'] ?? $t['schema'] . '.' . $t['name']) : $t) . PHP_EOL;
  }
`.trim();

export function scanTables(rt: LaravelRuntime, signal?: AbortSignal): string[] {
  const output = runTinker(TABLES_SCRIPT, rt, signal);
  return output
    .split("\n")
    .map((s) => s.trim())
    .filter((l) => l.length > 0 && !l.includes(" "));
}

export function executeSchema(
  params: { action?: string; table?: string },
  rt: LaravelRuntime,
  signal?: AbortSignal,
) {
  const action = String(params.action ?? "");

  if (action === "tables") {
    return scanTables(rt, signal).join("\n") || "(no tables)";
  }

  if (action === "columns") {
    const table = String(params.table ?? "");
    if (!table) {
      throw new Error("'table' argument is required when action is 'columns'");
    }
    const escaped = table.replace(/'/g, "\\'");
    const script = `
      $columns = \\Schema::getColumns('${escaped}');
      if (empty($columns)) {
        echo "Table '${escaped}' not found or has no columns.";
      } else {
        foreach ($columns as $col) {
          $type = $col['type_name'] ?? $col['type'] ?? 'unknown';
          $nullable = ($col['nullable'] ?? false) ? 'NULL' : 'NOT NULL';
          $default = isset($col['default']) ? 'DEFAULT ' . $col['default'] : '';
          echo $col['name'] . ' | ' . $type . ' | ' . $nullable . ($default ? ' | ' . $default : '') . PHP_EOL;
        }
      }
    `.trim();
    return runTinker(script, rt, signal);
  }

  throw new Error(`unknown action '${action}'. Valid actions: tables, columns`);
}

// ---- model ----
const MODEL_SCAN_SCRIPT = `
  $dir = app_path('Models');
  if (!is_dir($dir)) {
    return;
  }
  $files = glob($dir . '/*.php');
  $models = [];
  foreach ($files as $file) {
    $class = 'App\\\\Models\\\\' . basename($file, '.php');
    if (class_exists($class) && is_subclass_of($class, \\Illuminate\\Database\\Eloquent\\Model::class)) {
      $models[] = $class;
    }
  }
  if (!empty($models)) {
    echo implode(PHP_EOL, $models);
  }
`.trim();

export function scanModels(rt: LaravelRuntime, signal?: AbortSignal): string[] {
  const output = runTinker(MODEL_SCAN_SCRIPT, rt, signal);
  return output
    .split("\n")
    .map((s) => s.trim())
    .filter((l) => l.length > 0 && !l.includes(" "));
}

export function executeModel(rt: LaravelRuntime, signal?: AbortSignal): string {
  const models = scanModels(rt, signal);
  if (models.length === 0) {
    return "No Eloquent models found";
  }
  return models.join("\n");
}

// ---- routeList ----
export interface RouteEntry {
  domain: string | null;
  method: string;
  uri: string;
  name: string | null;
  action: string;
  middleware: string[];
}

export interface RouteFilters {
  name?: string | null;
  uri?: string | null;
  method?: string | null;
}

export function filterRoutes(routes: RouteEntry[], filters: RouteFilters): RouteEntry[] {
  const nameFilter = filters.name ? String(filters.name).toLowerCase() : null;
  const uriFilter = filters.uri ? String(filters.uri).toLowerCase() : null;
  const methodFilter = filters.method ? String(filters.method).toUpperCase() : null;

  return routes.filter((r) => {
    if (nameFilter && (!r.name || !r.name.toLowerCase().includes(nameFilter))) return false;
    if (uriFilter && !r.uri.toLowerCase().includes(uriFilter)) return false;
    if (methodFilter && !r.method.toUpperCase().includes(methodFilter)) return false;
    return true;
  });
}

export function formatRouteList(routes: RouteEntry[]): string {
  if (routes.length === 0) {
    return "No routes matched the filters.";
  }

  const lines = routes.map((r) => {
    const method = r.method.includes("|") ? r.method : r.method.padEnd(8);
    const name = r.name ?? "(unnamed)";
    return `${method}  ${r.uri}  ${name}  ${r.action}`;
  });

  const header = "METHOD     URI                                                   NAME                             ACTION";
  const separator = "─".repeat(header.length);
  return [header, separator, ...lines].join("\n");
}

export function collectRoutes(rt: LaravelRuntime, signal?: AbortSignal): RouteEntry[] {
  const output = runArtisan("route:list --json", rt, signal);
  const parsed = JSON.parse(output) as unknown;
  if (!Array.isArray(parsed)) {
    if (typeof output === "string" && output.trim() !== "" && !output.trim().startsWith("[")) {
      throw new Error(`route:list failed:\n${output}`);
    }
    throw new Error("Unexpected route list format: expected an array.");
  }
  return parsed as RouteEntry[];
}

export function executeRouteList(
  params: { name?: string; uri?: string; method?: string },
  rt: LaravelRuntime,
  signal?: AbortSignal,
): string {
  const routes = collectRoutes(rt, signal);
  const filtered = filterRoutes(routes, {
    name: params.name,
    uri: params.uri,
    method: params.method,
  });
  return formatRouteList(filtered);
}