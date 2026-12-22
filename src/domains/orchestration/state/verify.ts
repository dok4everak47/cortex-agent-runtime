/**
 * 验证闸门的唯一判定。
 *
 * 之前三处（taskAccept / taskAdvance / deriveState）各自写
 * `verify.every((r) => r.exitCode === 0)`，而 `[].every()` 恒为 true——
 * 于是一个**从未验证过**的任务会被判定为「验证全过」，进而自动 accept、commit、
 * 甚至 push。空数组不是「全过」，是「没验证过」，必须单独区分出来。
 */
export type VerifyOutcome = "passed" | "failed" | "missing"

/** 归一化 verify 字段：非数组一律当作没验证过。 */
export function verifyList(value: unknown): { command?: string; exitCode?: number }[] {
  return Array.isArray(value) ? (value as { command?: string; exitCode?: number }[]) : []
}

export function verifyOutcome(value: unknown): VerifyOutcome {
  const list = verifyList(value)
  if (list.length === 0) return "missing"
  return list.every((r) => r?.exitCode === 0) ? "passed" : "failed"
}
