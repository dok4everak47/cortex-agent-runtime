import { describe, it, expect, vi, beforeAll } from "vitest";
import {
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

vi.mock("../domains/laravel/mcp.js", () => ({
  getConfig: () => ({ projectPath: "/tmp/fake-project", phpPath: "php" }),
  getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
}));

import { registerContextResource } from "../domains/laravel/context/resource.js";

type ListHandler = () => Promise<unknown>;
type ReadHandler = (req: unknown) => Promise<unknown>;

describe("registerContextResource", () => {
  let listHandler: ListHandler;
  let readHandler: ReadHandler;

  beforeAll(() => {
    const handlers = {} as { list?: ListHandler; read?: ReadHandler };
    const getContext = async (projectPath: string) => ({
      laravel: { version: "11.0" },
      app: { name: "blog" },
      projectPath,
    });

    const fakeServer = {
      setRequestHandler: (schema: unknown, handler: (req?: unknown) => Promise<unknown>) => {
        if (schema === ListResourcesRequestSchema) handlers.list = handler as ListHandler;
        if (schema === ReadResourceRequestSchema) handlers.read = handler as ReadHandler;
      },
    };
    registerContextResource(fakeServer as never, getContext);
    listHandler = handlers.list!;
    readHandler = handlers.read!;
  });

  it("registers both resource handlers", () => {
    expect(typeof listHandler).toBe("function");
    expect(typeof readHandler).toBe("function");
  });

  it("lists the context resource", async () => {
    const result = (await listHandler()) as {
      resources: { uri: string; name: string; mimeType: string }[];
    };
    expect(result.resources).toHaveLength(1);
    expect(result.resources[0].uri).toBe("laravel://context");
    expect(result.resources[0].name).toBe("Laravel Project Context");
    expect(result.resources[0].mimeType).toBe("application/json");
  });

  it("reads the context resource using the project path from getConfig", async () => {
    const result = (await readHandler({ params: { uri: "laravel://context" } })) as {
      contents: { uri: string; mimeType: string; text: string }[];
    };
    expect(result.contents).toHaveLength(1);
    expect(result.contents[0].uri).toBe("laravel://context");
    expect(result.contents[0].mimeType).toBe("application/json");
    const parsed = JSON.parse(result.contents[0].text);
    expect(parsed.app.name).toBe("blog");
    expect(parsed.projectPath).toBe("/tmp/fake-project");
  });

  it("throws for unknown resource uris", async () => {
    await expect(
      readHandler({ params: { uri: "laravel://unknown" } }),
    ).rejects.toThrow();
  });
});
