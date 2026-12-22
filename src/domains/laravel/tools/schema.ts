import { runTinker } from "../mcp.js"
import { success, failure } from "../../../core/tool-helper.js"

const TABLES_SCRIPT = `
  $tables = \\Schema::getTables();
  foreach ($tables as $t) {
    echo (is_array($t) ? ($t['name'] ?? $t['schema'] . '.' . $t['name']) : $t) . PHP_EOL;
  }
`.trim()

export function scanTables(): string[] {
  const output = runTinker(TABLES_SCRIPT)
  return output
    .split("\n")
    .map((s) => s.trim())
    .filter((l) => l.length > 0 && !l.includes(" "))
}

/**
 * 表名只允许「标识符」或「schema.标识符」。
 *
 * 这个工具会把表名拼进一段 PHP 源码交给 tinker 执行，所以表名不是数据、是代码的一部分。
 * 之前只转义了单引号，而第 36 行用的是**双引号** echo ——
 * `table = '"; system("id"); //'` 会在双引号里闭合字符串并执行后面的 PHP，
 * 等于绕过 deny(tinker) 拿到任意代码执行。默认拒绝，只放行合法标识符。
 */
const TABLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/

export function executeSchema(args: Record<string, unknown>) {
  try {
    const action = String(args.action ?? "")

    if (action === "tables") {
      return success(scanTables().join("\n") || "(no tables)")
    }

    if (action === "columns") {
      const table = String(args.table ?? "")
      if (!table) {
        return failure("schema", new Error("'table' argument is required when action is 'columns'"))
      }
      if (!TABLE_NAME_RE.test(table)) {
        return failure(
          "schema",
          new Error(
            `invalid table name ${JSON.stringify(table)}: only letters, digits and underscore are allowed (optionally prefixed by a schema)`,
          ),
        )
      }
      // 通过校验后仍需转义：防御性写法，避免以后有人放宽正则时立刻被利用。
      const escaped = table.replace(/\\/g, "\\\\").replace(/'/g, "\\'")
      const script = `
        $columns = \\Schema::getColumns('${escaped}');
        if (empty($columns)) {
          echo 'Table ${escaped} not found or has no columns.';
        } else {
          foreach ($columns as $col) {
            $type = $col['type_name'] ?? $col['type'] ?? 'unknown';
            $nullable = ($col['nullable'] ?? false) ? 'NULL' : 'NOT NULL';
            $default = isset($col['default']) ? 'DEFAULT ' . $col['default'] : '';
            echo $col['name'] . ' | ' . $type . ' | ' . $nullable . ($default ? ' | ' . $default : '') . PHP_EOL;
          }
        }
      `.trim()
      return success(runTinker(script))
    }

    return failure("schema", new Error(`unknown action '${action}'. Valid actions: tables, columns`))
  } catch (err) {
    return failure("schema", err)
  }
}
