import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockOutput } = vi.hoisted(() => ({ mockOutput: { value: "Created: {cmd}" } }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (cmd: string) => mockOutput.value.replace("{cmd}", cmd),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeMakeMigration } from "../domains/laravel/tools/make-migration.js";

describe("makeMigration", () => {
  beforeEach(() => {
    mockOutput.value = "Created: {cmd}";
  });

  it("creates migration with just name", () => {
    const result = executeMakeMigration({ name: "create_posts_table" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("make:migration create_posts_table");
  });

  it("adds --create flag", () => {
    const result = executeMakeMigration({ name: "create_posts_table", create: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--create");
  });

  it("adds --table flag", () => {
    const result = executeMakeMigration({ name: "add_status_to_posts", table: "posts" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--table=posts");
  });

  it("combines --create and --table flags", () => {
    const result = executeMakeMigration({ name: "create_posts_table", table: "posts", create: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--create");
    expect(result.content[0].text).toContain("--table=posts");
  });

  it("returns error for missing name", () => {
    const result = executeMakeMigration({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("name");
  });

  it("falls back for empty output", () => {
    mockOutput.value = "";
    const result = executeMakeMigration({ name: "create_posts_table" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("Migration created successfully.");
  });
});
