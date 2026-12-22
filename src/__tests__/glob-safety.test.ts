import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collectPattern, matchGlobSegment } from "../core/glob.js";

function makeTree(): string {
  const p = mkdtempSync(join(tmpdir(), "glob-safety-"));
  mkdirSync(join(p, "app", "Models"), { recursive: true });
  writeFileSync(join(p, "app", "Models", "User.php"), "<?php");
  writeFileSync(join(p, "composer.json"), "{}");
  return p;
}

describe("glob 匹配不会灾难性回溯", () => {
  it("病态模式下仍然很快，且结果正确", () => {
    const name = "a".repeat(64);
    const pattern = "*a*a*a*a*a*a*a*a*a*a*a*a*ab";
    const started = Date.now();
    const matched = matchGlobSegment(name, pattern);
    const elapsed = Date.now() - started;

    expect(matched).toBe(false);
    // 旧实现（new RegExp + ".*"）在这组输入上是指数级回溯，实测 20 秒仍未返回。
    // 上限放到 2s 是为了给 CI 抖动留余量——它仍然比「跑不完」小一个数量级。
    expect(elapsed).toBeLessThan(2_000);
  });

  it("普通通配仍然正确", () => {
    expect(matchGlobSegment("User.php", "*.php")).toBe(true);
    expect(matchGlobSegment("User.php", "User*")).toBe(true);
    expect(matchGlobSegment("User.php", "*.ts")).toBe(false);
    expect(matchGlobSegment("User.php", "User.php")).toBe(true);
    expect(matchGlobSegment("abc", "a*c")).toBe(true);
    expect(matchGlobSegment("ac", "a*c")).toBe(true);
    expect(matchGlobSegment("ab", "a*c")).toBe(false);
  });
});

describe("glob 遍历不会掉进符号链接环", () => {
  it("指向祖先目录的链接不会让遍历跑不完", () => {
    const p = makeTree();
    try {
      // app/Models/loop -> app  （回到祖先，形成环）
      symlinkSync(join(p, "app"), join(p, "app", "Models", "loop"));

      const started = Date.now();
      const found = collectPattern(p, "**/*.php");
      const elapsed = Date.now() - started;

      expect(elapsed).toBeLessThan(2_000);
      expect(found).toContain(join(p, "app", "Models", "User.php"));
      // 环被剪掉：不应出现经由 loop/ 的路径
      expect(found.some((f) => f.includes(`loop`))).toBe(false);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });

  it("普通 glob 行为不变", () => {
    const p = makeTree();
    try {
      expect(collectPattern(p, "**/*.php")).toEqual([join(p, "app", "Models", "User.php")]);
      expect(collectPattern(p, "*.json")).toEqual([join(p, "composer.json")]);
      expect(collectPattern(p, "composer.json")).toEqual([join(p, "composer.json")]);
      expect(collectPattern(p, "missing.json")).toEqual([]);
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});
