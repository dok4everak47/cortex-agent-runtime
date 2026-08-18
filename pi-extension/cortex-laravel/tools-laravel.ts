/**
 * cortex-laravel 第二批 Laravel 工具（迁移自 src/domains/laravel/tools/）：
 * envInfo / envInfoSafe / cache / configGet / log / runTest
 * makeModel / makeController / makeMigration
 * migrationAnalyzer / composerAnalyzer / frontendScanner
 * 签名约定：(params, rt) => string，错误以 throw 表达；纯文件解析工具只接收 projectPath。
 */
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { LaravelRuntime } from "./runtime";
import { runArtisan, runCommand, runTinker } from "./runtime";
import { redactText } from "./redactor";

// ── envInfo（迁移自 tools/env-info.ts） ──────────────────────────
export function executeEnvInfo(rt: LaravelRuntime, signal?: AbortSignal): string {
  const lines: string[] = [];
  const env = runArtisan("env", rt, signal);
  lines.push(`Environment: ${env || "failed to read"}`);

  const debug = runTinker(`echo config('app.debug') ? 'true' : 'false'`, rt, signal);
  lines.push(`Debug: ${debug || "failed to read"}`);

  const dbCheck = runTinker(
    `try { \\DB::connection()->getPdo(); echo 'OK'; } catch (\\Exception $e) { echo 'FAIL: ' . $e->getMessage(); }`,
    rt,
    signal,
  );
  lines.push(`Database: ${dbCheck || "failed to check"}`);
  return lines.join("\n");
}

// ── envInfoSafe（迁移自 tools/env-info-safe.ts） ────────────────
export function executeEnvInfoSafe(projectPath: string): string {
  const envPath = join(projectPath, ".env");
  if (!existsSync(envPath)) {
    throw new Error(`.env file not found at ${envPath}`);
  }
  const content = readFileSync(envPath, "utf-8");
  return redactText(content);
}

// ── cache（迁移自 tools/cache.ts） ───────────────────────────────
const CACHE_ACTIONS: Record<string, string> = {
  clear: "cache:clear",
  configCache: "config:cache",
  configClear: "config:clear",
  routeCache: "route:cache",
  routeClear: "route:clear",
  viewClear: "view:clear",
};

export function executeCache(args: { action?: string }, rt: LaravelRuntime, signal?: AbortSignal): string {
  const action = String(args.action ?? "");
  const command = CACHE_ACTIONS[action];
  if (!command) {
    throw new Error(`unknown action '${action}'. Valid actions: ${Object.keys(CACHE_ACTIONS).join(", ")}`);
  }
  return runArtisan(command, rt, signal) || `${command} executed successfully`;
}

// ── configGet（迁移自 tools/config-get.ts + Laravel 11 兼容 fallback） ──
// Laravel 11 移除了 `config:get` 命令，输出会包含 'Command "config:get" is not defined'。
// 检测到该情况时回退到 tinker 读取，保证 Laravel 10/11/12 全兼容。
export function executeConfigGet(args: { key?: string }, rt: LaravelRuntime, signal?: AbortSignal): string {
  const key = String(args.key ?? "");
  if (!key) {
    throw new Error("'key' argument is required");
  }
  const out = runArtisan(`config:get ${key}`, rt, signal);
  if (!out || /Command \"\S+\" is not defined/.test(out)) {
    const tinkerOut = runTinker(`echo config('${key.replace(/'/g, "\\'")}') ?? '(null)'`, rt, signal);
    return tinkerOut || "(empty)";
  }
  return out.trim() || "(empty)";
}

// ── log（迁移自 tools/log.ts） ───────────────────────────────────
export function executeLog(args: { lines?: number }, rt: LaravelRuntime, signal?: AbortSignal): string {
  const count = typeof args.lines === "number" ? args.lines : 100;
  return runCommand(`tail -n ${count} storage/logs/laravel.log`, rt.projectPath, signal) || "(log file is empty)";
}

// ── runTest（迁移自 tools/run-test.ts） ──────────────────────────
export function executeRunTest(args: { filter?: string }, rt: LaravelRuntime, signal?: AbortSignal): string {
  const filter = args.filter ? String(args.filter).trim() : "";
  const command = filter ? `test --filter ${filter}` : "test";
  return runArtisan(command, rt, signal);
}

// ── makeModel（迁移自 tools/make-model.ts） ──────────────────────
function buildModelFlags(args: { migration?: boolean; factory?: boolean; seed?: boolean }): string {
  const flags: string[] = [];
  if (args.migration) flags.push("-m");
  if (args.factory) flags.push("-f");
  if (args.seed) flags.push("-s");
  return flags.join("");
}

