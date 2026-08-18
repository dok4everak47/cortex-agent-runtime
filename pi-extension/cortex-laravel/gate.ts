/**
 * cortex-gate — 写操作确认闸门。
 * 拦截对危险写工具（taskAdvance 的 git commit+push / taskAccept 的以 human 审批 /
 * workflowStatus 的 resume·rollback）的调用，执行前弹窗确认。
 *
 * 放行条件（任一命中即不弹窗）：
 *  - 非 gated 工具
 *  - 环境变量 CORTEX_CONFIRM_OFF=1（脚本/CI 场景）
 *  - ctx.hasUI 为 false（print/json 模式）
 *  - workflowStatus 的只读 action（list/get）
 *
 * 取消后返回 { block: true, reason }，工具不会执行、agent 能看到拒绝原因。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const GATED_TOOLS: ReadonlySet<string> = new Set(["taskAdvance", "taskAccept", "workflowStatus"]);

export interface GateConfig {
  enabled: boolean;
  gatedTools: ReadonlySet<string>;
}

export function gateEnabled(): boolean {
  return process.env.CORTEX_CONFIRM_OFF !== "1";
}

export function generateGateMessage(toolName: string, input: unknown): string {
  const args = (input ?? {}) as Record<string, unknown>;
  switch (toolName) {
    case "taskAdvance":
      return `taskAdvance 将执行 git add/commit${args.noPush === true ? "" : " + git push"}（任务 ${String(args.taskId ?? "当前")}）。允许吗？`;
    case "taskAccept":
      return `taskAccept 将以 human 身份确认任务（VERIFYING→ACCEPTED，任务 ${String(args.taskId ?? "当前")}）。允许吗？`;
    case "workflowStatus": {
      const action = String(args.action ?? "");
      return `workflowStatus 将执行 ${action}（runId=${String(args.runId ?? "-")}）。允许吗？`;
    }
    default:
      return `工具 ${toolName} 将执行写操作:\n${JSON.stringify(input, null, 2)}`;
  }
}

/** 判断某次 tool_call 是否需要闸门确认 */
export function shouldGate(toolName: string, input: unknown, config: GateConfig): boolean {
  if (!config.enabled) return false;
  if (!config.gatedTools.has(toolName)) return false;
  if (toolName === "workflowStatus") {
    const action = String((input as Record<string, unknown>)?.action ?? "");
    if (action !== "resume" && action !== "rollback") return false;
  }
  return true;
}

export function registerGate(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    if (!shouldGate(event.toolName, event.input, { enabled: gateEnabled(), gatedTools: GATED_TOOLS })) {
      return;
    }
    if (!ctx.hasUI) return;
    const ok = await ctx.ui.confirm("cortex-gate", generateGateMessage(event.toolName, event.input));
    if (!ok) {
      return { block: true, reason: `cortex-gate: 用户取消 ${event.toolName}（已阻止执行）` };
    }
  });
}