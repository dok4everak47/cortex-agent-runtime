import { describe, it, expect, vi } from "vitest";

const ran: string[] = [];
vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (command: string) => {
    ran.push(command);
    return "";
  },
  runArtisanResult: (command: string) => {
    ran.push(command);
    return { ok: true, output: "", exitCode: 0 };
  },
  runTinker: () => "",
  getConfig: () => ({ projectPath: "" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

describe("危险参数校验必须看「真正会执行的 argv」", () => {
  it("rejects --force however it is spelled", async () => {
    const { validateArguments } = await import("../domains/laravel/security/command-validator.js");
    const payloads = [
      "migrate --force",
      // 引号会在分词时被去掉 → 原始串匹配不到，执行时却是 --force
      'migrate --fo"rce"',
      "migrate '--force'",
      'migrate --"force"',
      "migrate --for'ce'",
    ];
    for (const command of payloads) {
      const decision = validateArguments(command);
      expect(decision.allowed, `${command} 应当被拒绝`).toBe(false);
    }
  });

  it("still allows a plain command", async () => {
    const { validateArguments } = await import("../domains/laravel/security/command-validator.js");
    expect(validateArguments("migrate").allowed).toBe(true);
    expect(validateArguments("route:list").allowed).toBe(true);
  });

  it("isArtisanAllowed covers argument checks too, not just the command name", async () => {
    const { isArtisanAllowed } = await import("../domains/laravel/tools/artisan.js");
    expect(isArtisanAllowed("migrate")).toBe(true);
    // 命令名在白名单里，但参数危险 —— 之前这里返回 true
    expect(isArtisanAllowed("migrate --force")).toBe(false);
    expect(isArtisanAllowed('migrate --fo"rce"')).toBe(false);
  });

  it("executeArtisan never invokes artisan for a rejected spelling", async () => {
    ran.length = 0;
    const { executeArtisan } = await import("../domains/laravel/tools/artisan.js");
    for (const command of ["migrate --force", 'migrate --fo"rce"']) {
      const res = executeArtisan({ command });
      expect(res.isError, `${command} 应当被拒绝`).toBe(true);
    }
    expect(ran).toEqual([]);
  });
});
