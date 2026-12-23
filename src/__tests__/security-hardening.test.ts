import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

function project(approvalYaml?: string): string {
  const p = mkdtempSync(join(tmpdir(), "approval-"));
  if (approvalYaml !== undefined) {
    mkdirSync(join(p, ".htask"), { recursive: true });
    writeFileSync(join(p, ".htask", "approval.yaml"), approvalYaml);
  }
  return p;
}

describe("approval.yaml 的坏值必须 fail closed", () => {
  it("空值 / 非布尔值回落为「需要人工」", async () => {
    const { loadApprovalPolicy, approvalDecision } = await import(
      "../domains/orchestration/state/approval.js"
    );
    const cases = [
      "rules:\n  high_risk:\n  low_risk:\n",          // 空值
      "rules:\n  high_risk: yes\n  low_risk: 1\n",    // 字符串 / 数字
      "rules:\n  high_risk: null\n",                  // null
    ];
    for (const yaml of cases) {
      const p = project(yaml);
      try {
        const policy = await loadApprovalPolicy(p);
        expect(policy.rules.high_risk, yaml).toBe(true);
        expect(policy.rules.low_risk).toBe(true);
        expect(approvalDecision({ risk: ["database"], policy })).toBe("human");
      } finally {
        rmSync(p, { recursive: true, force: true });
      }
    }
  });

  it("显式 false 仍然能关掉人工审批", async () => {
    const { loadApprovalPolicy, approvalDecision } = await import(
      "../domains/orchestration/state/approval.js"
    );
    const p = project("rules:\n  high_risk: false\n  low_risk: true\n");
    try {
      const policy = await loadApprovalPolicy(p);
      expect(policy.rules.high_risk).toBe(false);
      expect(approvalDecision({ risk: ["database"], policy })).toBe("auto");
      expect(approvalDecision({ risk: [], policy })).toBe("human");
    } finally {
      rmSync(p, { recursive: true, force: true });
    }
  });
});

describe("工具查找不能命中原型链", () => {
  it("toString / constructor / __proto__ 都当作未知工具", async () => {
    const { registry } = await import("../core/registry.js");
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"]) {
      const result = await registry.callTool(name, {});
      expect(result.isError, `${name} 不该被当成已注册工具`).toBe(true);
      expect(result.content[0].text).toContain("Unknown tool");
    }
  });

  it("已注册的工具仍然可用", async () => {
    const { registry } = await import("../core/registry.js");
    const result = await registry.callTool("listRoles", {});
    expect(result.isError).toBeFalsy();
  });
});
