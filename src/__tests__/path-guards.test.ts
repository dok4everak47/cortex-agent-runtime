import { describe, it, expect, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const state = vi.hoisted(() => ({ projectPath: "" }));
vi.mock("../core/mcp.js", () => ({
  getConfig: () => ({ projectPath: state.projectPath }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
  runCommand: () => "",
  runCommandResult: () => ({ ok: true, output: "", exitCode: 0 }),
}));

/** 造一个「项目 + 项目外的兄弟目录」，用于验证越界读写都被挡住。 */
function makeSandbox(): { project: string; outside: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), "path-guards-"));
  const project = join(base, "project");
  const outside = join(base, "outside");
  mkdirSync(join(project, "src"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(project, "src", "inside.ts"), "export {}");
  writeFileSync(join(outside, "secret.txt"), "TOP SECRET");
  writeFileSync(join(outside, "secret.json"), '{"token":"leaked"}');
  state.projectPath = project;
  return { project, outside, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

describe("fileSearch 不能读到项目外", () => {
  it("拒绝含 .. 的模式", async () => {
    const { project, cleanup } = makeSandbox();
    try {
      const { executeFileSearch } = await import("../domains/generic/tools/file-search.js");
      for (const pattern of ["../outside/*.txt", "../../**/*.json", "/etc/*.conf"]) {
        const res = executeFileSearch({ pattern });
        expect(res.isError, `${pattern} 应当被拒绝`).toBe(true);
        expect(res.content[0].text).toMatch(/inside the project|escapes/);
        expect(res.content[0].text).not.toContain("TOP SECRET");
      }
      // 正常模式仍然工作
      const ok = executeFileSearch({ pattern: "**/*.ts" });
      expect(ok.isError).toBe(false);
      expect(ok.content[0].text).toContain("src/inside.ts");
      expect(ok.content[0].text).not.toContain(project);
    } finally {
      cleanup();
    }
  });
});

describe("runId 只能是安全片段", () => {
  it("读取时会拒绝穿越型 id，而不是读到 baseDir 之外的 json", async () => {
    const base = mkdtempSync(join(tmpdir(), "runid-guard-"));
    try {
      // store 在 <base>/store，机密文件在 <base>/secret.json：
      // id 传 "../secret" 就能正好命中它。
      // baseDir 实际是 <projectPath>/.mcp/runs，所以 `../secret` 会落到
      // <projectPath>/.mcp/secret.json —— 把机密文件放在那儿才能验证真的被挡住。
      const storeDir = join(base, "store");
      mkdirSync(join(storeDir, ".mcp", "runs"), { recursive: true });
      writeFileSync(
        join(storeDir, ".mcp", "secret.json"),
        JSON.stringify({ id: "secret", status: "success", artifacts: [], steps: [] }),
      );

      const { RunStateStore } = await import("../domains/laravel/workflows/run-state.js");
      const store = new RunStateStore(storeDir);
      for (const id of ["../secret", "..\\secret", "/etc/passwd", "a/b"]) {
        expect(store.get(id), `${id} 不该读到任何东西`).toBeNull();
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("正常 id 仍然可用", async () => {
    const { cleanup } = makeSandbox();
    try {
      const { RunStateStore } = await import("../domains/laravel/workflows/run-state.js");
      const store = new RunStateStore(join(tmpdir(), `runstore-${Date.now()}`));
      const run = store.create("createCrud", "Comment");
      expect(store.get(run.id)?.id).toBe(run.id);
    } finally {
      cleanup();
    }
  });
});

describe("rollback 不会删到项目外", () => {
  it("artifacts 里的 ../ 一律跳过并上报", async () => {
    const { project, outside, cleanup } = makeSandbox();
    try {
      const { RunStateStore, rollbackRun } = await import(
        "../domains/laravel/workflows/run-state.js"
      );
      const store = new RunStateStore(project);
      const run = store.create("createCrud", "Comment");
      run.artifacts.push("../outside/secret.txt");
      store.save(run);

      const rolled = rollbackRun(project, run.id);

      expect(existsSync(join(outside, "secret.txt")), "项目外的文件被删了").toBe(true);
      expect(rolled.rollbackSummary?.leftInPlace).toContain("../outside/secret.txt");
      expect(rolled.rollbackSummary?.deleted).toBe(0);
    } finally {
      cleanup();
    }
  });
});
