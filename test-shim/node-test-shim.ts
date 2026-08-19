// Lightweight node:test → vitest shim. Lets tests written for node's built-in
// test runner (`describe`/`it`/`before`/`after`/`beforeEach`/`afterEach`) keep
// working under vitest without source changes.
import {
  describe,
  it,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";

export { describe, it, beforeEach, afterEach };

// node:test exposes `test` as both a standalone function and an object with
// `test(...)`, `test.describe(...)`, `test.before(...)`, etc. We build it via
// a Proxy because vitest's `it` is a function whose static members may be
// non-writable.
const testFn = new Proxy(it, {
  get(target, prop) {
    switch (prop) {
      case "describe": return describe;
      case "it": return it;
      case "before": return beforeAll;
      case "after": return afterAll;
      case "beforeEach": return beforeEach;
      case "afterEach": return afterEach;
      default:
        return (target as unknown as Record<string | symbol, unknown>)[prop];
    }
  },
}) as typeof it & {
  describe: typeof describe;
  it: typeof it;
  before: typeof beforeAll;
  after: typeof afterAll;
};

export const test = testFn;

// node:test calls hooks `before`/`after`; alias them.
export const before = beforeAll;
export const after = afterAll;

// Minimal mock surface. The suite no longer uses mock.module/mock.method —
// those have been migrated to vi.mock/vi.spyOn. This stub only exists so
// imports don't break if any file still references `mock`.
export const mock = {
  fn: <T extends (...args: never[]) => unknown>(impl?: T) => vi.fn(impl),
  method: () => {
    throw new Error("mock.method is not supported; use vi.spyOn instead");
  },
  module: () => {
    throw new Error("mock.module is not supported; use vi.mock instead");
  },
  restoreAll: () => vi.restoreAllMocks(),
};

export default { describe, it, before, after, beforeEach, afterEach, mock };
