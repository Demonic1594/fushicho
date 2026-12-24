import type { ConfigStore } from "../config";
import type { NativeTweakReport } from "../env";
import type { Logger } from "../logger";
import { createLogger } from "../logger";
import type { Filter } from "../metro";
import type { Scope } from "../scope";
import { errorMessage, later, type Cancel } from "../util";

/**
 * Tweaks (contract section 7). Each tweak has an id, a default, and an
 * `apply(ctx)` that sets itself up through `ctx` (a scope: patches and module
 * waits made through it are undone automatically) and may return an extra
 * undo function. The on/off state is kept in config.tweaks[id].
 *
 * Every tweak also has a report: which of its targets in Discord it found and
 * which it didn't, and a state derived from that (see TweakState). 30 s after
 * Discord is ready, targets still not found count as missing, each tweak's
 * state is logged, and one summary line `tweaks: id=state ...` goes to the log.
 */

export type TweakState =
  | "off" // switch off (or safe mode)
  | "waiting" // on; some targets not loaded yet
  | "active" // on; every target found
  | "partial" // on; some targets missing, or only part of it can work now
  | "notFound" // on; no (required) target found by the deadline
  | "error" // on; apply threw
  | "disabledByGuard" // turned off for this start by tweakGuard
  | "restartNeeded" // switched since Discord started; applies after a restart
  | "unknown"; // native tweak the loader didn't report on

export interface TweakTarget {
  name: string;
  /** When every required target is missing, the tweak is "not found". */
  required?: boolean;
  /** A missing optional target is listed but doesn't make the tweak partial. */
  optional?: boolean;
}

/** One way to find a target: a filter over module exports, or a module path. */
export interface TargetFinder {
  how: string;
  filter?: Filter;
  path?: string;
  /**
   * For a path: the exports must pass this check (and `pick` chooses the value).
   * A module that fails it counts as missing (not found), and its keys are logged
   * once, so the next log shows the shape Discord ships.
   */
  check?(exports: any): boolean;
  /**
   * For a path whose module failed `check`: when this accepts it, the callback
   * still gets the exports (with `how` ending in " (other shape)") and patches
   * what it can; the module's keys are logged as for a failed check.
   */
  otherShape?(exports: any): boolean;
  pick?(exports: any): any;
}

const KEYS_SHOWN = 20;

function keyList(e: any): string {
  let keys: string[];
  try {
    keys = Object.keys(e);
  } catch (_) {
    return "unreadable";
  }
  if (!keys.length) return "none";
  const shown = keys.slice(0, KEYS_SHOWN).map(function (k) {
    let t: string;
    try {
      t = typeof e[k];
    } catch (_) {
      t = "unreadable";
    }
    return k + ":" + t;
  });
  return shown.join(", ") + (keys.length > KEYS_SHOWN ? ", +" + (keys.length - KEYS_SHOWN) + " more" : "");
}

/**
 * A module's export names and their typeof, for the log: up to 20 keys, then
 * the same for an object or function `default` export (`keys: a:function, default:object; default keys: b:function`).
 */
export function describeKeys(exports: any): string {
  if (exports == null || (typeof exports !== "object" && typeof exports !== "function")) return "exports: " + (exports === null ? "null" : typeof exports);
  let out = "keys: " + keyList(exports);
  let d: any;
  try {
    d = exports.default;
  } catch (_) {
    d = undefined;
  }
  if (d != null && (typeof d === "object" || typeof d === "function")) out += "; default keys: " + keyList(d);
  return out;
}

