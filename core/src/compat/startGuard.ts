import type { Logger } from "../logger";
import { errorMessage, later } from "../util";
import type { FileIo } from "./storage";

/**
 * Crash-loop protection for Vendetta-format plugins, in the spirit of the
 * loader's native start guard (home/native-pending): a file in Fushicho's
 * folder, written through the bridge, says which plugins are starting.
 *
 *  - Before a plugin's code runs, it is written down as "running" and the
 *    write is waited for, so it is on disk if Discord dies right then.
 *    Plugins' code runs one at a time (compat/index.ts), so this names one.
 *  - When its start finished it is "after" for AFTER_MS, then taken out.
 *  - At the next start, a plugin still written down means Discord's process
 *    ended while it was starting or just after. A "running" one, or the only
 *    one written down, is turned off ("turned off after a crash"); when
 *    several were only "after", each gets a strike and two strikes in a row
 *    turn it off. A clean start clears the strikes.
 *
 * Reload Discord, and leaving Discord (timers stop in the background, and it may
 * be closed from there), take the "after" ones out: that is no crash. Back in
 * Discord, they are written down again for the time they had left. A plugin
 * whose start is still running stays written down, so one that reloads Discord
 * while it starts can't do so for ever.
 *
 * Nothing here blocks Discord: when the bridge can't write, plugins start as
 * before (without this protection) and the log says so once.
 */

export const START_GUARD_FILE = "vendetta/start-guard.json";
/** How long after its start a plugin still counts as "starting" for a crash. */
export const AFTER_MS = 8000;
/** Strikes a plugin collects when Discord died with several plugins in their "after" time. */
export const STRIKES_TO_OFF = 2;
/** At most this long a plugin's start waits for its line to be written (a bridge that never answers). */
export const BEGIN_WAIT_MS = 2000;

interface Pending {
  name: string;
  phase: "running" | "after";
  at: number;
}

interface OffNote {
  name: string;
  at: number;
  phase: string;
}

interface GuardFile {
  pending: Record<string, Pending>;
  strikes: Record<string, number>;
  off: Record<string, OffNote>;
}

export interface StartGuard {
  /** Reads the file once; settles also when it can't be read. */
  load(): Promise<void>;
  /** Why the plugin is turned off after a crash (asked once, by its first start this session), or null. Only after load(). */
  blamed(id: string): string | null;
  /** The note for a plugin turned off after a crash (until it starts again), or null. */
  offNote(id: string): string | null;
  /** Ids with a note. */
  offIds(): string[];
  /** Writes the plugin down as starting; resolves once that is on disk (or can't be). */
  begin(id: string, name: string): Promise<void>;
  /** Its start finished: it stays written down for AFTER_MS. */
  started(id: string): void;
  /** It stopped or failed without Discord dying: taken out now. */
  end(id: string): void;
  /** Discord is about to reload or was left: those whose start finished aren't blamed for how it ends. */
  leaving(): void;
  /** Discord is in front again: they are watched for the rest of their time. */
  back(): void;
  /** The plugin was uninstalled. */
  forget(id: string): void;
}

function emptyFile(): GuardFile {
  return { pending: {}, strikes: {}, off: {} };
}

function parse(text: unknown): GuardFile {
  const out = emptyFile();
  if (typeof text !== "string" || !text) return out;
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch (_) {
    return out;
  }
  if (!raw || typeof raw !== "object") return out;
  const own = function (o: any): Record<string, any> { return o && typeof o === "object" && !Array.isArray(o) ? o : {}; };
  const pending = own(raw.pending);
  Object.keys(pending).forEach(function (id) {
    const p = pending[id];
    if (!p || typeof p !== "object") return;
    out.pending[id] = { name: typeof p.name === "string" ? p.name : id, phase: p.phase === "after" ? "after" : "running", at: typeof p.at === "number" ? p.at : 0 };
  });
  const strikes = own(raw.strikes);
  Object.keys(strikes).forEach(function (id) {
    if (typeof strikes[id] === "number" && strikes[id] > 0) out.strikes[id] = Math.floor(strikes[id]);
  });
  const off = own(raw.off);
  Object.keys(off).forEach(function (id) {
    const n = off[id];
    if (!n || typeof n !== "object") return;
    out.off[id] = { name: typeof n.name === "string" ? n.name : id, at: typeof n.at === "number" ? n.at : 0, phase: typeof n.phase === "string" ? n.phase : "running" };
  });
  return out;
}

function when(at: number): string {
  if (!at) return "";
  try {
    const d = new Date(at);
    const pad = function (n: number) { return (n < 10 ? "0" : "") + n; };
    return " (" + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ")";
  } catch (_) {
    return "";
  }
}

function noteText(n: OffNote): string {
  return "Turned off after a crash: Discord closed " + (n.phase === "after" ? "just after " : "while ") + n.name + " was starting" + when(n.at) +
    ". Turn it on to try again.";
}

