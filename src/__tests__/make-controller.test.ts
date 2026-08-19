import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockOutput } = vi.hoisted(() => ({ mockOutput: { value: "Created: {cmd}" } }));

vi.mock("../domains/laravel/mcp.js", () => ({
  runArtisan: (cmd: string) => mockOutput.value.replace("{cmd}", cmd),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { executeMakeController } from "../domains/laravel/tools/make-controller.js";

describe("makeController", () => {
  beforeEach(() => {
    mockOutput.value = "Created: {cmd}";
  });

  it("creates controller with just name", () => {
    const result = executeMakeController({ name: "UserController" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("make:controller UserController");
  });

  it("adds --resource flag when resource is true", () => {
    const result = executeMakeController({ name: "UserController", resource: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--resource");
  });

  it("adds --api flag when api is true", () => {
    const result = executeMakeController({ name: "UserController", resource: true, api: true });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--api");
  });

  it("adds --model flag when model is specified", () => {
    const result = executeMakeController({ name: "UserController", resource: true, model: "User" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--model=User");
  });

  it("composes resource with model and api flags", () => {
    const result = executeMakeController({
      name: "ApiUserController",
      resource: true,
      model: "User",
      api: true,
    });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("--model=User");
    expect(result.content[0].text).toContain("--api");
    expect(result.content[0].text).not.toContain("--resource");
  });

  it("returns error for missing name", () => {
    const result = executeMakeController({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("name");
  });

  it("falls back for empty output", () => {
    mockOutput.value = "";
    const result = executeMakeController({ name: "PostController" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("Controller created successfully.");
  });
});
