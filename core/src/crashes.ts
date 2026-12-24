import type { Logger } from "./logger";
import { later, type Cancel } from "./util";

/**
 * Recent JavaScript crashes (Discord's "Something went wrong" screen), for the
 * Crashes page in Settings > Fushicho > Logs. Kept in `crashes.json` in
 * Fushicho's folder, newest last, at most MAX_CRASHES, so they survive a
 * restart. Each entry names the plugin file when a stack frame points into
 * the plugins folder, and the code of a "Minified React error #N".
 */

export const CRASHES_FILE = "crashes.json";
export const MAX_CRASHES = 20;
const SAVE_DELAY_MS = 500;
const MAX_TEXT = 2000;

export interface CrashEntry {
  /** Date.now() when it was seen. */
  at: number;
  /** "Name: message" of the error. */
  message: string;
  /** First lines of its stack, or "". */
  stack: string;
  /** The plugin file (e.g. "vd-foo.js") of the first stack frame in the plugins folder, or null. */
  plugin: string | null;
  /** N in "Minified React error #N", or null. */
  reactError: number | null;
  /** Discord's version, or null. */
  discord: string | null;
}

/** The plugin file named by the first stack frame inside Fushicho's plugins folder, or null. */
export function pluginFromStack(stack: unknown): string | null {
  if (typeof stack !== "string") return null;
  const m = /\/fushicho\/plugins\/([^\/\s:()]+\.js)\b/.exec(stack);
  return m ? m[1] : null;
}

/** N in "Minified React error #N", or null. */
export function reactErrorCode(message: unknown): number | null {
  if (typeof message !== "string") return null;
  const m = /Minified React error #(\d{1,5})/.exec(message);
  return m ? Number(m[1]) : null;
}

/** One line on a minified React error: its number, and where its full text is. */
export function reactErrorNote(code: number): string {
  return "React error #" + code + ". React leaves its message out of Discord's build; the full text is at react.dev/errors/" + code;
}

function cut(text: unknown): string {
  if (typeof text !== "string") return "";
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "…" : text;
}

function validEntry(e: any): boolean {
  return !!e && typeof e === "object" && typeof e.at === "number" && typeof e.message === "string";
}

/** An entry from the file with every field of the right type (the Crashes page reads them as such). */
function fromFile(e: any): CrashEntry {
  return {
    at: e.at,
    message: cut(e.message),
    stack: cut(e.stack),
    plugin: typeof e.plugin === "string" ? e.plugin : null,
    reactError: typeof e.reactError === "number" && isFinite(e.reactError) ? e.reactError : null,
    discord: typeof e.discord === "string" ? e.discord : null,
  };
}

export interface CrashHistory {
  /** Reads earlier starts' crashes from the file (once Discord is ready, off the start path). */
  load(): void;
  /** Adds a crash (from crashLog). */
  record(message: string, stack: string, discord: string | null): CrashEntry;
  /** Newest first. */
  list(): CrashEntry[];
  /** Empties the list and the file. */
  clear(): void;
}

interface FsBridge {
  call(method: string, ...args: unknown[]): Promise<any>;
  readonly available: boolean;
}

export function createCrashHistory(bridge: FsBridge, log: Logger): CrashHistory {
  let entries: CrashEntry[] = [];
  let cleared = false;
  let timer: Cancel | null = null; // set while a save is due; it writes what the list holds then
  // The file is written only after it was read, so earlier crashes aren't overwritten.
  let state: "unread" | "reading" | "read" = "unread";
  let savePending = false;
  // False after a read that failed (not a missing file): this start's crashes then stay in
  // memory, so the earlier ones in the file aren't overwritten. Clearing still writes.
  let writable = true;

  function doneReading(): void {
    state = "read";
    if (savePending) save();
  }

  function save(): void {
    if (state !== "read") {
      savePending = true;
      if (state === "unread") load();
      return;
    }
    savePending = false;
    // Not pushed back by the next crash: in a crash loop Discord may close before it's quiet.
    if (timer) return;
    timer = later(function () {
      timer = null;
      if (!bridge.available || (!writable && !cleared)) return;
      bridge.call("fs.write", CRASHES_FILE, JSON.stringify(entries)).then(undefined, function (e: unknown) {
        log.warn("crashes: could not save " + CRASHES_FILE + ":", e);
      });
    }, SAVE_DELAY_MS);
  }

  function unreadable(e: unknown): void {
    writable = false;
    log.warn("crashes: could not read " + CRASHES_FILE + "; this start's crashes are kept in memory only, so the file isn't overwritten:", e);
    doneReading();
  }

  /** Reads earlier starts' crashes; ones seen before the file was read are kept after them. */
  function load(): void {
    if (state !== "unread") return;
    state = "reading";
    try {
      if (!bridge.available) {
        state = "unread";
        return;
      }
      bridge.call("fs.read", CRASHES_FILE).then(function (text: unknown) {
        if (!cleared && typeof text === "string" && text) {
          let old: unknown;
          try {
            old = JSON.parse(text);
          } catch (_) {
            log.warn("crashes: " + CRASHES_FILE + " is not valid JSON; starting a new list");
            old = null;
          }
          if (Array.isArray(old)) entries = old.filter(validEntry).map(fromFile).concat(entries).slice(-MAX_CRASHES);
        }
        doneReading();
      }, function (e: unknown) {
        // A missing file reads as null; this is a failed read.
        unreadable(e);
      });
    } catch (e) {
      unreadable(e);
    }
  }

  return {
    load: load,
    record: function (message, stack, discord) {
      const entry: CrashEntry = {
        at: Date.now(),
        message: cut(message),
        stack: cut(stack),
        plugin: pluginFromStack(stack),
        reactError: reactErrorCode(message),
        discord: discord,
      };
      entries.push(entry);
      if (entries.length > MAX_CRASHES) entries = entries.slice(-MAX_CRASHES);
      save();
      return entry;
    },
    list: function () {
      return entries.slice().reverse();
    },
    clear: function () {
      entries = [];
      cleared = true;
      save();
    },
  };
}
