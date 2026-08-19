import { describe, it, expect, vi, afterEach } from "vitest";
import type { ProjectContext } from "../domains/laravel/context/types.js";

function mockContext(): ProjectContext {
  return {
    laravel: {
      version: "11.x",
      phpVersion: "8.3",
      environment: "local",
      debug: true,
      database: { driver: "postgres", name: "blog" },
      framework: "Laravel",
    },
    app: { name: "Blog", url: "http://localhost" },
    models: ["Post", "Category", "User"],
    tables: ["posts", "categories", "users"],
    routes: { count: 47, named: ["posts.index"], groups: ["web"] },
    packages: { production: ["laravel/framework", "laravel/sanctum"], dev: [] },
    frontend: ["blade"],
    structure: { controllers: 3, views: 4, migrations: 5, tests: 2 },
    builtAt: Date.now(),
    source: "mock",
  };
}

function llmResponse(content: string, init?: ResponseInit): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    ...init,
  });
}

afterEach(() => {
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;
  vi.restoreAllMocks();
});

describe("getLLMConfig", () => {
  it("defaults to disabled and DeepSeek when no env is set", async () => {
    const { getLLMConfig } = await import("../domains/laravel/planner/llm-analyzer.js");
    const cfg = getLLMConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.apiKey).toBe("");
    expect(cfg.baseUrl).toBe("https://api.deepseek.com/v1");
    expect(cfg.model).toBe("deepseek-chat");
  });

  it("is enabled when LLM_API_KEY is set", async () => {
    process.env.LLM_API_KEY = "sk-test";
    process.env.LLM_BASE_URL = "https://api.openai.com/v1";
    process.env.LLM_MODEL = "gpt-4o-mini";
    const { getLLMConfig } = await import("../domains/laravel/planner/llm-analyzer.js");
    const cfg = getLLMConfig();
    expect(cfg.enabled).toBe(true);
    expect(cfg.baseUrl).toBe("https://api.openai.com/v1");
    expect(cfg.model).toBe("gpt-4o-mini");
  });
});

describe("analyzeIntent", () => {
  it("returns null without calling the API when disabled", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("给博客加评论功能", mockContext());
    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("parses a valid LLM JSON response into an Intent", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = String((init as RequestInit)?.body ?? "");
      expect(body).toContain("增强博客的文章搜索功能");
      return llmResponse(
        JSON.stringify({
          action: "enhance",
          entity: "SearchController",
          target: "search",
          fields: null,
          options: { views: false, api: false, auth: false },
          summary: "用 PostgreSQL 全文搜索替代 LIKE，支持相关度排序",
        }),
      );
    });
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("增强博客的文章搜索功能，用全文搜索替代 LIKE", mockContext());
    expect(result).toBeTruthy();
    expect(result!.action).toBe("enhance");
    expect(result!.entity).toBe("SearchController");
    expect(result!.target).toBe("search");
    expect(result!.options.views).toBe(false);
    expect(result!.summary).toBe("用 PostgreSQL 全文搜索替代 LIKE，支持相关度排序");
    expect(result!.confidence).toBeGreaterThan(0.8);
    expect(result!.raw).toBe("增强博客的文章搜索功能，用全文搜索替代 LIKE");
  });

  it("strips markdown code fences from the response", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      llmResponse('```json\n{"action":"fix_bug","entity":"NoteController","summary":"修复保存异常"}\n```'),
    );
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("修复文章保存异常", mockContext());
    expect(result).toBeTruthy();
    expect(result!.action).toBe("fix_bug");
    expect(result!.entity).toBe("NoteController");
  });

  it("forces api options for create_api", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      llmResponse(JSON.stringify({ action: "create_api", entity: "Post" })),
    );
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("为 Post 做 API", mockContext());
    expect(result).toBeTruthy();
    expect(result!.action).toBe("create_api");
    expect(result!.options.api).toBe(true);
    expect(result!.options.views).toBe(false);
  });

  it("returns null when the response is not valid JSON", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(llmResponse("this is not json"));
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("随便写点东西", mockContext());
    expect(result).toBeNull();
  });

  it("returns null when fetch rejects", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("随便写点东西", mockContext());
    expect(result).toBeNull();
  });

  it("returns null when the HTTP status is not ok", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 401 }));
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("随便写点东西", mockContext());
    expect(result).toBeNull();
  });

  it("returns null when the LLM action is not allowed", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      llmResponse(JSON.stringify({ action: "drop_database" })),
    );
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("删库", mockContext());
    expect(result).toBeNull();
  });

  it("includes project context in the request body", async () => {
    process.env.LLM_API_KEY = "sk-test";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = String((init as RequestInit)?.body ?? "");
      expect(body).toContain("Post");
      expect(body).toContain("模型");
      return llmResponse(JSON.stringify({ action: "debug", entity: "" }));
    });
    const { analyzeIntent } = await import("../domains/laravel/planner/llm-analyzer.js");
    const result = await analyzeIntent("这个报错怎么解决", mockContext());
    expect(result).toBeTruthy();
    expect(result!.action).toBe("debug");
  });
});