export function executeMakeModel(
  args: { name?: string; migration?: boolean; factory?: boolean; seed?: boolean },
  rt: LaravelRuntime,
  signal?: AbortSignal,
): string {
  const name = String(args.name ?? "").trim();
  if (!name) {
    throw new Error("'name' argument is required");
  }
  const flags = buildModelFlags(args);
  const command = `make:model ${name}${flags ? " " + flags : ""}`;
  return runArtisan(command, rt, signal) || "Model created successfully.";
}

// ── makeController（迁移自 tools/make-controller.ts） ────────────
function buildControllerFlags(args: { resource?: boolean; model?: string; api?: boolean }): string[] {
  const flags: string[] = [];
  if (args.resource) {
    if (args.model) {
      flags.push(`--model=${args.model}`);
    }
    if (args.api) {
      flags.push("--api");
    } else {
      flags.push("--resource");
    }
  }
  return flags;
}

export function executeMakeController(
  args: { name?: string; resource?: boolean; model?: string; api?: boolean },
  rt: LaravelRuntime,
  signal?: AbortSignal,
): string {
  const name = String(args.name ?? "").trim();
  if (!name) {
    throw new Error("'name' argument is required");
  }
  const flags = buildControllerFlags(args);
  const command = `make:controller ${name}${flags.length ? " " + flags.join(" ") : ""}`;
  return runArtisan(command, rt, signal) || "Controller created successfully.";
}

// ── makeMigration（迁移自 tools/make-migration.ts） ──────────────
function buildMigrationFlags(args: { table?: string; create?: boolean }): string[] {
  const flags: string[] = [];
  if (args.table) {
    flags.push(`--table=${args.table}`);
  }
  if (args.create) {
    flags.push("--create");
  }
  return flags;
}

export function executeMakeMigration(
  args: { name?: string; table?: string; create?: boolean },
  rt: LaravelRuntime,
  signal?: AbortSignal,
): string {
  const name = String(args.name ?? "").trim();
  if (!name) {
    throw new Error("'name' argument is required");
  }
  const flags = buildMigrationFlags(args);
  const command = `make:migration ${name}${flags.length ? " " + flags.join(" ") : ""}`;
  return runArtisan(command, rt, signal) || "Migration created successfully.";
}

// ── migrationAnalyzer（迁移自 tools/migration-analyzer.ts，纯文件解析） ──
interface Column {
  name: string;
  type: string;
  extras?: string;
}

interface TableInfo {
  table: string;
  columns: Column[];
  foreignKeys: { column: string; references: string }[];
  hasTimestamps: boolean;
}

