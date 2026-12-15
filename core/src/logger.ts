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

// The last lines this core logged, so they can be saved to a file on the
// phone (logs/core.log). Shared by every logger.
const RECENT_MAX = 400;
const recent: string[] = [];
const lineListeners: Array<() => void> = [];

function twoDigits(n: number, width: number): string {
  let s = String(n);
  while (s.length < width) s = "0" + s;
  return s;
}

const RECENT_LINE_MAX = 2000;
let totalLines = 0; // lines ever remembered, to find the new ones

function remember(level: Level, text: string): void {
  // Debug lines stay in logcat only: they can carry full URLs and are too chatty for a file.
  if (level === "debug") return;
  try {
    if (text.length > RECENT_LINE_MAX) text = text.slice(0, RECENT_LINE_MAX) + " [cut]";
    const d = new Date();
    const stamp = twoDigits(d.getHours(), 2) + ":" + twoDigits(d.getMinutes(), 2) + ":" +
      twoDigits(d.getSeconds(), 2) + "." + twoDigits(d.getMilliseconds(), 3);
    recent.push(stamp + " " + level.charAt(0).toUpperCase() + " " + text);
    totalLines++;
    if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
    for (let i = 0; i < lineListeners.length; i++) {
      try {
        lineListeners[i]();
      } catch (_) {
        /* a listener never breaks logging */
      }
    }
  } catch (_) {
    /* logging never throws */
  }
}

/** A copy of the most recent log lines, oldest first. */
export function recentLog(): string[] {
  return recent.slice();
}

/** How many lines have been logged so far (debug lines aside). */
export function logLineCount(): number {
  return totalLines;
}

/** The lines logged after the first `count` lines, as far as the recent buffer still holds them. */
export function logLinesAfter(count: number): string[] {
  const missing = totalLines - count;
  if (missing <= 0) return [];
  return recent.slice(Math.max(0, recent.length - missing));
}

/** Calls fn after every new log line (used to save the log file). */
export function onLogLine(fn: () => void): void {
  lineListeners.push(fn);
}

function emit(level: Level, text: string): void {
  remember(level, text);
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
