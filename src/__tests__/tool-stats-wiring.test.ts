import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("toolStats 必须读到真正在用的那个 registry", () => {
  it("调用过的工具会出现在统计里", async () => {
    const { registry } = await import("../core/registry.js");
    const { executeToolStats } = await import("../core/tools/tool-stats.js");

    await registry.callTool("listRoles", {});
    const res = await executeToolStats({});
    const stats = JSON.parse(res.content[0].text as string);

    expect(JSON.stringify(stats)).toContain("listRoles");
  });

  it("入口不能再自行 new 一个 ToolRegistry（那会让统计记在没人读的实例上）", () => {
    const source = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
    // 只匹配真正的赋值语句——注释里也会提到 `new ToolRegistry()` 这个坏做法。
    expect(source).not.toMatch(/=\s*new\s+ToolRegistry\(/);
    expect(source).toMatch(/import\s*\{\s*registry\s*\}\s*from\s*"\.\/core\/registry\.js"/);
  });
});