export function createStartGuard(deps: { io: FileIo; log: Logger; available(): boolean; now?(): number }): StartGuard {
  const log = deps.log;
  const now = deps.now || function () { return Date.now(); };
  let data = emptyFile();
  let loading: Promise<void> | null = null;
  const blamedNow: Record<string, string> = {};
  const timers: Record<string, () => void> = {};
  const startedAt: Record<string, number> = {}; // when the "after" time of those with a timer began
  /** Taken out by leaving(), with the time they had left. */
  let away: Record<string, { p: Pending; left: number }> = {};
  let warned = false;

  let tail: Promise<void> = Promise.resolve();
  let queued: Promise<void> | null = null;
  function save(): Promise<void> {
    if (!deps.available()) {
      if (!warned) log.warn("vendetta: the loader's bridge isn't available, so crash protection for Vendetta plugins is off this start");
      warned = true;
      return Promise.resolve();
    }
    if (queued) return queued;
    const p = tail.then(function () {
      queued = null;
      return deps.io.write(START_GUARD_FILE, JSON.stringify(data));
    }).then(function (ok: unknown) {
      if (ok === false && !warned) {
        warned = true;
        log.warn("vendetta: writing " + START_GUARD_FILE + " failed; crash protection for Vendetta plugins may not work");
      }
    }, function (e: unknown) {
      if (!warned) log.warn("vendetta: writing " + START_GUARD_FILE + " failed:", errorMessage(e));
      warned = true;
    });
    queued = p;
    tail = p;
    return p;
  }

  function decide(previous: GuardFile): boolean {
    const ids = Object.keys(previous.pending);
    if (!ids.length) return false;
    const running = ids.filter(function (id) { return previous.pending[id].phase === "running"; });
    let blamed: string[];
    if (running.length) blamed = running;
    else if (ids.length === 1) blamed = ids;
    else {
      blamed = [];
      ids.forEach(function (id) {
        const n = (data.strikes[id] || 0) + 1;
        data.strikes[id] = n;
        if (n >= STRIKES_TO_OFF) blamed.push(id);
        else log.warn("vendetta: Discord closed while " + previous.pending[id].name + " and other plugins had just started; " + previous.pending[id].name +
          " gets a strike (" + n + " of " + STRIKES_TO_OFF + ")");
      });
    }
    blamed.forEach(function (id) {
      const p = previous.pending[id];
      const note: OffNote = { name: p.name, at: p.at || now(), phase: p.phase };
      data.off[id] = note;
      delete data.strikes[id];
      blamedNow[id] = noteText(note);
      log.warn("vendetta: Discord closed " + (p.phase === "after" ? "within " + (AFTER_MS / 1000) + " s after " : "while ") + p.name + " (" + id +
        ") was starting, so it is turned off after a crash. Turn it on in Settings > Fushicho > Plugins to try again.");
    });
    return true;
  }

  /** Takes it out after `ms` without a crash. */
  function watch(id: string, p: Pending, ms: number): void {
    if (timers[id]) timers[id]();
    startedAt[id] = now() - (AFTER_MS - ms);
    timers[id] = later(function () {
      delete timers[id];
      if (data.pending[id] !== p) return;
      delete data.pending[id];
      delete data.strikes[id];
      save();
    }, ms);
  }

  return {
    load: function () {
      if (loading) return loading;
      if (!deps.available()) {
        loading = Promise.resolve();
        return loading;
      }
      loading = deps.io.read(START_GUARD_FILE).then(function (text) {
        const previous = parse(text);
        data.strikes = previous.strikes;
        data.off = previous.off;
        if (decide(previous)) save();
      }, function (e: unknown) {
        log.warn("vendetta: reading " + START_GUARD_FILE + " failed:", errorMessage(e));
      }).then(function () {});
      return loading;
    },
    blamed: function (id) {
      if (!Object.prototype.hasOwnProperty.call(blamedNow, id)) return null;
      // Once: the start it stops turns the plugin off, and turning it on
      // again later in this session is the user trying again.
      const why = blamedNow[id];
      delete blamedNow[id];
      return why;
    },
    offNote: function (id) {
      const n = data.off[id];
      return n ? noteText(n) : null;
    },
    offIds: function () {
      return Object.keys(data.off);
    },
    begin: function (id, name) {
      if (timers[id]) {
        timers[id]();
        delete timers[id];
      }
      delete away[id];
      delete blamedNow[id];
      delete data.off[id];
      data.pending[id] = { name: name, phase: "running", at: now() };
      const written = save();
      return new Promise<void>(function (resolve) {
        const cancel = later(function () {
          log.warn("vendetta: writing the start guard for " + name + " takes long; starting it anyway");
          resolve();
        }, BEGIN_WAIT_MS);
        written.then(function () {
          cancel();
          resolve();
        });
      });
    },
    started: function (id) {
      const p = data.pending[id];
      if (!p) return;
      p.phase = "after";
      save();
      watch(id, p, AFTER_MS);
    },
    end: function (id) {
      delete away[id];
      if (timers[id]) {
        timers[id]();
        delete timers[id];
      }
      if (!data.pending[id]) return;
      delete data.pending[id];
      save();
    },
    leaving: function () {
      const after = Object.keys(data.pending).filter(function (id) { return data.pending[id].phase === "after"; });
      after.forEach(function (id) {
        // A clock set back or on must not make the rest longer than the whole, or nothing.
        away[id] = { p: data.pending[id], left: Math.min(AFTER_MS, Math.max(1000, AFTER_MS - (now() - startedAt[id]))) };
        if (timers[id]) timers[id]();
        delete timers[id];
        delete data.pending[id];
      });
      if (after.length) save();
    },
    back: function () {
      const list = away;
      const ids = Object.keys(list);
      away = {};
      ids.forEach(function (id) {
        data.pending[id] = list[id].p;
        watch(id, list[id].p, list[id].left);
      });
      if (ids.length) save();
    },
    forget: function (id) {
      if (timers[id]) {
        timers[id]();
        delete timers[id];
      }
      delete away[id];
      const had = !!(data.pending[id] || data.off[id] || data.strikes[id]);
      delete data.pending[id];
      delete data.off[id];
      delete data.strikes[id];
      delete blamedNow[id];
      if (had) save();
    },
  };
}