export interface TweakContext extends Scope {
  log: Logger;
  /** Runs fn once Discord finished booting (now, if it already has). */
  onReady(fn: () => void): void;
  /** True when the tweak was switched on before Discord finished booting (at start). */
  readonly atStart: boolean;
  /** Reports a target as found (`detail`: how it was found). */
  found(name: string, detail?: string): void;
  /** Reports a target as missing (`why`: a short reason). */
  missing(name: string, why?: string): void;
  /** Marks the tweak as only partly working, with a note for the user. */
  partly(note: string): void;
  /**
   * Waits for a target with several finders; the first that matches wins, the
   * others are cancelled, and the target is reported found with that finder's `how`.
   */
  waitForTarget(name: string, finders: TargetFinder[], callback: (value: any, how: string) => void): void;
  /** A sub-switch of this tweak (config.tweaks["<id>.<key>"]). */
  option(key: string): boolean;
  /**
   * Wraps a callback this tweak hands to Discord (a timer, a listener): an
   * error it throws is logged, counted by tweakGuard and swallowed. Patches
   * and module callbacks made through ctx are covered already.
   */
  guard<A extends any[], R>(fn: (...args: A) => R): (...args: A) => R | undefined;
}

export interface TweakOption {
  key: string;
  label: string;
  description?: string;
  default: boolean;
}

export type TweakGroup = "privacy" | "stability" | "speed" | "other";

export interface TweakDef {
  id: string;
  name: string;
  description: string;
  default: boolean;
  group?: TweakGroup;
  /** Applied by the loader at process start; the core only shows it. */
  native?: boolean;
  targets?: TweakTarget[];
  /**
   * For tweaks whose effect lasts until a restart once applied at start
   * (sentryOff): switched off after that, the state is "restartNeeded" with this note.
   */
  lastsUntilRestart?: string;
  options?: TweakOption[];
  apply(ctx: TweakContext): (() => void) | void;
  /** Optional one-line status for the settings screen (e.g. a counter). */
  status?(): string;
}

export interface TweakInfo {
  id: string;
  name: string;
  description: string;
  default: boolean;
  enabled: boolean;
  active: boolean;
  status: string;
  error: string | null;
  group: TweakGroup;
  native: boolean;
  state: TweakState;
  /** The state as a short line for the settings screen. */
  stateText: string;
  found: string[];
  missing: string[];
  note: string | null;
  options: Array<{ key: string; label: string; description: string; enabled: boolean }>;
}

interface Report {
  found: Array<{ name: string; detail: string | null }>;
  missing: Array<{ name: string; why: string | null }>;
  note: string | null;
  deadlinePassed: boolean;
}

interface Entry {
  def: TweakDef;
  ctx: TweakContext | null;
  error: string | null;
  /** The switch as Discord started (what the loader applied, for native tweaks). */
  enabledAtStart: boolean;
  /** True once the tweak was on from the start of this process. */
  appliedAtStart: boolean;
  report: Report;
  guardTripped: string | null;
  errorTimes: number[];
  cancelDeadline: Cancel | null;
}

export interface TweaksApi {
  list(): TweakInfo[];
  setEnabled(id: string, enabled: boolean): boolean;
  /** Sets a sub-switch (config.tweaks["<id>.<key>"]). */
  setOption(id: string, key: string, enabled: boolean): boolean;
}

export interface TweaksDeps {
  config: ConfigStore;
  log: Logger;
  makeScope(owner: string): Scope;
  isSafeMode(): boolean;
  isReady(): boolean;
  onReady(fn: () => void): void;
  /** The loader's native tweak outcomes (null: it sent none). */
  nativeReports: Record<string, NativeTweakReport> | null;
  discordVersion: string | null;
  toast?(text: string): void;
}

export interface TweaksInternals {
  api: TweaksApi;
  register(def: TweakDef): void;
  applyEnabled(): void;
  undoAll(): void;
  /** A hook, module callback or guarded callback of tweak `id` threw. */
  reportError(id: string, error: unknown): void;
  /** Names of the tweaks tweakGuard turned off this start. */
  tripped(): string[];
  /** The summary line ("tweaks: id=state ..."). */
  summary(): string;
}

export const TARGET_DEADLINE_MS = 30000;
export const GUARD_ID = "tweakGuard";
const GUARD_ERRORS = 3;
const GUARD_WINDOW_MS = 60000;

function freshReport(): Report {
  return { found: [], missing: [], note: null, deadlinePassed: false };
}

function firstLine(text: string): string {
  const i = text.indexOf("\n");
  return i === -1 ? text : text.slice(0, i);
}