const COLUMN_PATTERN = /\$table->(\w+)\(['"]([\w_]+)['"]\)/;
const FOREIGN_ID_PATTERN = /\$table->foreignId\(['"]([\w_]+)['"]\)->constrained\(\)/;
const TIMESTAMPS_PATTERN = /\$table->timestamps\(\)/;
const CREATE_TABLE_PATTERN = /Schema::create\(['"]([\w_]+)['"]/;

const COLUMN_TYPES = [
  "string", "text", "integer", "bigIncrements", "boolean", "datetime", "timestamp",
  "float", "json", "bigInteger", "mediumInteger", "smallInteger", "tinyInteger",
  "unsignedBigInteger", "unsignedInteger", "decimal", "double", "char", "longText",
  "mediumText", "binary", "uuid", "guid", "ipAddress", "macAddress", "date",
  "dateTimeTz", "time", "timeTz", "timestampTz", "enum", "set", "jsonb",
  "nullableTimestamps", "rememberToken", "softDeletes", "softDeletesTz", "year",
  "morphs", "nullableMorphs", "uuidMorphs",
];

const NON_COLUMN_TYPES = ["foreignId"];

export function parseColumn(line: string): Column | null {
  const match = line.match(COLUMN_PATTERN);
  if (!match) return null;

  const type = match[1];
  const name = match[2];

  if (NON_COLUMN_TYPES.includes(type)) return null;
  if (!COLUMN_TYPES.includes(type)) return null;

  const extras: string[] = [];
  if (line.includes("->nullable()")) extras.push("nullable");
  if (line.includes("->unique()")) extras.push("unique");
  if (line.includes("->default(")) {
    const dflt = line.match(/->default\(([^)]+)\)/);
    if (dflt) extras.push(`default: ${dflt[1]}`);
  }
  if (line.includes("->unsigned()")) extras.push("unsigned");

  if (extras.length > 0) {
    return { name, type, extras: extras.join(", ") };
  }
  return { name, type };
}

export function parseForeignId(line: string): { column: string; references: string } | null {
  const match = line.match(FOREIGN_ID_PATTERN);
  if (!match) return null;
  return { column: match[1], references: `${match[1].replace(/_id$/, "")}.id` };
}

export function analyzeMigrations(migrationsDir: string): TableInfo[] {
  if (!existsSync(migrationsDir)) return [];

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".php"))
    .sort();

  const tableMap = new Map<string, TableInfo>();

  for (const file of files) {
    const content = readFileSync(join(migrationsDir, file), "utf-8");

    let match: RegExpExecArray | null;
    const createRegex = new RegExp(CREATE_TABLE_PATTERN.source, "g");

    while ((match = createRegex.exec(content)) !== null) {
      const tableName = match[1];
      if (!tableMap.has(tableName)) {
        tableMap.set(tableName, { table: tableName, columns: [], foreignKeys: [], hasTimestamps: false });
      }

      const info = tableMap.get(tableName)!;

      const openParenIdx = content.indexOf("(", match.index);
      let depth = 0;
      let endIdx = openParenIdx;
      for (let i = openParenIdx; i < content.length; i++) {
        if (content[i] === "(") depth++;
        if (content[i] === ")") depth--;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }

      const block = content.substring(match.index, endIdx);
      const lines = block.split("\n");

      for (const line of lines) {
        const trimmed = line.trim();
        if (TIMESTAMPS_PATTERN.test(trimmed)) {
          info.hasTimestamps = true;
          continue;
        }
        const fk = parseForeignId(trimmed);
        if (fk) {
          info.foreignKeys.push(fk);
          continue;
        }
        const col = parseColumn(trimmed);
        if (col) {
          info.columns.push(col);
        }
      }
    }
  }

  return Array.from(tableMap.values());
}

function formatTables(tables: TableInfo[]): string {
  if (tables.length === 0) {
    return "No migration files found or no tables detected.";
  }

  const parts: string[] = ["Tables inferred from migrations:"];
  for (const table of tables) {
    parts.push(`  ${table.table}:`);
    for (const col of table.columns) {
      const extra = col.extras ? ` (${col.extras})` : "";
      parts.push(`    ${col.name}: ${col.type}${extra}`);
    }
    for (const fk of table.foreignKeys) {
      parts.push(`    ${fk.column} → ${fk.references}`);
    }
    if (table.hasTimestamps) {
      parts.push("    timestamps");
    }
  }
  return parts.join("\n");
}

export function executeMigrationAnalyzer(projectPath: string): string {
  const migrationsDir = join(projectPath, "database", "migrations");
  if (!existsSync(migrationsDir)) {
    throw new Error("database/migrations directory not found.");
  }
  return formatTables(analyzeMigrations(migrationsDir));
}

// ── composerAnalyzer（迁移自 tools/composer-analyzer.ts，纯文件解析） ──
interface ComposerPackage {
  name: string;
  version: string;
  type: "production" | "dev";
}

function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildVersionMap(lockPath: string): Map<string, string> {
  const versionMap = new Map<string, string>();
  const lock = readJson(lockPath);
  if (!lock) return versionMap;

  const packages = (lock.packages as Array<{ name: string; version: string }>) ?? [];
  for (const pkg of packages) {
    versionMap.set(pkg.name, pkg.version);
  }

  const packagesDev = (lock["packages-dev"] as Array<{ name: string; version: string }>) ?? [];
  for (const pkg of packagesDev) {
    if (!versionMap.has(pkg.name)) {
      versionMap.set(pkg.name, pkg.version);
    }
  }

  return versionMap;
}

function extractDeps(
  deps: Record<string, string> | undefined,
  type: "production" | "dev",
  versionMap: Map<string, string>,
): ComposerPackage[] {
  if (!deps) return [];
  return Object.entries(deps)
    .filter(([name]) => name !== "php")
    .map(([name, constraint]) => ({
      name,
      version:
        versionMap.get(name) ?? constraint.replace(/^[\^~>=< ]*/, ""),
      type,
    }));
}

export function analyzeComposer(
  projectPath: string,
  args: { filter?: string; dev?: boolean },
): { packages: ComposerPackage[]; productionCount: number; devCount: number } {
  const composerPath = join(projectPath, "composer.json");
  const lockPath = join(projectPath, "composer.lock");

  const json = readJson(composerPath);
  if (!json) {
    return { packages: [], productionCount: 0, devCount: 0 };
  }

  const versionMap = buildVersionMap(lockPath);
  const require = json.require as Record<string, string> | undefined;
  const requireDev = json["require-dev"] as Record<string, string> | undefined;

  let packages: ComposerPackage[] = [...extractDeps(require, "production", versionMap)];
  if (args.dev) {
    packages.push(...extractDeps(requireDev, "dev", versionMap));
  }

  if (args.filter) {
    const filter = args.filter.toLowerCase();
    packages = packages.filter((p) => p.name.toLowerCase().includes(filter));
  }

  packages.sort((a, b) => a.name.localeCompare(b.name));

  const productionCount = packages.filter((p) => p.type === "production").length;
  const devCount = packages.filter((p) => p.type === "dev").length;

  return { packages, productionCount, devCount };
}

function formatPackageList(packages: ComposerPackage[], title: string): string[] {
  if (packages.length === 0) return [`${title} (0):`, `  (none)`];
  const lines: string[] = [`${title} (${packages.length}):`];
  for (const pkg of packages) {
    lines.push(`  ${pkg.name.padEnd(40)}${pkg.version}`);
  }
  return lines;
}

export function executeComposerAnalyzer(
  args: { filter?: string; dev?: boolean },
  projectPath: string,
): string {
  const { packages, productionCount, devCount } = analyzeComposer(projectPath, {
    filter: args.filter,
    dev: Boolean(args.dev),
  });

  const prodPkgs = packages.filter((p) => p.type === "production");
  const devPkgs = packages.filter((p) => p.type === "dev");

  return [
    ...formatPackageList(prodPkgs, "Production dependencies"),
    "",
    ...formatPackageList(devPkgs, "Dev dependencies"),
    "",
    `Summary: ${productionCount} production / ${devCount} dev / ${packages.length} total`,
  ].join("\n");
}

// ── frontendScanner（迁移自 tools/frontend-scanner.ts，纯文件扫描） ──
interface FileTree {
  [key: string]: FileTree | true;
}

function buildTree(dir: string, baseDir: string): FileTree | null {
  if (!existsSync(dir)) return null;

  const tree: FileTree = {};
  const entries = readdirSync(dir).sort();

  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      const subTree = buildTree(fullPath, baseDir);
      if (subTree !== null && Object.keys(subTree).length > 0) {
        tree[entry] = subTree;
      }
    } else {
      tree[entry] = true;
    }
  }

  return tree;
}

function formatTree(tree: FileTree, indent: string = ""): string[] {
  const lines: string[] = [];
  const entries = Object.keys(tree);

  for (const entry of entries) {
    const value = tree[entry];
    if (value === true) {
      lines.push(`${indent}${entry}`);
    } else {
      lines.push(`${indent}${entry}/`);
      lines.push(...formatTree(value, indent + "  "));
    }
  }

  return lines;
}

function scanSection(resourcesPath: string, subDir: string, label: string): string[] {
  const dir = join(resourcesPath, subDir);
  const tree = buildTree(dir, resourcesPath);
  if (tree === null || Object.keys(tree).length === 0) {
    return [`${label}:`, `  (empty or not found)`];
  }
  return [`${label}:`, ...formatTree(tree, "  ")];
}

function findFiles(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        stack.push(full);
      } else if (entry.endsWith(ext)) {
        found.push(full);
      }
    }
  }
  return found;
}

