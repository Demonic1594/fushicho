import { G } from "./env";

/**
 * Logging that works at every stage of Discord's boot:
 *  1. `nativeLoggingHook(text, level)` - installed by React Native's host before
 *     any script runs; writes to logcat under the "ReactNativeJS" tag.
 *  2. `console` - only exists once React Native's InitializeCore has run.
 *  3. `print` - Hermes' own command line shell (used by our Hermes smoke test).
 * Logging never throws.
 */
export interface Logger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

type Level = "debug" | "info" | "warn" | "error";

// Same numbers React Native's console polyfill passes to nativeLoggingHook.
const LEVELS: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const MAX_TEXT = 4000;

function describe(value: unknown): string {
  try {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack ? String(value.stack) : value.name + ": " + value.message;
    if (value === undefined) return "undefined";
    if (typeof value === "function") return "[function " + ((value as Function).name || "anonymous") + "]";
    if (typeof value === "symbol" || typeof value === "bigint") return String(value);
    if (value !== null && typeof value === "object") {
      const json = JSON.stringify(value);
      if (json !== undefined) return json.length > MAX_TEXT ? json.slice(0, MAX_TEXT) + "…" : json;
    }
    return String(value);
  } catch (_) {
    try {
      return Object.prototype.toString.call(value);
    } catch (_e) {
      return "[unprintable]";
    }
  }
}

function emit(level: Level, text: string): void {
  try {
    if (typeof G.nativeLoggingHook === "function") {
      G.nativeLoggingHook(text, LEVELS[level]);
      return;
    }
  } catch (_) {
    /* fall through */
  }
  try {
    const c = G.console;
    if (c && typeof c[level] === "function") {
      c[level](text);
      return;
    }
    if (c && typeof c.log === "function") {
      c.log(text);
      return;
    }
  } catch (_) {
    /* fall through */
  }
  try {
    if (typeof G.print === "function") G.print(text);
  } catch (_) {
    /* nothing left to try */
  }
}

export function createLogger(tag?: string): Logger {
  const prefix = "[Fushicho" + (tag ? ":" + tag : "") + "] ";
  function write(level: Level, args: ArrayLike<unknown>): void {
    let text = prefix;
    for (let i = 0; i < args.length; i++) text += (i ? " " : "") + describe(args[i]);
    emit(level, text);
  }
  return {
    debug: function () { write("debug", arguments); },
    info: function () { write("info", arguments); },
    warn: function () { write("warn", arguments); },
    error: function () { write("error", arguments); },
  };
}
