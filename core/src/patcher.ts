import type { Logger } from "./logger";
import { clock as realClock } from "./metro";
import type { HookTime } from "./speed";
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
 * - Timing: a sample of the calls is timed, so the user can see which plugin
 *   slows Discord down (speed.ts). See STRIDE.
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
  /** Where its time is added up; null for hooks that aren't a plugin's. */
  time: Time | null;
  /** On the copy made for a timed call: the hook it stands for. */
  source?: Entry;
}

/**
 * Reading the clock costs more than most hooks, so one call in STRIDE is
 * timed and counts for all of them. Each patched function starts at a random
 * one, so every call has the same chance, also on objects that live for a
 * call or two. (Not a round number: Discord may call things in a rhythm.)
 */
const STRIDE = 101;
/** The first calls of a plugin's hooks on a function are all timed and count as one each: some functions run twice a day. */
const TIMED_FIRST = 20;
interface Time extends HookTime {
  /** The last timed call it was counted for. */
  call: number;
}
/** Functions listed per plugin. */
const MAX_TIMES = 100;
const PLUGIN = "plugin ";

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
  /** Calls until the next timed one; below zero (never) while no plugin's hook is on it. */
  untilTimed: number;
  /** How many calls the next timed one counts for. */
  weight: number;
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
 * @param source the clock and the dice, for tests.
 */
export function createPatcherCore(log: Logger, onHookError?: (owner: string, error: unknown) => void, source?: { clock(): number; random(): number }) {
  const clock = source ? source.clock : realClock;
  const random = source ? source.random : Math.random;
  const times = new Map<string, Map<string, Time>>(); // a plugin's owner name -> function -> time
  let timedCalls = 0;
  const records = new WeakMap<object, Map<PropertyKey, PatchRecord>>();

  function keyName(key: PropertyKey): string {
    return typeof key === "symbol" ? key.toString() : String(key);
  }

  function hookFailed(rec: PatchRecord, kind: Kind, entry: Entry, e: unknown) {
    entry = entry.source || entry;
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

  /** What a function is called in the list; a component's own name says more than "type" or "render". */
  function timeName(key: PropertyKey, fn: Function): string {
    const name = keyName(key);
    return (name === "default" || name === "type" || name === "render") && typeof fn.name === "string" && fn.name ? fn.name : name;
  }

  function timeFor(owner: string, key: PropertyKey, fn: Function): Time | null {
    if (owner.indexOf(PLUGIN) !== 0) return null;
    let mine = times.get(owner);
    if (!mine) times.set(owner, (mine = new Map()));
    const what = timeName(key, fn);
    let t = mine.get(what);
    if (!t) {
      if (mine.size >= MAX_TIMES) return null;
      t = { what: what, calls: 0, ms: 0, worst: 0, call: 0 };
      mine.set(what, t);
    }
    return t;
  }

  function addTime(t: Time, ms: number, weight: number): void {
    t.ms += ms * weight;
    if (ms > t.worst) t.worst = ms;
  }

  /** Plans the next timed call of a function; `t` is the least measured of the times on it. */
  function plan(rec: PatchRecord, t: Time): void {
    if (t.calls < TIMED_FIRST) {
      rec.untilTimed = rec.weight = 1;
      return;
    }
    rec.untilTimed = rec.weight === STRIDE ? STRIDE : 1 + Math.floor(random() * STRIDE);
    rec.weight = STRIDE;
  }

  /** Counts a call that is timed for every plugin on it, and plans the next one. Returns how many calls it stands for. */
  function startTimed(rec: PatchRecord): number {
    const weight = rec.weight;
    const call = ++timedCalls;
    let least: Time | null = null;
    [rec.before, rec.instead, rec.after].forEach(function (list) {
      list.forEach(function (e) {
        const t = e.time;
        if (!t) return;
        if (t.call !== call) { // several hooks of one plugin are one call
          t.call = call;
          t.calls += weight;
        }
        if (!least || t.calls < least.calls) least = t;
      });
    });
    if (least) plan(rec, least);
    else rec.untilTimed = rec.weight = -1; // the plugins' hooks were removed
    return weight;
  }

  /** A hook that adds up its time, for one call. Everything else is read from the hook itself, also `removed`. */
  function timed(entry: Entry, weight: number, replaces: boolean): Entry {
    const time = entry.time;
    if (!time) return entry;
    const copy: Entry = Object.create(entry);
    copy.source = entry;
    copy.fn = function (this: any, args: any[], more: any) {
      let inner = 0; // in the function it replaces, which isn't the plugin's time
      const original = !replaces ? more : function () {
        const from = clock();
        try {
          return more.apply(null, arguments);
        } finally {
          inner += clock() - from;
        }
      };
      const from = clock();
      try {
        return entry.fn.call(this, args, original);
      } finally {
        addTime(time, clock() - from - inner, weight);
      }
    };
    return copy;
  }
  // Not a closure in run(): Hermes would pay for that on every call.
  function allTimed(list: Entry[], weight: number, replaces: boolean): Entry[] {
    return list.map(function (e) { return timed(e, weight, replaces); });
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
    let before = rec.before;
    let instead = rec.instead;
    let after = rec.after;
    const last = rec.last;
    let i: number;
    if (--rec.untilTimed === 0) { // hardly ever: this call is timed
      const weight = startTimed(rec);
      before = allTimed(before, weight, false);
      instead = allTimed(instead, weight, true);
      after = allTimed(after, weight, false);
    }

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
        untilTimed: -1,
        weight: -1,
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
    const entry: Entry = { fn: fn, owner: owner, removed: false, failures: 0, loggedMessage: null, logged: 0, time: timeFor(owner, key, record.original) };
    record[kind] = record[kind].concat([entry]);
    if (entry.time && (record.untilTimed < 0 || entry.time.calls < TIMED_FIRST)) plan(record, entry.time);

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
    times.delete(owner); // a plugin that starts again is measured anew
    return {
      before: function (o, n, f) { return addHook("before", o, n, f, owner); },
      after: function (o, n, f) { return addHook("after", o, n, f, owner); },
      instead: function (o, n, f) { return addHook("instead", o, n, f, owner); },
    };
  }

  return {
    create: create,
    /** What the hooks of an owner ("plugin <id>") took, by function; empty for others than plugins. */
    timings: function (owner: string): HookTime[] {
      const out: HookTime[] = [];
      const mine = times.get(owner);
      if (mine) mine.forEach(function (t) { if (t.calls) out.push({ what: t.what, calls: t.calls, ms: t.ms, worst: t.worst }); });
      return out;
    },
    /** An after-hook that runs after every other one, also those added later. Not offered to plugins. */
    afterLast: function (owner: string, o: any, n: PropertyKey, f: AfterHook): Unpatch { return addHook("last", o, n, f, owner); },
  };
}
