import { tokenizeCommand } from "../../../core/mcp.js"
import type { CommandDecision } from "./policy.js"

const DANGEROUS_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /--force/, reason: "force flag" },
  { pattern: /rm\s+-rf/, reason: "recursive delete" },
  { pattern: />\s*\/dev\/null/, reason: "output discard" },
  { pattern: /&&\s*(rm|del|drop|truncate)/, reason: "chained destructive" },
  { pattern: /\|\s*(sh|bash|zsh)/, reason: "pipe to shell" },
]

/**
 * 校验一条 artisan 命令的参数。
 *
 * **必须按「实际会执行的 argv」来判断**，不能只看原始字符串：`runArtisan` 会用
 * `tokenizeCommand` 去掉引号，于是 `migrate --fo"rce"` 在原始串上匹配不到 `/--force/`，
 * 分词后却变成 `migrate --force` —— 破坏性命令就这样溜过去了。
 * 这里先做一次与执行器完全相同的归一化，再匹配。
 */
export function validateArguments(command: string): CommandDecision {
  const normalized = normalizeForExecution(command)
  for (const { pattern, reason } of DANGEROUS_PATTERNS) {
    if (pattern.test(normalized)) {
      return { allowed: false, reason, matchedRule: reason }
    }
  }
  return { allowed: true }
}

/** 与执行路径一致的归一化：按 shell 分词规则切开再拼回，引号随之消失。 */
export function normalizeForExecution(command: string): string {
  return tokenizeCommand(command).join(" ")
}
