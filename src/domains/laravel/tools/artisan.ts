import { runArtisan } from "../mcp.js"
import { success, failure } from "../../../core/tool-helper.js"
import { defaultPolicy } from "../security/policy.js"
import { validateArguments } from "../security/command-validator.js"

export const ALLOWED_ARTISAN_COMMANDS = defaultPolicy.getAllowedCommands()

/**
 * 命令是否允许执行。
 *
 * 需要**同时**过策略（命令名白名单/黑名单）与参数校验（危险参数），
 * 之前只查了策略，于是任何调用这个判断的地方都放过了 `migrate --force`。
 */
export function isArtisanAllowed(command: string): boolean {
  return defaultPolicy.evaluate(command).allowed && validateArguments(command).allowed
}

export function executeArtisan(args: Record<string, unknown>) {
  try {
    const command = String(args.command ?? "")
    if (!command) {
      return failure("artisan", new Error("'command' argument is required"))
    }

    const decision = defaultPolicy.evaluate(command)
    if (!decision.allowed) {
      return failure("artisan", new Error(`command '${command.trim().split(/\s+/)[0]}' is not allowed. Allowed commands: ${ALLOWED_ARTISAN_COMMANDS.join(", ")}`))
    }

    const argCheck = validateArguments(command)
    if (!argCheck.allowed) {
      return failure("artisan", new Error(`command rejected: ${argCheck.reason}`))
    }

    return success(runArtisan(command))
  } catch (err) {
    return failure("artisan", err)
  }
}
