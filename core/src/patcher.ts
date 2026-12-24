import type { Logger } from "./logger";
import { errorMessage, isObjectLike } from "./util";

/**
 * Method patcher: before / after / instead hooks on `object[name]`.
 *
 * - Several hooks (from several plugins) can sit on one method; each call
 *   returns its own `unpatch`, which can run in any order and more than once.
 * - A hook that throws is logged and skipped: the original still runs. The same failure over
 *   and over (a hook on a function Discord calls for every message) is logged once, then at its
 *   10th, 100th, 1000th... time, so it doesn't push everything else out of the log.
 * - Hooks added while a patched call runs take part from the next call on; a
 *   hook removed while one runs is not called again in it. The others each run
 *   exactly once.
 * - Errors thrown by the original method propagate to the caller unchanged.
 * - Works for constructors (`new obj.Foo()`): instances keep Foo's prototype.
 * - If someone else replaces the method after we patched it, we never put the
 *   old function back over theirs; a new patch then wraps their function.
 */

export type BeforeHook = (this: any, args: any[]) => any[] | void;
export type AfterHook = (this: any, args: any[], result: any) => any;
export type InsteadHook = (this: any, args: any[], original: (...args: any[]) => any) => any;
export type Unpatch = () => boolean;

type Kind = "before" | "after" | "instead" | "last";

interface Entry {
  fn: Function;
  owner: string;
  /** Set by unpatch: a call already running passes over it from then on. */
  removed: boolean;
  /** How often it threw, and the last message logged in full. */
  failures: number;
  loggedMessage: string | null;
  /** Failures logged in full so far. */
  logged: number;
}

/** Different failures of one hook logged in full; the rest is counted. */
const FAILURES_LOGGED = 5;

/** 10, 100, 1000... */
function isRound(n: number): boolean {
  while (n > 1 && n % 10 === 0) n = n / 10;
  return n === 1;
}

interface PatchRecord {
  object: any;
  key: PropertyKey;
  original: Function;
  hook: Function;
  /**
   * Copy-on-write: adding or removing a hook puts a new array here and never
   * changes an array in place, so a call that is running keeps the list it
   * started with (no hook skipped or called twice) without copying it per call.
   */
  before: Entry[];
  after: Entry[];
  instead: Entry[];
  /** After-hooks that run after all of `after` (Fushicho's own checks of what plugins made). */
  last: Entry[];
  /** False once someone else replaced our hook on the object. */
  attached: boolean;
  restore: () => void;
}

export interface Patcher {
  before(object: any, name: PropertyKey, fn: BeforeHook): Unpatch;
  after(object: any, name: PropertyKey, fn: AfterHook): Unpatch;
  instead(object: any, name: PropertyKey, fn: InsteadHook): Unpatch;
}

const SKIP_PROPS: Record<string, true> = { length: true, name: true, prototype: true, caller: true, arguments: true };

/**
 * @param onHookError called after a hook from an owner threw (it was logged and
 * skipped already); tweakGuard counts these per owner.
 */