const FRAMEWORK_MARKERS: Array<[string, string]> = [
  ["vue", "vue"],
  ["react", "react"],
  ["inertia", "@inertiajs"],
  ["livewire", "livewire"],
  ["alpine", "alpinejs"],
  ["tailwind", "tailwindcss"],
  ["vite", "vite"],
];

export function detectFrontend(projectPath: string): string[] {
  const detected: string[] = [];
  const resources = join(projectPath, "resources");

  if (findFiles(join(resources, "views"), ".blade.php").length > 0) {
    detected.push("blade");
  }

  const jsDir = join(resources, "js");
  if (existsSync(jsDir)) {
    if (findFiles(jsDir, ".vue").length > 0 && !detected.includes("vue")) detected.push("vue");
    if (
      (findFiles(jsDir, ".jsx").length > 0 || findFiles(jsDir, ".tsx").length > 0) &&
      !detected.includes("react")
    ) {
      detected.push("react");
    }
  }

  const pkg = readJson(join(projectPath, "package.json"));
  if (pkg) {
    const deps = {
      ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}),
    };
    const names = Object.keys(deps);
    for (const [label, needle] of FRAMEWORK_MARKERS) {
      if (!detected.includes(label) && names.some((d) => d.includes(needle))) {
        detected.push(label);
      }
    }
  }

  return [...new Set(detected)].sort();
}

export function executeFrontendScanner(projectPath: string): string {
  const resourcesPath = join(projectPath, "resources");
  if (!existsSync(resourcesPath)) {
    throw new Error(`resources/ directory not found at ${resourcesPath}`);
  }

  const sections = [
    `Framework: ${detectFrontend(projectPath).join(", ") || "(none detected)"}`,
    "",
    ...scanSection(resourcesPath, "views", "Views"),
    "",
    ...scanSection(resourcesPath, "js", "JS"),
    "",
    ...scanSection(resourcesPath, "css", "CSS"),
  ];

  return sections.join("\n");
}