import type { Logger } from "../logger";
import type { Patcher, Unpatch } from "../patcher";
import type { Eager } from "./eager";

/**
 * `vendetta.commands.registerCommand`: a client-side slash command, added to
 * what Discord's `getBuiltInCommands` returns through the plugin's own patch,
 * so it disappears when the plugin stops. When `execute` returns a message
 * (an object with `content`), it is sent to the channel the command ran in.
 *
 * UNVERIFIED ON A DEVICE: Discord's command fields (type 1 = chat input,
 * inputType 0 = built in) follow what the Vendetta family sets.
 */

const CHAT = 1;
const BUILT_IN = 0;
let nextId = 1;

export function createCommands(eager: Eager, patcher: Patcher, log: Logger) {
  function commandsModule(): any {
    return eager.find(eager.filters.byProps("getBuiltInCommands"));
  }
  function messages(): any {
    return eager.find(eager.filters.byProps("sendMessage", "receiveMessage"));
  }

  function registerCommand(command: any): Unpatch {
    if (command == null || typeof command !== "object") throw new TypeError("registerCommand needs a command object");
    if (typeof command.name !== "string" || !command.name) throw new TypeError("registerCommand: the command needs a name");
    if (typeof command.execute !== "function") throw new TypeError("registerCommand: command " + command.name + " needs an execute function");
    const mod = commandsModule();
    if (!mod || typeof mod.getBuiltInCommands !== "function") throw new Error("registerCommand: Discord's command list was not found in this version");

    command.id = String(-(900000 + nextId++));
    if (command.applicationId === undefined) command.applicationId = "-1";
    if (command.type === undefined) command.type = CHAT;
    command.inputType = BUILT_IN;
    if (command.displayName === undefined) command.displayName = command.name;
    if (command.untranslatedName === undefined) command.untranslatedName = command.name;
    if (command.displayDescription === undefined) command.displayDescription = command.description;
    if (command.untranslatedDescription === undefined) command.untranslatedDescription = command.description;
    if (Array.isArray(command.options)) {
      command.options.forEach(function (o: any) {
        if (o && typeof o === "object") {
          if (o.displayName === undefined) o.displayName = o.name;
          if (o.displayDescription === undefined) o.displayDescription = o.description;
        }
      });
    }
    const execute = command.execute;
    command.execute = function (this: any, args: any, ctx: any) {
      let result: any;
      try {
        result = execute.apply(this, arguments);
      } catch (e) {
        log.error("vendetta: command /" + command.name + " failed:", e);
        return undefined;
      }
      Promise.resolve(result).then(function (ret: any) {
        if (!ret || typeof ret !== "object") return;
        const channelId = ctx && ctx.channel && ctx.channel.id;
        const m = messages();
        if (channelId && m && typeof m.sendMessage === "function") m.sendMessage(channelId, ret);
      }).then(undefined, function (e: unknown) {
        log.error("vendetta: command /" + command.name + " failed:", e);
      });
      return undefined;
    };

    return patcher.after(mod, "getBuiltInCommands", function (args: any[], result: any) {
      if (!Array.isArray(result)) return undefined;
      const type = args[0];
      const fits = Array.isArray(type) ? type.indexOf(command.type) !== -1 : type === undefined || type === command.type;
      return fits ? result.concat([command]) : undefined;
    });
  }

  return { registerCommand: registerCommand };
}