/** The state as the short line the Tweaks page shows. `why`: the loader's reason for a native tweak that did nothing. */
export function stateText(state: TweakState, r: { found: string[]; missing: string[]; note: string | null; error: string | null; why?: string | null }, discordVersion: string | null): string {
  switch (state) {
    case "off": return "Off";
    case "waiting": return "Waiting for Discord…";
    case "active": return "Active";
    case "partial": {
      const total = r.found.length + r.missing.length;
      const head = total && r.missing.length ? "Partly active: " + r.found.length + " of " + total + " (missing: " + r.missing.join(", ") + ")" : "Partly active";
      return r.note ? head + ". " + r.note : head;
    }
    case "notFound": return r.why ? "Not in use: " + r.why : "Not found in Discord" + (discordVersion ? " " + discordVersion : "") + ": this tweak does nothing here";
    case "error": return "Error: " + firstLine(r.error || r.note || "unknown");
    case "disabledByGuard": return "Turned off after errors (tries again next start)";
    case "restartNeeded": return "Applies after a restart" + (r.note ? ". " + r.note : "");
    case "unknown": return "State unknown: the loader didn't report it";
  }
  return String(state);
}

export function createTweaks(deps: TweaksDeps): TweaksInternals {
  const config = deps.config;
  const log = deps.log;
  const entries = new Map<string, Entry>();
  let summaryLogged = false;

  function enabled(entry: Entry): boolean {
    return config.tweakEnabled(entry.def.id, entry.def.default);
  }

  function names(list: Array<{ name: string }>): string[] {
    return list.map(function (x) { return x.name; });
  }

  // ------------------------------------------------------------ the report
  function compute(entry: Entry): { state: TweakState; found: string[]; missing: string[]; note: string | null } {
    const def = entry.def;
    const on = enabled(entry);
    if (def.native) {
      if (on !== entry.enabledAtStart) return { state: "restartNeeded", found: [], missing: [], note: null };
      const r = deps.nativeReports && Object.prototype.hasOwnProperty.call(deps.nativeReports, def.id) ? deps.nativeReports[def.id] : null;
      if (!r) return { state: "unknown", found: [], missing: [], note: null };
      return { state: r.state, found: r.found.slice(), missing: r.missing.slice(), note: r.note };
    }
    const report = entry.report;
    const found = names(report.found);
    const missing = names(report.missing);
    if (entry.guardTripped) return { state: "disabledByGuard", found: found, missing: missing, note: entry.guardTripped };
    const safe = deps.isSafeMode();
    if (!on || safe) {
      if (!on && !safe && entry.appliedAtStart && def.lastsUntilRestart) {
        return { state: "restartNeeded", found: [], missing: [], note: def.lastsUntilRestart };
      }
      return { state: "off", found: [], missing: [], note: null };
    }
    if (entry.error) return { state: "error", found: found, missing: missing, note: entry.error };
    if (!entry.ctx) return { state: "off", found: [], missing: [], note: null };
    const targets = def.targets || [];
    const isFound = function (n: string) { return found.indexOf(n) !== -1; };
    const isMissing = function (n: string) { return missing.indexOf(n) !== -1; };
    // An optional target may never come: it is no reason to say "waiting".
    const pending = targets.filter(function (t) { return !t.optional && !isFound(t.name) && !isMissing(t.name); });
    if (pending.length && !report.deadlinePassed) return { state: "waiting", found: found, missing: missing, note: report.note };
    const required = targets.filter(function (t) { return t.required; });
    const counted = targets.filter(function (t) { return !t.optional; });
    const countedMissing = missing.filter(function (n) {
      for (let i = 0; i < targets.length; i++) if (targets[i].name === n) return !targets[i].optional;
      return true; // a target reported on the fly counts
    });
    const noneFound = required.length
      ? required.every(function (t) { return !isFound(t.name); })
      : counted.length > 0 && !found.length;
    if (noneFound) return { state: "notFound", found: found, missing: missing, note: report.note };
    if (countedMissing.length || report.note) return { state: "partial", found: found, missing: missing, note: report.note };
    return { state: "active", found: found, missing: missing, note: null };
  }

  function info(entry: Entry): TweakInfo {
    const def = entry.def;
    let status = "";
    try {
      status = def.status ? String(def.status()) : "";
    } catch (_) {
      status = "";
    }
    const c = compute(entry);
    return {
      id: def.id,
      name: def.name,
      description: def.description,
      default: def.default,
      enabled: enabled(entry),
      active: !!entry.ctx,
      status: status,
      error: entry.error,
      group: def.group || "other",
      native: !!def.native,
      state: c.state,
      stateText: stateText(c.state, { found: c.found, missing: c.missing, note: c.note, error: entry.error, why: def.native ? c.note : null }, deps.discordVersion),
      found: c.found,
      missing: c.missing,
      note: c.note,
      options: (def.options || []).map(function (o) {
        return { key: o.key, label: o.label, description: o.description || "", enabled: config.tweakEnabled(def.id + "." + o.key, o.default) };
      }),
    };
  }

  function describeReport(entry: Entry): string {
    const c = compute(entry);
    const parts: string[] = [];
    if (c.found.length) parts.push("found " + c.found.join(", "));
    if (c.missing.length) parts.push("missing " + c.missing.join(", "));
    if (c.note) parts.push(c.note);
    return c.state + (parts.length ? " (" + parts.join("; ") + ")" : "") + (deps.discordVersion ? " on Discord " + deps.discordVersion : "");
  }

  function summary(): string {
    const out: string[] = [];
    entries.forEach(function (entry) { out.push(entry.def.id + "=" + compute(entry).state); });
    return "tweaks: " + out.join(" ");
  }

  function deadline(entry: Entry, ctx: TweakContext): void {
    entry.cancelDeadline = null;
    if (entry.ctx !== ctx) return;
    const report = entry.report;
    report.deadlinePassed = true;
    const targets = entry.def.targets || [];
    for (let i = 0; i < targets.length; i++) {
      const n = targets[i].name;
      const known = report.found.some(function (x) { return x.name === n; }) || report.missing.some(function (x) { return x.name === n; });
      if (!known) report.missing.push({ name: n, why: "not found within " + TARGET_DEADLINE_MS / 1000 + " s" });
    }
    const line = "tweak " + entry.def.id + ": " + describeReport(entry);
    if (compute(entry).state === "active") log.info(line);
    else log.warn(line);
  }

  function scheduleDeadline(entry: Entry, ctx: TweakContext): void {
    const start = function () {
      if (entry.ctx !== ctx || entry.cancelDeadline) return;
      entry.cancelDeadline = later(function () { deadline(entry, ctx); }, TARGET_DEADLINE_MS);
    };
    if (deps.isReady()) start();
    else deps.onReady(start);
  }

  // ------------------------------------------------------------ contexts
  function makeContext(entry: Entry): TweakContext {
    const id = entry.def.id;
    const scope = deps.makeScope("tweak " + id);
    let alive = true;
    scope.onDispose(function () { alive = false; });
    const tlog = createLogger("tweak:" + id);
    const report = entry.report;
    const atStart = !deps.isReady();

    function guard<A extends any[], R>(fn: (...args: A) => R): (...args: A) => R | undefined {
      return function (this: unknown) {
        try {
          return fn.apply(this, arguments as unknown as A);
        } catch (e) {
          tlog.error("a callback failed:", e);
          reportError(id, e);
          return undefined;
        }
      };
    }

    function found(name: string, detail?: string): void {
      if (!alive || typeof name !== "string" || !name) return;
      if (report.found.some(function (x) { return x.name === name; })) return;
      const late = report.missing.some(function (x) { return x.name === name; });
      report.missing = report.missing.filter(function (x) { return x.name !== name; });
      report.found.push({ name: name, detail: detail || null });
      log.info("tweak " + id + ": found " + name + (detail ? " (" + detail + ")" : "") + (late ? " after all" : ""));
    }

    function missing(name: string, why?: string): void {
      if (!alive || typeof name !== "string" || !name) return;
      if (report.found.some(function (x) { return x.name === name; })) return;
      if (report.missing.some(function (x) { return x.name === name; })) return;
      report.missing.push({ name: name, why: why || null });
      log.info("tweak " + id + ": " + name + " not found" + (why ? " (" + why + ")" : ""));
    }

    const ctx = scope as TweakContext;
    // Module callbacks run through the tweak's guard, so their errors count too.
    const waitFor = scope.waitFor;
    const onEach = scope.onEach;
    const waitForPath = scope.waitForPath;
    ctx.waitFor = function (filter, cb) { return waitFor(filter, guard(cb)); };
    ctx.onEach = function (filter, cb) { return onEach(filter, guard(cb)); };
    ctx.waitForPath = function (path, cb) { return waitForPath(path, guard(cb)); };
    ctx.log = tlog;
    Object.defineProperty(ctx, "atStart", { value: atStart, enumerable: true });
    ctx.onReady = function (fn) {
      const run = guard(fn);
      deps.onReady(function () { if (alive) run(); });
    };
    ctx.found = found;
    ctx.missing = missing;
    ctx.partly = function (note) {
      if (!alive) return;
      report.note = String(note);
      log.info("tweak " + id + ": " + report.note);
    };
    ctx.option = function (key) {
      const opts = entry.def.options || [];
      for (let i = 0; i < opts.length; i++) {
        if (opts[i].key === key) return config.tweakEnabled(id + "." + key, opts[i].default);
      }
      return false;
    };
    ctx.guard = guard;
    ctx.waitForTarget = function (name, finders, callback) {
      let done = false;
      let keysLogged = false;
      const logKeys = function (path: string, exports: any, what: string) {
        if (keysLogged) return;
        keysLogged = true;
        tlog.info(name + ": the module at " + path + " " + what + " (" + describeKeys(exports) + ")");
      };
      const cancels: Cancel[] = [];
      const hit = function (value: any, how: string) {
        if (done || !alive) return;
        done = true;
        cancels.forEach(function (c) { c(); });
        try {
          callback(value, how);
        } catch (e) {
          tlog.error(name + " was found (" + how + ") but could not be patched:", e);
          missing(name, "found, but patching it failed: " + firstLine(errorMessage(e)));
          reportError(id, e);
          return;
        }
        found(name, how);
      };
      for (let i = 0; i < finders.length && !done; i++) {
        const f = finders[i];
        if (f.filter) {
          cancels.push(ctx.waitFor(f.filter, function (v: any) { hit(v, f.how); }));
        } else if (typeof f.path === "string" && f.path) {
          cancels.push(ctx.waitForPath(f.path, function (exports: any) {
            if (f.check && !f.check(exports)) {
              let other = false;
              try {
                other = !!f.otherShape && f.otherShape(exports);
              } catch (_) {
                other = false;
              }
              if (other) {
                logKeys(f.path as string, exports, "has another shape; patching what it has");
                hit(exports, f.how + " (other shape)");
                return;
              }
              logKeys(f.path as string, exports, "doesn't have the expected shape; ignored");
              if (!done) missing(name, "the module at " + f.path + " has another shape");
              return;
            }
            hit(f.pick ? f.pick(exports) : exports, f.how);
          }));
        }
      }
      if (done) cancels.forEach(function (c) { c(); });
    };
    return ctx;
  }

  // ------------------------------------------------------------ on / off
  function activate(entry: Entry): void {
    if (entry.ctx || entry.def.native) return;
    const id = entry.def.id;
    entry.error = null;
    entry.report = freshReport();
    let ctx: TweakContext;
    try {
      ctx = makeContext(entry);
    } catch (e) {
      entry.error = errorMessage(e);
      log.error("tweak " + id + " could not start:", e);
      return;
    }
    entry.ctx = ctx;
    if (ctx.atStart) entry.appliedAtStart = true;
    try {
      const undo = entry.def.apply(ctx);
      if (typeof undo === "function") ctx.onDispose(undo);
      log.info("tweak " + id + " on");
    } catch (e) {
      entry.error = errorMessage(e);
      log.error("tweak " + id + " failed to apply:", e);
      deactivate(entry);
      return;
    }
    if (entry.ctx === ctx) scheduleDeadline(entry, ctx);
  }

  function deactivate(entry: Entry): void {
    const ctx = entry.ctx;
    if (!ctx) return;
    entry.ctx = null;
    if (entry.cancelDeadline) {
      entry.cancelDeadline();
      entry.cancelDeadline = null;
    }
    ctx.dispose();
    log.info("tweak " + entry.def.id + " off");
  }

  function guardOn(): boolean {
    const g = entries.get(GUARD_ID);
    return !!g && !!g.ctx;
  }

  function reportError(id: string, error: unknown): void {
    const entry = entries.get(id);
    if (!entry || !entry.ctx || id === GUARD_ID || !guardOn()) return;
    const now = Date.now();
    entry.errorTimes = entry.errorTimes.filter(function (t) { return now - t < GUARD_WINDOW_MS; });
    entry.errorTimes.push(now);
    if (entry.errorTimes.length < GUARD_ERRORS) return;
    const message = errorMessage(error);
    entry.guardTripped = firstLine(message);
    entry.errorTimes = [];
    log.warn("tweak " + id + " turned off after " + GUARD_ERRORS + " errors: " + message);
    deactivate(entry);
    if (deps.toast) {
      try {
        deps.toast("Fushicho turned off the tweak \"" + entry.def.name + "\" after errors. It tries again at the next start.");
      } catch (_) {
        /* the log line is enough */
      }
    }
  }

  // The one summary line per start, after every tweak's own deadline. Each
  // deadline timer is armed by a ready callback, and ready callbacks run one
  // after another (with real time passing between them), so the summary's timer
  // is armed from a zero-delay timer, which runs only after all of them.
  deps.onReady(function () {
    later(function () {
      later(function () {
        if (summaryLogged) return;
        summaryLogged = true;
        log.info(summary());
      }, TARGET_DEADLINE_MS + 1);
    }, 0);
  });

  return {
    register: function (def) {
      if (entries.has(def.id)) throw new Error("tweak " + def.id + " registered twice");
      entries.set(def.id, {
        def: def, ctx: null, error: null,
        enabledAtStart: config.tweakEnabled(def.id, def.default),
        appliedAtStart: false,
        report: freshReport(), guardTripped: null, errorTimes: [], cancelDeadline: null,
      });
    },
    applyEnabled: function () {
      entries.forEach(function (entry) {
        if (enabled(entry) && !entry.guardTripped) activate(entry);
      });
    },
    undoAll: function () {
      entries.forEach(deactivate);
    },
    reportError: reportError,
    tripped: function () {
      const out: string[] = [];
      entries.forEach(function (e) { if (e.guardTripped) out.push(e.def.name); });
      return out;
    },
    summary: summary,
    api: {
      list: function () {
        const out: TweakInfo[] = [];
        entries.forEach(function (entry) { out.push(info(entry)); });
        return out;
      },
      setEnabled: function (id, on) {
        const entry = entries.get(id);
        if (!entry) {
          log.warn("unknown tweak " + id);
          return false;
        }
        config.setTweak(id, !!on);
        // Switching it by hand after tweakGuard turned it off: on is a new try, off is
        // the user's choice (no longer "turned off after errors, tries again next start").
        entry.guardTripped = null;
        if (entry.def.native) return true; // the loader applies it at the next start
        if (deps.isSafeMode()) return true; // applied when safe mode is turned off
        if (on) activate(entry);
        else deactivate(entry);
        return true;
      },
      setOption: function (id, key, on) {
        const entry = entries.get(id);
        const opts = entry ? entry.def.options || [] : [];
        if (!opts.some(function (o) { return o.key === key; })) {
          log.warn("unknown tweak option " + id + "." + key);
          return false;
        }
        config.setTweak(id + "." + key, !!on);
        return true;
      },
    },
  };
}
