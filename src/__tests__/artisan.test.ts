import { describe, it } from "node:test"
import assert from "node:assert"
import { isArtisanAllowed, ALLOWED_ARTISAN_COMMANDS, executeArtisan } from "../domains/laravel/tools/artisan.js"

describe("artisan – isArtisanAllowed (pure function)", () => {
  it("allows whitelisted commands", () => {
    const allowed = ["migrate", "make:model Post", "route:list --json", "test", "env"]
    for (const cmd of allowed) {
      assert.ok(isArtisanAllowed(cmd), `expected '${cmd}' to be allowed`)
    }
  })

  it("rejects non-whitelisted commands", () => {
    const denied = ["db:wipe", "down", "up", "package:discover", "storage:link"]
    for (const cmd of denied) {
      assert.ok(!isArtisanAllowed(cmd), `expected '${cmd}' to be denied`)
    }
  })

  it("checks the arguments too, not just the command name", () => {
    // 这条以前断言的是 `migrate --force` 被允许 —— 那是把漏洞写成了期望行为。
    // `isArtisanAllowed` 是「能不能执行」的总闸，命令名与参数都必须过。
    assert.ok(isArtisanAllowed("migrate"))
    assert.ok(!isArtisanAllowed("migrate --force"), "危险参数必须被拦下")
    assert.ok(!isArtisanAllowed('migrate --fo"rce"'), "分词后才成形的 --force 也要拦")
    assert.ok(!isArtisanAllowed("evil --migrate"))
  })
})

describe("artisan – ALLOWED_ARTISAN_COMMANDS list", () => {
  it("includes essential commands", () => {
    const essentials = ["migrate", "route:list", "test", "env", "cache:clear"]
    for (const cmd of essentials) {
      assert.ok(ALLOWED_ARTISAN_COMMANDS.includes(cmd), `expected '${cmd}' to be in the whitelist`)
    }
  })
})

describe("artisan – executeArtisan (error handling)", () => {
  it("returns error for empty command", () => {
    const result = executeArtisan({ command: "" })
    assert.ok(result.content[0].text.includes("Error"))
  })

  it("returns error for missing command argument", () => {
    const result = executeArtisan({})
    assert.ok(result.content[0].text.includes("Error"))
  })

  it("returns error for disallowed command without calling execSync", () => {
    const result = executeArtisan({ command: "db:wipe" })
    assert.ok(result.content[0].text.includes("not allowed"))
  })
})
