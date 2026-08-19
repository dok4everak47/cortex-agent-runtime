import { after, before, test } from "node:test";
import assert from "node:assert";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { SCENARIOS } from "./scenarios.js";
import {
  formatChecks,
  prepareTestProject,
  runScenario,
  teardownTestProject,
} from "./runner.js";

// E2E golden benchmark. Requires a real Laravel project as the source:
//   - default: sibling directory `../blog` (relative to this repo)
//   - override with GOLDEN_SOURCE_PROJECT=/path/to/laravel
//
// Each scenario runs against a fresh throwaway copy of the source project, so
// the source is never modified. Run manually:
//   npx vitest run src/__tests__/golden/golden.test.ts
//   GOLDEN_SOURCE_PROJECT=/path/to/laravel npx vitest run src/__tests__/golden/golden.test.ts

function defaultSource(): string {
  return resolve(process.cwd(), "..", "blog");
}

function hasPhp(): boolean {
  try {
    execFileSync("php", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const sourceProject = process.env.GOLDEN_SOURCE_PROJECT || defaultSource();
const phpAvailable = hasPhp();
const sourceAvailable = existsSync(sourceProject);
let projectPath = "";

before(() => {
  if (!phpAvailable || !sourceAvailable) return;
  projectPath = prepareTestProject(sourceProject);
});

after(() => {
  if (projectPath) teardownTestProject(projectPath);
});

const runOrSkip: typeof test = phpAvailable && sourceAvailable ? test : test.skip;
const skipReason = !phpAvailable
  ? "(skipped: php not found on PATH)"
  : "(skipped: GOLDEN_SOURCE_PROJECT not found)";

for (const scenario of SCENARIOS) {
  runOrSkip(`golden:${scenario.id} ${scenario.name} ${skipReason}`, async () => {
    const result = await runScenario(scenario, projectPath);
    assert.ok(result.passed, formatChecks(result));
  });
}
