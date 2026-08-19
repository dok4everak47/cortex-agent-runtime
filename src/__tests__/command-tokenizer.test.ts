import { describe, it } from "node:test"
import assert from "node:assert"
import { tokenizeCommand, runCommand } from "../core/mcp.js"

describe("tokenizeCommand — shell-injection safe tokenizer", () => {
  it("splits simple commands on whitespace", () => {
    assert.deepStrictEqual(tokenizeCommand("migrate --seed"), ["migrate", "--seed"])
  })

  it("collapses repeated whitespace and trims", () => {
    assert.deepStrictEqual(tokenizeCommand("  migrate   --seed  "), ["migrate", "--seed"])
  })

  it("handles double quotes with spaces", () => {
    assert.deepStrictEqual(tokenizeCommand(`make:model "Foo Bar"`), ["make:model", "Foo Bar"])
  })

  it("handles single quotes literally (no expansion)", () => {
    assert.deepStrictEqual(
      tokenizeCommand(`make:model '$(whoami)'`),
      ["make:model", "$(whoami)"],
    )
  })

  it("treats backticks as literal characters, not command substitution", () => {
    assert.deepStrictEqual(tokenizeCommand("migrate `id`"), ["migrate", "`id`"])
  })

  it("treats ; as part of a token (never a command separator)", () => {
    const tokens = tokenizeCommand("migrate; rm -rf /")
    assert.deepStrictEqual(tokens, ["migrate;", "rm", "-rf", "/"])
    // First token is "migrate;" — artisan policy rejects it as not-whitelisted,
    // and even if it passed, execFileSync would try to exec a binary literally
    // named "migrate;" — no shell means no chaining.
  })

  it("treats && as regular tokens (no operator)", () => {
    const tokens = tokenizeCommand("test --filter FooTest && echo pwned")
    assert.deepStrictEqual(tokens, ["test", "--filter", "FooTest", "&&", "echo", "pwned"])
  })

  it("does not expand $VAR or $(...)", () => {
    assert.deepStrictEqual(
      tokenizeCommand("migrate --path=$HOME"),
      ["migrate", "--path=$HOME"],
    )
    assert.deepStrictEqual(
      tokenizeCommand("migrate --path=$(echo pwned)"),
      ["migrate", "--path=$(echo", "pwned)"],
    )
  })

  it("handles backslash escapes outside quotes", () => {
    assert.deepStrictEqual(tokenizeCommand(`foo\\ bar`), ["foo bar"])
  })

  it("returns [] for empty or whitespace-only input", () => {
    assert.deepStrictEqual(tokenizeCommand(""), [])
    assert.deepStrictEqual(tokenizeCommand("   \t\n  "), [])
  })

  it("passes through arguments to execFileSync without shell interpretation", () => {
    // Use node itself as the "binary" to print argv so we can assert what was
    // actually received. If a shell were involved, `$(echo PWNED)` would be
    // expanded to "PWNED"; with execFileSync it arrives literally.
    const script = "console.log(JSON.stringify(process.argv.slice(1)))"
    const out = runCommand(
      ["node", "-e", script, "safe", "$(echo PWNED)", "; echo NOPE"],
    )
    const argv = JSON.parse(out) as string[]
    assert.deepStrictEqual(argv, ["safe", "$(echo PWNED)", "; echo NOPE"])
  })

  it("string-form input also goes through tokenizer (no shell)", () => {
    const script = "console.log(JSON.stringify(process.argv.slice(1)))"
    // Tokenized: [node, -e, script, "safe;rm"]
    const out = runCommand(`node -e "${script.replace(/"/g, '\\"')}" "safe;rm"`)
    const argv = JSON.parse(out) as string[]
    assert.ok(argv.includes("safe;rm"), `expected literal "safe;rm" in argv, got ${JSON.stringify(argv)}`)
    assert.ok(!argv.includes("rm"), `shell metacharacter was interpreted: ${JSON.stringify(argv)}`)
  })
})
