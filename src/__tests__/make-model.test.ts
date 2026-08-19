import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFn } = vi.hoisted(() => ({ mockFn: vi.fn() }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (cmd: string) => mockFn(cmd),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeMakeModel } from "../domains/laravel/tools/make-model.js";

describe("makeModel", () => {
  beforeEach(() => {
    mockFn.mockReset();
    mockFn.mockImplementation((cmd: string) => cmd);
  });

  it("creates model without flags when no options given", () => {
    const result = executeMakeModel({ name: "Post" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("make:model Post");
  });

  it("passes -m flag for migration", () => {
    const result = executeMakeModel({ name: "Post", migration: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("make:model Post -m");
  });

  it("passes -f flag for factory", () => {
    const result = executeMakeModel({ name: "Post", factory: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("make:model Post -f");
  });

  it("passes -s flag for seed", () => {
    const result = executeMakeModel({ name: "Post", seed: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("make:model Post -s");
  });

  it("combines multiple flags", () => {
    const result = executeMakeModel({
      name: "Post",
      migration: true,
      factory: true,
      seed: true,
    });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("-m");
    expect(result.content[0].text).toContain("-f");
    expect(result.content[0].text).toContain("-s");
  });

  it("returns error for missing name", () => {
    const result = executeMakeModel({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("name");
  });

  it("falls back for empty output", () => {
    mockFn.mockReturnValue("");
    const result = executeMakeModel({ name: "Post" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("Model created successfully.");
  });
});
