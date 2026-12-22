import { existsSync, lstatSync, readdirSync, statSync, type Stats } from "fs"
import { join } from "path"

function hasGlobMeta(pattern: string): boolean {
  return pattern.includes("*")
}

/**
 * 单段通配匹配（只有 `*` 有特殊含义）。
 *
 * 以前是把 `*` 替换成 `.*` 再交给 `new RegExp` 做整段匹配：
 * `*a*a*a*a*a*a*ab` 这种模式遇到长文件名会触发**灾难性回溯**，
 * 而这是个单线程 stdio server，一次卡住就整个 MCP 挂死。
 * 这里用双指针 + 记录最后一个星号位置，最坏 O(n*m)，不会指数爆炸。
 */
export function matchGlobSegment(name: string, pattern: string): boolean {
  let n = 0
  let p = 0
  let starAt = -1
  let resumeFrom = 0

  while (n < name.length) {
    if (p < pattern.length && pattern[p] !== "*" && pattern[p] === name[n]) {
      n += 1
      p += 1
      continue
    }
    if (p < pattern.length && pattern[p] === "*") {
      starAt = p
      resumeFrom = n
      p += 1
      continue
    }
    if (starAt !== -1) {
      p = starAt + 1
      resumeFrom += 1
      n = resumeFrom
      continue
    }
    return false
  }

  while (p < pattern.length && pattern[p] === "*") p += 1
  return p === pattern.length
}

/** 递归深度上限，防止病态目录结构把调用栈打穿。 */
const MAX_DEPTH = 32
/** 单次 glob 最多访问的目录条目数，防止超大树或链接扇出拖死进程。 */
const MAX_VISITED = 50_000

type EntryKind = { dir: boolean; file: boolean; symlink: boolean }

function classify(path: string): EntryKind {
  try {
    const link = lstatSync(path)
    if (!link.isSymbolicLink()) {
      return { dir: link.isDirectory(), file: link.isFile(), symlink: false }
    }
    // 符号链接：跟着看目标类型，但标记出来——**绝不递归进去**，
    // 否则 `dir/sub/loop -> dir` 这种环会让遍历永远走不完。
    const target = statSync(path)
    return { dir: target.isDirectory(), file: target.isFile(), symlink: true }
  } catch {
    return { dir: false, file: false, symlink: false }
  }
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function statSafe(path: string): Stats | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** Resolve a relative glob pattern (supporting `*` and `**`) to absolute file paths. */
export function collectPattern(root: string, pattern: string): string[] {
  if (!hasGlobMeta(pattern)) {
    const full = join(root, pattern)
    return existsSync(full) ? [full] : []
  }

  const segments = pattern.split("/")
  const results: string[] = []

  let visited = 0

  const walk = (remaining: string[], current: string, depth: number): void => {
    if (remaining.length === 0) return
    if (depth > MAX_DEPTH || visited > MAX_VISITED) return
    const [seg, ...rest] = remaining

    if (seg === "**") {
      walk(rest, current, depth)
      for (const entry of readdirSafe(current)) {
        if (visited++ > MAX_VISITED) return
        const full = join(current, entry)
        const kind = classify(full)
        // 不跟随符号链接目录：环会让递归永不终止
        if (kind.dir && !kind.symlink) {
          walk(remaining, full, depth + 1)
        }
      }
      return
    }

    if (seg.includes("*")) {
      for (const entry of readdirSafe(current)) {
        if (visited++ > MAX_VISITED) return
        if (!matchGlobSegment(entry, seg)) continue
        const full = join(current, entry)
        const kind = classify(full)
        if (rest.length === 0) {
          if (kind.file) results.push(full)
        } else if (kind.dir && !kind.symlink) {
          walk(rest, full, depth + 1)
        }
      }
      return
    }

    const full = join(current, seg)
    const kind = classify(full)
    if (rest.length === 0) {
      if (kind.file) results.push(full)
    } else if (kind.dir && !kind.symlink) {
      walk(rest, full, depth + 1)
    }
  }

  walk(segments, root, 0)
  return results
}
