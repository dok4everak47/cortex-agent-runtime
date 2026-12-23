import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "fs"
import { join } from "path"
import { getConfig } from "../mcp.js"
import { success, failure } from "../../../core/tool-helper.js"

interface FileTree {
  [key: string]: FileTree | true
}

/** 递归深度上限：病态目录结构不该把调用栈打穿。 */
const MAX_DEPTH = 12

/**
 * 判断一个条目能不能递归进去。
 *
 * 符号链接一律不跟：`views/up -> ..` 这种环会让遍历永远走不完。
 * lstat 只看链接本身，stat 才跟随目标。
 */
function isTraversableDir(path: string): boolean {
  try {
    const link = lstatSync(path)
    if (link.isSymbolicLink()) return false
    return link.isDirectory()
  } catch {
    return false
  }
}

function buildTree(dir: string, baseDir: string, depth = 0): FileTree | null {
  if (!existsSync(dir)) return null
  if (depth > MAX_DEPTH) return null

  let entries: string[]
  try {
    entries = readdirSync(dir).sort()
  } catch {
    // 一个无权限的子目录不该让整个扫描失败
    return null
  }

  const tree: FileTree = {}

  for (const entry of entries) {
    const fullPath = join(dir, entry)
    if (isTraversableDir(fullPath)) {
      const subTree = buildTree(fullPath, baseDir, depth + 1)
      if (subTree !== null && Object.keys(subTree).length > 0) {
        tree[entry] = subTree
      }
    } else {
      tree[entry] = true
    }
  }

  return tree
}

function formatTree(tree: FileTree, indent: string = ""): string[] {
  const lines: string[] = []
  const entries = Object.keys(tree)

  for (const entry of entries) {
    const value = tree[entry]
    if (value === true) {
      lines.push(`${indent}${entry}`)
    } else {
      lines.push(`${indent}${entry}/`)
      lines.push(...formatTree(value, indent + "  "))
    }
  }

  return lines
}

function scanSection(resourcesPath: string, subDir: string, label: string): string[] {
  const dir = join(resourcesPath, subDir)
  const tree = buildTree(dir, resourcesPath)
  if (tree === null || Object.keys(tree).length === 0) {
    return [`${label}:`, `  (empty or not found)`]
  }
  return [`${label}:`, ...formatTree(tree, "  ")]
}

function findFiles(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return []
  const found: string[] = []
  const stack: { path: string; depth: number }[] = [{ path: dir, depth: 0 }]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current.depth > MAX_DEPTH) continue
    let entries: string[]
    try {
      entries = readdirSync(current.path)
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(current.path, entry)
      if (isTraversableDir(full)) {
        stack.push({ path: full, depth: current.depth + 1 })
        continue
      }
      let stat
      try {
        stat = statSync(full)
      } catch {
        continue
      }
      if (!stat.isDirectory() && entry.endsWith(ext)) {
        found.push(full)
      }
    }
  }
  return found
}

function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, "utf-8"))
  } catch {
    return null
  }
}

const FRAMEWORK_MARKERS: Array<[string, string]> = [
  ["vue", "vue"],
  ["react", "react"],
  ["inertia", "@inertiajs"],
  ["livewire", "livewire"],
  ["alpine", "alpinejs"],
  ["tailwind", "tailwindcss"],
  ["vite", "vite"],
]

export function detectFrontend(projectPath: string): string[] {
  const detected: string[] = []
  const resources = join(projectPath, "resources")

  if (findFiles(join(resources, "views"), ".blade.php").length > 0) {
    detected.push("blade")
  }

  const jsDir = join(resources, "js")
  if (existsSync(jsDir)) {
    if (findFiles(jsDir, ".vue").length > 0 && !detected.includes("vue")) detected.push("vue")
    if ((findFiles(jsDir, ".jsx").length > 0 || findFiles(jsDir, ".tsx").length > 0) && !detected.includes("react")) {
      detected.push("react")
    }
  }

  const pkg = readJson(join(projectPath, "package.json"))
  if (pkg) {
    const deps = {
      ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}),
    }
    const names = Object.keys(deps)
    for (const [label, needle] of FRAMEWORK_MARKERS) {
      if (!detected.includes(label) && names.some((d) => d.includes(needle))) {
        detected.push(label)
      }
    }
  }

  return [...new Set(detected)].sort()
}

export function executeFrontendScanner() {
  try {
    const { projectPath } = getConfig()
    const resourcesPath = join(projectPath, "resources")

    if (!existsSync(resourcesPath)) {
      return failure("frontendScanner", new Error(`resources/ directory not found at ${resourcesPath}`))
    }

    const sections = [
      ...scanSection(resourcesPath, "views", "Views"),
      "",
      ...scanSection(resourcesPath, "js", "JS"),
      "",
      ...scanSection(resourcesPath, "css", "CSS"),
    ]

    return success(sections.join("\n"))
  } catch (err) {
    return failure("frontendScanner", err)
  }
}
