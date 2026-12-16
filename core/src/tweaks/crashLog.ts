import { pluginFromStack, reactErrorCode, reactErrorNote } from "../crashes";
import { errorMessage, type Cancel } from "../util";
import { boundaryError, isErrorBoundary } from "./errorBoundary";
import type { TweakDef } from "./index";

/**
 * crashLog: writes the error behind Discord's "Something went wrong" screen,
 * and Discord modules that fail to load, to Fushicho's log. Log only: nothing
 * is swallowed and nothing on screen changes.
 */

const STACK_LINES = 15;
const COMPONENT_LINES = 30;
const MAX_MODULE_ERRORS = 10;
const MAX_FORCED_ERRORS = 3;

function lines(text: unknown, max: number): string {
  if (typeof text !== "string" || !text) return "";
  const all = text.split("\n").filter(function (l) { return l.trim() !== ""; });
  return all.slice(0, max).join("\n") + (all.length > max ? "\n… " + (all.length - max) + " more lines" : "");
}

export function describeError(e: unknown): string {
  try {
    if (e && typeof e === "object") {
      const name = typeof (e as Error).name === "string" ? (e as Error).name : "Error";
      return name + ": " + errorMessage(e);
    }
  } catch (_) {
    /* fall through */
  }
  return errorMessage(e);
}

export function createCrashLog(deps: {
  onModuleError(fn: (id: unknown, error: unknown, forced: boolean) => void): Cancel;
  discordVersion: string | null;
  /** Keeps the crash for the Crashes page (crashes.ts). */
  record?(message: string, stack: string): void;
}): TweakDef {
  let screens = 0;
  let moduleErrors = 0;
  let forcedErrors = 0;
  return {
    id: "crashLog",
    name: "Log Discord's crashes",
    description: "Writes the error behind Discord's \"Something went wrong\" screen, and Discord modules that fail to load, to Fushicho's logs. Changes nothing on screen.",
    default: true,
    group: "stability",
    targets: [{ name: "ErrorBoundary" }, { name: "moduleErrors" }],
    status: function () {
      const parts: string[] = [];
      if (screens) parts.push(screens + " crash screen" + (screens === 1 ? "" : "s"));
      if (moduleErrors) parts.push(moduleErrors + " module error" + (moduleErrors === 1 ? "" : "s"));
      if (forcedErrors) parts.push(forcedErrors + " early load" + (forcedErrors === 1 ? "" : "s") + " for plugins failed");
      return parts.length ? "Logged " + parts.join(", ") + " this session" : "";
    },
    apply: function (ctx) {
      const logged = new WeakSet<object>();
      let lastPrimitive: unknown;
      const patched: object[] = [];
      ctx.onEach(isErrorBoundary, function (cls: any) {
        const proto = cls.prototype;
        if (patched.indexOf(proto) !== -1) return;
        patched.push(proto);
        ctx.patcher.after(proto, "render", function (this: any) {
          const error = boundaryError(this);
          if (error === undefined) return undefined;
          if (error !== null && typeof error === "object") {
            if (logged.has(error)) return undefined;
            logged.add(error);
          } else {
            if (error === lastPrimitive) return undefined;
            lastPrimitive = error;
          }
          screens++;
          let info: any;
          try {
            info = this.state.info || this.state.errorInfo;
          } catch (_) {
            info = undefined;
          }
          let rawStack: unknown;
          try {
            rawStack = error && typeof error === "object" ? (error as Error).stack : "";
          } catch (_) {
            rawStack = "";
          }
          const stack = lines(rawStack, STACK_LINES);
          const components = lines(info && info.componentStack, COMPONENT_LINES);
          const message = describeError(error);
          const plugin = pluginFromStack(rawStack);
          const code = reactErrorCode(message);
          ctx.log.warn("crashLog: Discord showed its error screen" + (deps.discordVersion ? " (Discord " + deps.discordVersion + ")" : "") + ": " +
            message + (plugin ? "\nplugin file in the stack: " + plugin : "") + (code !== null ? "\n" + reactErrorNote(code) : "") +
            (stack ? "\n" + stack : "") + (components ? "\ncomponent stack:\n" + components : ""));
          if (deps.record) {
            try {
              deps.record(message, typeof rawStack === "string" ? rawStack : "");
            } catch (e) {
              ctx.log.warn("crashLog: could not keep the crash for the Crashes page:", e);
            }
          }
          return undefined;
        });
        ctx.found("ErrorBoundary", "class named ErrorBoundary");
      });

      ctx.onDispose(deps.onModuleError(ctx.guard(function (id: unknown, error: unknown, forced: boolean) {
        if (forced) {
          // A module a Vendetta plugin's finder loaded early (often one for iOS
          // or another platform, whose native part this phone doesn't have):
          // Discord itself never asked for it, so it isn't a crash.
          forcedErrors++;
          if (forcedErrors <= MAX_FORCED_ERRORS) {
            ctx.log.info("crashLog: module " + String(id) + " couldn't load early for a plugin's lookup (not a Discord error): " + describeError(error));
          } else if (forcedErrors === MAX_FORCED_ERRORS + 1) {
            ctx.log.info("crashLog: more modules couldn't load early for plugin lookups; not logging more this start");
          }
          return;
        }
        moduleErrors++;
        if (moduleErrors <= MAX_MODULE_ERRORS) {
          ctx.log.warn("crashLog: module " + String(id) + " threw during init: " + describeError(error));
        } else if (moduleErrors === MAX_MODULE_ERRORS + 1) {
          ctx.log.warn("crashLog: more modules failed to load; not logging more this start");
        }
      })));
      ctx.found("moduleErrors", "Fushicho's module wrapper");
    },
  };
}
