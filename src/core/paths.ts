import { relative, resolve, sep } from "node:path"

/** 把相对片段拼到根下，并断言结果仍在根内。越界直接抛错。 */
export function resolveInsideRoot(root: string, ...segments: string[]): string {
  const base = resolve(root)
  const abs = resolve(base, ...segments)
  if (abs !== base && !abs.startsWith(base + sep)) {
    throw new Error(`path escapes the project root: ${segments.join("/")} -> ${abs}`)
  }
  return abs
}

/** 绝对路径是否位于根目录之内。 */
export function isInsideRoot(root: string, abs: string): boolean {
  const base = resolve(root)
  const target = resolve(abs)
  return target === base || target.startsWith(base + sep)
}

/** 相对路径里是否含 `..` 片段（或本身就是绝对路径）。 */
export function hasPathTraversal(rel: string): boolean {
  if (!rel) return false
  if (rel.startsWith("/") || /^[A-Za-z]:[\\/]/.test(rel)) return true
  return rel.split(/[\\/]+/).some((seg) => seg === "..")
}

/** 安全地把绝对路径转成相对根的路径；越界返回 null。 */
export function relativeInsideRoot(root: string, abs: string): string | null {
  if (!isInsideRoot(root, abs)) return null
  const rel = relative(resolve(root), resolve(abs))
  return rel.split(sep).join("/")
}

/** 只允许简单标识符（run id、缓存键这类），拒绝任何路径分隔或上跳。 */
export function isSafeSegment(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) && !value.includes("..")
}
