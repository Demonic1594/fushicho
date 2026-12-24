import type { Logger } from "./logger";
import type { Filter, Metro } from "./metro";
import type { Patcher, Unpatch } from "./patcher";
import type { PluginParts } from "./parts";
import type { Cancel } from "./util";
import { G } from "./env";

/**
 * A scope records everything an owner (a plugin or a tweak) set up through it:
 * patches, module waits and stop callbacks. `dispose()` undoes all of it,
 * newest first, and keeps going when one undo fails.
 *
 * Patches on objects that aren't a module's exports are held weakly (see
 * Entry), so a plugin patching short-lived objects doesn't keep them alive.
 *
 * A disposed scope stays disposed: anything set up through it afterwards (for
 * example by a stopped plugin that kept its old `api`) is undone at once and
 * a warning is logged, so nothing is left behind that nobody would undo.
 */
export interface Scope {
  patcher: Patcher;
  waitFor(filter: Filter, callback: (value: any) => void): Cancel;
  onEach(filter: Filter, callback: (value: any) => void): Cancel;
  waitForPath(path: string, callback: (exports: any) => void): Cancel;
  onDispose(fn: () => void): void;
  /** A Discord part came, but without this function: shown on the plugin's page. */
  noteMissing(name: string): void;
  /** The Discord parts waited for in this run, by the filters' keys; filters without one aren't in it. */
  parts(): PluginParts;
  dispose(): void;
  readonly size: number;
  readonly disposed: boolean;
}

function noopLike(): boolean {
  return false;
}

type Undo = () => unknown;

/**
 * One thing to undo. A patch on an object that isn't a module's exports (a
 * component's props, a message, a store's instance made later) is held
 * through a WeakRef: the scope doesn't keep that object alive, and when it is
 * gone there is nothing left to undo. Everything else is held as is.
 */
interface Entry {
  undo: Undo | null;
  target: { deref(): object | undefined } | null;
}

/** A plugin that waits for more parts than this only has the first ones listed. */
const MAX_PARTS = 100;

const WeakRefCtor: any = typeof (G as any).WeakRef === "function" ? (G as any).WeakRef : null;

/**
 * @param isModule true for objects that live as long as Discord does (a
 * module's exports); patches on them are held directly. Without it, or
 * without WeakRef in this engine, every patch is held directly.
 */
