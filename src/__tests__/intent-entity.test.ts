import { describe, it, expect } from "vitest";

describe("规则解析不能把动作词当成实体", () => {
  it("Create CRUD for Post → Post", async () => {
    const { parseIntentRuleBased } = await import("../domains/laravel/planner/intent-parser.js");
    const intent = parseIntentRuleBased("Create CRUD for Post");
    expect(intent.action).toBe("create_crud");
    expect(intent.entity).toBe("Post");
    expect(intent.entity).not.toBe("Create");
  });

  it("Add API for Comment → Comment", async () => {
    const { parseIntentRuleBased } = await import("../domains/laravel/planner/intent-parser.js");
    const intent = parseIntentRuleBased("Add API for Comment");
    expect(intent.action).toBe("create_api");
    expect(intent.entity).toBe("Comment");
    expect(intent.entity).not.toBe("Add");
  });

  it("中文意图仍然正确", async () => {
    const { parseIntentRuleBased } = await import("../domains/laravel/planner/intent-parser.js");
    const intent = parseIntentRuleBased("给文章加 CRUD");
    expect(intent.action).toBe("create_crud");
    expect(intent.entity).toBe("Post");
  });

  it("多实体时仍取动作关键字之前的那个", async () => {
    const { parseIntentRuleBased } = await import("../domains/laravel/planner/intent-parser.js");
    const intent = parseIntentRuleBased("Create Post and Comment CRUD");
    expect(intent.entity).toBe("Comment");
  });
});
