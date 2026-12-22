import { runArtisan } from "../mcp.js"
import { success, failure } from "../../../core/tool-helper.js"

/**
 * 组装 artisan make:migration 的 flag。
 *
 * `--create` 在 Laravel 里**必须带表名**（`--create=posts`），裸写会被当成
 * 未知选项。schema 里 create 是 boolean、table 是 string，所以这里从两者合成。
 */
/** 从 `create_posts_table` 这类命名里推出表名（Laravel 的约定）。 */
function tableFromName(name: string): string {
  const matched = /^create_(.+)_table$/.exec(name)
  return matched?.[1]?.trim() ?? ""
}

function buildFlags(args: Record<string, unknown>, name: string): { flags: string[]; error?: string } {
  const flags: string[] = []
  const declared = typeof args.table === "string" ? args.table.trim() : ""
  // 调用方没给表名时按约定从迁移名推导，而不是把裸 `--create` 交给 artisan。
  const table = declared || tableFromName(name)

  if (table) {
    flags.push(`--table=${table}`)
  }
  if (args.create) {
    if (!table) {
      return {
        flags,
        error:
          "'create' requires a table name: pass 'table', or name the migration create_<table>_table",
      }
    }
    // Laravel 要求 --create 带表名；裸写会被当成未知选项。
    flags.push(`--create=${table}`)
  }
  return { flags }
}

export function executeMakeMigration(args: Record<string, unknown>) {
  try {
    const name = String(args.name ?? "").trim()
    if (!name) {
      return failure("makeMigration", new Error("'name' argument is required"))
    }

    const { flags, error } = buildFlags(args, name)
    if (error) {
      return failure("makeMigration", new Error(error))
    }
    const command = `make:migration ${name}${flags.length ? " " + flags.join(" ") : ""}`
    return success(runArtisan(command) || "Migration created successfully.")
  } catch (err) {
    return failure("makeMigration", err)
  }
}
