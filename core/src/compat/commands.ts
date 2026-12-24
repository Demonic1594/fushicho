import type { Logger } from "../logger";
import type { Patcher, Unpatch } from "../patcher";
import { errorMessage } from "../util";
import type { Eager } from "./eager";

/**
 * `vendetta.commands.registerCommand`: a client-side slash command, added to
 * what Discord's `getBuiltInCommands` returns through the plugin's own patch,
 * so it disappears when the plugin stops. When `execute` returns a message
 * (an object with `content`), it is sent to the channel the command ran in;
 * a plugin that answers privately calls Discord's `sendBotMessage` itself
 * (found with `findByProps("sendBotMessage")`), and what that returns is not
 * sent again.
 *
 * Every run is logged (which command, the channel, what it returned), and a
 * command that fails shows a toast, so a command that seems to do nothing
 * leaves a trace in loader.log.
 *
 * UNVERIFIED ON A DEVICE: Discord's command fields (type 1 = chat input,
 * inputType 0 = built in) follow what the Vendetta family sets.
 */

const CHAT = 1;
const BUILT_IN = 0;
let nextId = 1;

/** @param tag put before each log line (api.discord logs through the plugin's own logger, without one). */
export function createCommands(eager: Pick<Eager, "find" | "filters">, patcher: Patcher, log: Logger, notify?: (text: string) => void, tag = "vendetta: ") {
  function tell(text: string): void {
    if (!notify) return;
    try {
      notify(text);
    } catch (_) {
      /* a toast that can't show changes nothing */
    }
  }
  function commandsModule(): any {
    return eager.find(eager.filters.byProps("getBuiltInCommands"));
  }
  function messages(): any {
    return eager.find(eager.filters.byProps("sendMessage", "receiveMessage"));
  }

  /**
   * The message to send for what `execute` returned: an object with text in
   * `content` (or embeds), with the fields Discord's sendMessage reads filled
   * in. A message Discord already made (sendBotMessage returns one, with an
   * id and an author) and anything else is not sent.
   */
  function outgoing(ret: any): any {
    if (!ret || typeof ret !== "object" || Array.isArray(ret)) return null;
    if (ret.id !== undefined || ret.author !== undefined || ret.channel_id !== undefined) return null;
    const hasText = typeof ret.content === "string" && ret.content.length > 0;
    const hasEmbeds = Array.isArray(ret.embeds) && ret.embeds.length > 0;
    if (!hasText && !hasEmbeds) return null;
    const msg: any = {};
    Object.keys(ret).forEach(function (k) { msg[k] = ret[k]; });
    if (typeof msg.content !== "string") msg.content = "";
    if (msg.tts === undefined) msg.tts = false;
    if (!Array.isArray(msg.invalidEmojis)) msg.invalidEmojis = [];
    if (!Array.isArray(msg.validNonShortcutEmojis)) msg.validNonShortcutEmojis = [];
    return msg;
  }

  /** What a command returned, in a few words, for the log. */
  function resultKind(ret: any): string {
    if (ret === undefined || ret === null) return "returned nothing";
    if (typeof ret !== "object") return "returned a " + typeof ret;
    if (ret.id !== undefined || ret.author !== undefined) return "returned a message Discord already showed";
    return "returned an object with no text to send";
  }

  function registerCommand(command: any): Unpatch {
    if (command == null || typeof command !== "object") throw new TypeError("registerCommand needs a command object");
    if (typeof command.name !== "string" || !command.name) throw new TypeError("registerCommand: the command needs a name");
    if (typeof command.execute !== "function") throw new TypeError("registerCommand: command " + command.name + " needs an execute function");
    const mod = commandsModule();
    if (!mod || typeof mod.getBuiltInCommands !== "function") {
      // Not an error for the plugin: most do more than their command.
      log.warn(tag + "command /" + command.name + " isn't available: Discord's command list was not found in this version");
      let undone = false;
      return function () {
        if (undone) return false;
        undone = true;
        return true;
      };
    }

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
      const name = "/" + command.name;
      const channelId = ctx && ctx.channel && ctx.channel.id;
      log.info(tag + "command " + name + " ran" + (channelId ? " in channel " + channelId : " (Discord gave no channel)"));
      let result: any;
      try {
        result = execute.apply(this, arguments);
      } catch (e) {
        log.error(tag + "command " + name + " failed:", e);
        tell(name + " failed: " + errorMessage(e));
        return undefined;
      }
      Promise.resolve(result).then(function (ret: any) {
        const msg = outgoing(ret);
        if (!msg) {
          log.info(tag + "command " + name + " finished (" + resultKind(ret) + ")");
          return;
        }
        const m = messages();
        if (!channelId) {
          log.warn(tag + "command " + name + " returned a message but Discord gave no channel to send it to");
          tell(name + ": no channel to send its message to");
          return;
        }
        if (!m || typeof m.sendMessage !== "function") {
          log.warn(tag + "command " + name + " returned a message but Discord's sendMessage was not found");
          tell(name + ": Discord's send function was not found");
          return;
        }
        log.info(tag + "command " + name + " finished; sending its message (" + msg.content.length + " characters)");
        // Discord reads its options (the fourth argument) without a look at whether there are any (357.17).
        return m.sendMessage(channelId, msg, undefined, {});
      }).then(undefined, function (e: unknown) {
        log.error(tag + "command " + name + " failed:", e);
        tell(name + " failed: " + errorMessage(e));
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
