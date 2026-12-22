import { describe, it, expect } from "vitest";
import { verifyOutcome, verifyList } from "../domains/orchestration/state/verify.js";
import { deriveState } from "../domains/orchestration/tools/task-status.js";

describe("verifyOutcome", () => {
  it("treats a missing or empty verify as 'missing', never 'passed'", () => {
    expect(verifyOutcome(undefined)).toBe("missing");
    expect(verifyOutcome(null)).toBe("missing");
    expect(verifyOutcome([])).toBe("missing");
    expect(verifyOutcome("nonsense")).toBe("missing");
    expect(verifyList("nonsense")).toEqual([]);
  });

  it("requires every entry to exit 0", () => {
    expect(verifyOutcome([{ exitCode: 0 }])).toBe("passed");
    expect(verifyOutcome([{ exitCode: 0 }, { exitCode: 0 }])).toBe("passed");
    expect(verifyOutcome([{ exitCode: 0 }, { exitCode: 1 }])).toBe("failed");
    expect(verifyOutcome([{ command: "x" }])).toBe("failed");
  });
});

describe("deriveState", () => {
  it("reports BLOCKED (not WAITING_HUMAN) when VERIFYING has no verify entries", () => {
    expect(deriveState({ status: "VERIFYING", verify: [] })).toBe("BLOCKED");
    expect(deriveState({ status: "VERIFYING" })).toBe("BLOCKED");
  });

  it("reports WAITING_HUMAN when verification passed", () => {
    expect(deriveState({ status: "VERIFYING", verify: [{ exitCode: 0 }] })).toBe("WAITING_HUMAN");
  });

  it("reports BLOCKED when verification failed", () => {
    expect(deriveState({ status: "VERIFYING", verify: [{ exitCode: 1 }] })).toBe("BLOCKED");
  });
});