export function createPatcherCore(log: Logger, onHookError?: (owner: string, error: unknown) => void) {
  const records = new WeakMap<object, Map<PropertyKey, PatchRecord>>();

  function keyName(key: PropertyKey): string {
    return typeof key === "symbol" ? key.toString() : String(key);
  }

  function hookFailed(rec: PatchRecord, kind: Kind, entry: Entry, e: unknown) {
    entry.failures++;
    const message = errorMessage(e);
    const fresh = message !== entry.loggedMessage && entry.logged < FAILURES_LOGGED;
    if (fresh || isRound(entry.failures)) {
      const what = kind + "-hook" + (entry.owner ? " from " + entry.owner : "") + " failed on " + keyName(rec.key);
      if (fresh) {
        entry.loggedMessage = message;
        entry.logged++;
        log.error(what + ":", e);
      } else {
        log.error(what + " again (" + entry.failures + " times so far): " + message);
      }
    }
    if (onHookError && entry.owner) {
      try {
        onHookError(entry.owner, e);
      } catch (_) {
        /* counting never breaks the call */
      }
    }
  }

  function makeLayer(rec: PatchRecord, entry: Entry, self: any, next: (a: any[]) => any) {
    return function (args: any[]) {
      let innerCalled = false;
      let innerThrew = false;
      let innerResult: any;
      const original = function (callArgs?: any) {
        const a = Array.isArray(callArgs) ? callArgs : Array.prototype.slice.call(arguments);
        innerCalled = true;
        try {
          innerResult = next(a);
          return innerResult;
        } catch (e) {
          innerThrew = true;
          throw e;
        }
      };
      if (entry.removed) return next(args);
      try {
        return entry.fn.call(self, args, original);
      } catch (e) {
        // An error that came out of the original keeps propagating as is.
        if (innerThrew) throw e;
        hookFailed(rec, "instead", entry, e);
        // Never run the original twice.
        return innerCalled ? innerResult : next(args);
      }
    };
  }

  function runAfter(rec: PatchRecord, hooks: Entry[], self: any, args: any[], result: any): any {
    for (let i = 0; i < hooks.length; i++) {
      if (hooks[i].removed) continue;
      try {
        const out = hooks[i].fn.call(self, args, result);
        if (out !== undefined) result = out;
      } catch (e) {
        hookFailed(rec, "after", hooks[i], e);
      }
    }
    return result;
  }

  function callOriginal(rec: PatchRecord, self: any, args: any[], newTarget: any): any {
    if (newTarget !== undefined) {
      return Reflect.construct(rec.original, args, newTarget === rec.hook ? rec.original : newTarget);
    }
    return rec.original.apply(self, args);
  }

  function run(rec: PatchRecord, self: any, args: any[], newTarget: any): any {
    // The arrays are never changed in place (copy-on-write), so no copy here.
    const before = rec.before;
    const instead = rec.instead;
    const after = rec.after;
    const last = rec.last;
    let i: number;

    for (i = 0; i < before.length; i++) {
      if (before[i].removed) continue;
      try {
        const out = before[i].fn.call(self, args);
        if (Array.isArray(out)) args = out;
      } catch (e) {
        hookFailed(rec, "before", before[i], e);
      }
    }

    let result: any;
    if (!instead.length) {
      // Most patched calls: no functions to build.
      result = callOriginal(rec, self, args, newTarget);
    } else {
      let next = function (a: any[]): any { return callOriginal(rec, self, a, newTarget); };
      // The newest instead-hook is the outermost one.
      for (i = 0; i < instead.length; i++) next = makeLayer(rec, instead[i], self, next);
      result = next(args);
    }
    if (after.length) result = runAfter(rec, after, self, args, result);
    if (last.length) result = runAfter(rec, last, self, args, result);
    return result;
  }

  function copyStatics(from: Function, to: Function): void {
    let keys: PropertyKey[];
    try {
      keys = Reflect.ownKeys(from);
    } catch (_) {
      return;
    }
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k === "string" && SKIP_PROPS[k]) continue;
      try {
        const d = Object.getOwnPropertyDescriptor(from, k);
        if (d) Object.defineProperty(to, k, d);
      } catch (_) {
        /* skip what can't be copied */
      }
    }
    try {
      // Some code tells functions apart by their parameter count (Discord's toasts, compat/toasts.ts).
      Object.defineProperty(to, "length", { value: from.length, configurable: true });
      Object.defineProperty(to, "name", { value: from.name, configurable: true });
    } catch (_) {
      /* ignore */
    }
    try {
      if ("prototype" in from) (to as any).prototype = (from as any).prototype;
    } catch (_) {
      /* ignore */
    }
  }

  // Puts `hook` at object[key] and returns how to undo it.
  function install(object: any, key: PropertyKey, original: Function, hook: Function): () => void {
    const own = Object.getOwnPropertyDescriptor(object, key);
    let assigned = false;
    if (!own || ("value" in own && own.writable) || own.set) {
      try {
        object[key] = hook;
        assigned = object[key] === hook;
      } catch (_) {
        assigned = false;
      }
    }
    if (assigned) {
      return function () {
        if (object[key] !== hook) return; // replaced by someone else since
        if (!own) {
          try {
            delete object[key];
          } catch (_) {
            /* ignore */
          }
          if (object[key] === hook) object[key] = original;
        } else {
          object[key] = original;
        }
      };
    }
    if (own && !own.configurable) {
      throw new TypeError("patcher: " + keyName(key) + " is read-only and can't be patched");
    }
    if (!Object.isExtensible(object) && !own) {
      throw new TypeError("patcher: object is not extensible, can't patch " + keyName(key));
    }
    Object.defineProperty(object, key, {
      configurable: true,
      enumerable: own ? !!own.enumerable : true,
      writable: true,
      value: hook,
    });
    return function () {
      let cur: PropertyDescriptor | undefined;
      try {
        cur = Object.getOwnPropertyDescriptor(object, key);
      } catch (_) {
        cur = undefined;
      }
      if (!cur || !("value" in cur) || cur.value !== hook) return;
      if (own) Object.defineProperty(object, key, own);
      else delete object[key];
    };
  }

  function addHook(kind: Kind, object: any, key: PropertyKey, fn: Function, owner: string): Unpatch {
    if (!isObjectLike(object)) throw new TypeError("patcher: target object is missing for " + keyName(key));
    if (typeof fn !== "function") throw new TypeError("patcher: hook for " + keyName(key) + " must be a function");

    let byKey = records.get(object);
    if (!byKey) {
      byKey = new Map();
      records.set(object, byKey);
    }
    const current = object[key];
    let rec = byKey.get(key);
    if (rec && current !== rec.hook) {
      // Someone replaced our hook: leave theirs in place and wrap it anew.
      rec.attached = false;
      byKey.delete(key);
      rec = undefined;
    }
    if (!rec) {
      if (typeof current !== "function") throw new TypeError("patcher: " + keyName(key) + " is not a function");
      const created: PatchRecord = {
        object: object,
        key: key,
        original: current,
        hook: null as any,
        before: [],
        after: [],
        instead: [],
        last: [],
        attached: true,
        restore: null as any,
      };
      // A rest parameter: Hermes fills it natively, much faster than copying `arguments`.
      created.hook = function (this: any, ...args: any[]) {
        return run(created, this, args, new.target);
      };
      copyStatics(current, created.hook);
      created.restore = install(object, key, current, created.hook);
      byKey.set(key, created);
      rec = created;
    }

    const record = rec;
    const entry: Entry = { fn: fn, owner: owner, removed: false, failures: 0, loggedMessage: null, logged: 0 };
    record[kind] = record[kind].concat([entry]);

    let undone = false;
    return function unpatch() {
      if (undone) return false;
      undone = true;
      entry.removed = true;
      const list = record[kind];
      const i = list.indexOf(entry);
      if (i >= 0) {
        const copy = list.slice();
        copy.splice(i, 1);
        record[kind] = copy;
      }
      if (!record.before.length && !record.after.length && !record.instead.length && !record.last.length) {
        if (record.attached) {
          record.attached = false;
          try {
            record.restore();
          } catch (e) {
            log.warn("could not restore " + keyName(key) + ":", e);
          }
          const map = records.get(object);
          if (map && map.get(key) === record) map.delete(key);
        }
      }
      return true;
    };
  }

  function create(owner: string): Patcher {
    return {
      before: function (o, n, f) { return addHook("before", o, n, f, owner); },
      after: function (o, n, f) { return addHook("after", o, n, f, owner); },
      instead: function (o, n, f) { return addHook("instead", o, n, f, owner); },
    };
  }

  return {
    create: create,
    /** An after-hook that runs after every other one, also those added later. Not offered to plugins. */
    afterLast: function (owner: string, o: any, n: PropertyKey, f: AfterHook): Unpatch { return addHook("last", o, n, f, owner); },
  };
}