export function createScope(owner: string, basePatcher: Patcher, metro: Metro, log: Logger, isModule?: (o: unknown) => boolean): Scope {
  // Insertion-ordered, so dispose() can go newest first; removing one is O(1).
  const entries = new Set<Entry>();
  // The undo of a weakly held patch, reachable only while its target lives.
  const weakUndos = new WeakMap<object, Map<Entry, Undo>>();
  let weakAdds = 0;
  const waits = new Map<string, boolean>(); // part → whether it came
  const missing: string[] = [];
  let disposed = false;

  function weakly(target: unknown): boolean {
    if (!WeakRefCtor || target == null || (typeof target !== "object" && typeof target !== "function")) return false;
    if (!isModule) return false;
    try {
      return !isModule(target);
    } catch (_) {
      return false;
    }
  }

  // Drops entries whose target was collected (they have nothing left to undo).
  function sweep(): void {
    entries.forEach(function (e) {
      if (e.target && e.target.deref() === undefined) entries.delete(e);
    });
  }

  function undoOf(e: Entry): Undo | undefined {
    if (e.undo) return e.undo;
    const t = e.target ? e.target.deref() : undefined;
    if (t === undefined) return undefined;
    const m = weakUndos.get(t);
    return m ? m.get(e) : undefined;
  }

  function track<T extends () => unknown>(undo: T, what: string, target?: unknown): T {
    if (disposed) {
      log.warn(owner + " is stopped: undoing a " + what + " made through its old api");
      try {
        undo();
      } catch (e) {
        log.error("cleanup failed for " + owner + ":", e);
      }
      return noopLike as unknown as T;
    }
    let done = false;
    const entry: Entry = { undo: null, target: null };
    const once = function () {
      if (done) return false;
      done = true;
      entries.delete(entry);
      const t = entry.target ? entry.target.deref() : undefined;
      if (t !== undefined) {
        const m = weakUndos.get(t);
        if (m) {
          m.delete(entry);
          if (!m.size) weakUndos.delete(t);
        }
      }
      return undo();
    } as unknown as T;
    if (weakly(target)) {
      const t = target as object;
      entry.target = new WeakRefCtor(t);
      let m = weakUndos.get(t);
      if (!m) {
        m = new Map();
        weakUndos.set(t, m);
      }
      m.set(entry, once);
      if (++weakAdds % 64 === 0) sweep();
    } else {
      entry.undo = once;
    }
    entries.add(entry);
    return once;
  }

  /** Remembers a wait by its key, and when it ends. */
  function noted(key: string | undefined, callback: (value: any) => void): (value: any) => void {
    if (!key || typeof callback !== "function" || (!waits.has(key) && waits.size >= MAX_PARTS)) return callback;
    if (!waits.has(key)) waits.set(key, false);
    return function (value) {
      waits.set(key, true);
      callback(value);
    };
  }
  function keysOf(came: boolean): string[] {
    return Array.from(waits.keys()).filter(function (k) { return waits.get(k) === came; });
  }

  // A wait is over once it called back: forgotten then, so a plugin that waits for a module on
  // every render doesn't collect them until it stops.
  function waitOnce(start: (callback: (value: any) => void) => Cancel, callback: (value: any) => void): Cancel {
    if (disposed) return track(noopLike, "module wait") as Cancel; // don't even call back
    if (typeof callback !== "function") return start(callback); // throws
    let over = false;
    let forget: Cancel | null = null;
    const cancel = start(function (value) {
      over = true;
      if (forget) forget();
      callback(value);
    });
    if (over) return cancel;
    forget = track(cancel, "module wait") as Cancel;
    return forget;
  }

  const patcher: Patcher = {
    before: function (o, n, f) { return track(basePatcher.before(o, n, f), "patch", o) as Unpatch; },
    after: function (o, n, f) { return track(basePatcher.after(o, n, f), "patch", o) as Unpatch; },
    instead: function (o, n, f) { return track(basePatcher.instead(o, n, f), "patch", o) as Unpatch; },
  };

  return {
    patcher: patcher,
    waitFor: function (filter, callback) {
      return waitOnce(function (cb) { return metro.waitFor(filter, cb); }, noted(filter && filter.filterKey, callback));
    },
    onEach: function (filter, callback) {
      if (disposed) return track(noopLike, "module watch") as Cancel;
      if (typeof callback !== "function") return metro.onEach(filter, callback); // throws
      // The first matches come before there is anything to cancel: a callback may stop its owner.
      return track(metro.onEach(filter, function (value) { if (!disposed) callback(value); }), "module watch") as Cancel;
    },
    waitForPath: function (path, callback) {
      return waitOnce(function (cb) { return metro.waitForPath(path, cb); }, noted("path:" + path, callback));
    },
    onDispose: function (fn) {
      if (typeof fn !== "function") throw new TypeError("onStop/onDispose needs a function");
      track(fn, "stop callback");
    },
    noteMissing: function (name) {
      if (!disposed && missing.length < MAX_PARTS && missing.indexOf(name) === -1) missing.push(name);
    },
    parts: function () { return { found: keysOf(true), waiting: keysOf(false), missing: missing.slice() }; },
    dispose: function () {
      disposed = true;
      // Newest first. Nothing can be added now (track undoes at once), so one pass does it.
      const list = Array.from(entries).reverse();
      entries.clear();
      for (let i = 0; i < list.length; i++) {
        const undo = undoOf(list[i]);
        if (!undo) continue; // its target is gone: nothing to undo
        try {
          undo();
        } catch (e) {
          log.error("cleanup failed for " + owner + ":", e);
        }
      }
    },
    get size() {
      sweep();
      return entries.size;
    },
    get disposed() { return disposed; },
  };
}
