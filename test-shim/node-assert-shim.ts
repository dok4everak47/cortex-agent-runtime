// node:assert → chai subset, exported on a default + namespace shape that
// matches node:assert closely enough for the existing test files.
import { assert as chaiAssert } from "vitest";

const { expect } = await import("vitest");

type AssertFn = (value: unknown, message?: string) => void;

const ok: AssertFn = (value, message) => {
  if (!value) throw new Error(message ?? `Expected value to be truthy: ${String(value)}`);
};

const equal = (actual: unknown, expected: unknown, message?: string) => {
  // node:assert.equal uses == semantics; chai's equals is strict.
  // For our tests, strict equality is fine and less error-prone.
  expect(actual, message).toStrictEqual(expected);
};

const deepEqual = (actual: unknown, expected: unknown, message?: string) => {
  expect(actual, message).toEqual(expected);
};

const notEqual = (actual: unknown, expected: unknown, message?: string) => {
  expect(actual, message).not.toStrictEqual(expected);
};

const rejects = async (
  fnOrPromise: (() => Promise<unknown>) | Promise<unknown>,
  message?: string,
) => {
  const p = typeof fnOrPromise === "function" ? fnOrPromise() : fnOrPromise;
  await expect(p, message).rejects.toThrow();
};

const doesNotReject = async (
  fnOrPromise: (() => Promise<unknown>) | Promise<unknown>,
  message?: string,
) => {
  const p = typeof fnOrPromise === "function" ? fnOrPromise() : fnOrPromise;
  await expect(p, message).resolves.toBeDefined();
};

const assert = Object.assign(ok, {
  ok,
  equal,
  deepEqual,
  notEqual,
  strictEqual: equal,
  deepStrictEqual: deepEqual,
  rejects,
  doesNotReject,
  fail: (message?: string) => {
    throw new Error(message ?? "assert.fail called");
  },
  ifError: (err: unknown) => {
    if (err) throw err;
  },
  match: (actual: string, regexp: RegExp) => {
    expect(actual).toMatch(regexp);
  },
});

// Re-export chai's `assert` for anything we don't explicitly wrap, then
// overlay our shim methods so callers see node-like names.
const shim = new Proxy(chaiAssert, {
  get(target, prop, receiver) {
    if (prop in assert) return (assert as Record<string | symbol, unknown>)[prop];
    return Reflect.get(target, prop, receiver);
  },
});

export default shim;
export {
  ok,
  equal,
  deepEqual,
  notEqual,
  equal as strictEqual,
  deepEqual as deepStrictEqual,
  rejects,
  doesNotReject,
};
