import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tmpDir = mkdtempSync(join(tmpdir(), "envinfo-test-"));
writeFileSync(
  join(tmpDir, ".env"),
  [
    "APP_NAME=Laravel",
    "APP_KEY=base64:abc123",
    "DB_PASSWORD=secret",
    "DB_HOST=localhost",
    "MAIL_PASSWORD=pass123",
    "MAIL_USERNAME=admin@example.com",
    "APP_DEBUG=true",
    "STRIPE_SECRET=sk_test_xxx",
    "SESSION_DRIVER=file",
  ].join("\n"),
);

vi.mock("../domains/laravel/mcp.js", () => ({
  getConfig: () => ({ projectPath: tmpDir, phpPath: "php" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeEnvInfoSafe } from "../domains/laravel/tools/env-info-safe.js";

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("envInfoSafe", () => {
  it("filters sensitive values from .env", () => {
    const result = executeEnvInfoSafe();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("APP_NAME=Laravel");
    expect(result.content[0].text).toContain("DB_HOST=localhost");
    expect(result.content[0].text).toContain("APP_DEBUG=true");
    expect(result.content[0].text).toContain("MAIL_USERNAME=admin@example.com");
    expect(result.content[0].text).toContain("SESSION_DRIVER=file");
  });

  it("redacts APP_KEY, DB_PASSWORD, and SECRET values", () => {
    const result = executeEnvInfoSafe();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("APP_KEY=[REDACTED]");
    expect(result.content[0].text).toContain("DB_PASSWORD=[REDACTED]");
    expect(result.content[0].text).toContain("MAIL_PASSWORD=[REDACTED]");
    expect(result.content[0].text).toContain("STRIPE_SECRET=[REDACTED]");
    expect(result.content[0].text).not.toContain("base64:abc123");
    expect(result.content[0].text).not.toContain("secret");
    expect(result.content[0].text).not.toContain("pass123");
    expect(result.content[0].text).not.toContain("sk_test_xxx");
  });

  it("returns error when .env file is missing", () => {
    rmSync(join(tmpDir, ".env"));
    expect(existsSync(join(tmpDir, ".env"))).toBe(false);
    const result = executeEnvInfoSafe();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(".env file not found");
  });
});
