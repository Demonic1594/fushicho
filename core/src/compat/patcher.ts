import type { Patcher, Unpatch } from "../patcher";
import { behindLazy } from "./eager";
import { isSuspense, type CallbackGuard } from "./guard";

/**
 * `vendetta.patcher`: before / after / instead with the argument order and
 * return rules Vendetta-format plugins expect (the rules of the public-domain
 * spitroast library they use), on top of Fushicho's patcher, so every patch
 * belongs to the plugin's scope and is undone when it stops.
 *
 *  - `before(name, parent, cb(args), oneTime?)`: a returned array replaces
 *    the arguments.
 *  - `after(name, parent, cb(args, result), oneTime?)`: a returned value
 *    replaces the result unless it is undefined or null.
 *  - `instead(name, parent, cb(args, original), oneTime?)`: `original` takes
 *    the arguments spread (`original(...args)`, `original.apply(this, args)`).
 *  - Each returns `unpatch()` (true the first time). With `oneTime` the patch
 *    removes itself when it is first called, before its callback runs (so a
 *    call made from inside the callback isn't patched).
 *  - Throws when `parent[name]` isn't a function.
 *
 * Containment (guard.ts), where Fushicho differs from spitroast on purpose: a
 * callback that throws never breaks Discord's call. A failing `before` lets
 * the call go on with the arguments as they were before it ran, a failing
 * `after` keeps the result it was given, a failing `instead` runs Discord's
 * function (unless it already did: then its result is used). An error thrown
 * by Discord's own function still reaches the caller unchanged, and a thrown
 * promise (React Suspense) counts as no failure. The first failure of each
 * patch is logged with the plugin's name; all are counted, and too many in a
 * short time stop the plugin. Once its guard says it is stopped, its
 * callbacks are passed over.
 */

export interface VdPatcher {
  before(name: PropertyKey, parent: any, cb: (this: any, args: any[]) => any, oneTime?: boolean): Unpatch;
  after(name: PropertyKey, parent: any, cb: (this: any, args: any[], result: any) => any, oneTime?: boolean): Unpatch;
  instead(name: PropertyKey, parent: any, cb: (this: any, args: any[], original: (...args: any[]) => any) => any, oneTime?: boolean): Unpatch;
}

function check(name: PropertyKey, parent: any, cb: unknown): void {
  if (parent == null || (typeof parent !== "object" && typeof parent !== "function")) {
    throw new TypeError("patcher: no object to patch " + String(name) + " on");
  }
  if (typeof cb !== "function") throw new TypeError("patcher: the callback for " + String(name) + " must be a function");
  let current: unknown;
  try {
    current = parent[name as any];
  } catch (e) {
    throw new TypeError("patcher: reading " + String(name) + " failed");
  }
  if (typeof current !== "function") throw new TypeError("patcher: " + String(name) + " is not a function (it is " + (current === null ? "null" : typeof current) + ")");
}

interface Holder {
  unpatch: Unpatch | null;
  done: boolean;
  /** The first failure of this patch was logged. */
  logged: boolean;
}

function describe(kind: string, name: PropertyKey): string {
  return kind + " callback on " + (typeof name === "symbol" ? name.toString() : String(name));
}

export function createVdPatcher(base: Patcher, guard: CallbackGuard): VdPatcher {
  function once(oneTime: boolean | undefined, holder: Holder): void {
    if (!oneTime || holder.done) return;
    holder.done = true;
    if (holder.unpatch) holder.unpatch();
  }
  function failed(holder: Holder, kind: string, name: PropertyKey, e: unknown): void {
    if (isSuspense(e)) return;
    const first = !holder.logged;
    holder.logged = true;
    guard.failed(e, describe(kind, name), first, holder);
  }
  // The unpatch handed to the plugin: true the first time, like spitroast's.
  function counted(holder: Holder, inner: Unpatch): Unpatch {
    guard.count(1);
    let undone = false;
    const unpatch: Unpatch = function () {
      const r = inner();
      if (!undone) {
        undone = true;
        guard.count(-1);
      }
      return r;
    };
    holder.unpatch = unpatch;
    return unpatch;
  }
  // A lazy finder's proxy is patched on the module it stands for, so every
  // patch on that module shares one hook and is undone in any order.
  return {
    before: function (name, given, cb, oneTime) {
      const parent = behindLazy(given);
      check(name, parent, cb);
      const holder: Holder = { unpatch: null, done: false, logged: false };
      return counted(holder, base.before(parent, name, function (this: any, args: any[]) {
        if (!guard.live()) return undefined;
        once(oneTime, holder);
        const saved = args.slice();
        const previous = guard.enter();
        try {
          const out = cb.call(this, args);
          return Array.isArray(out) ? out : undefined;
        } catch (e) {
          failed(holder, "before", name, e);
          return saved; // also undoes changes it made to the array before it threw
        } finally {
          guard.leave(previous);
        }
      }));
    },
    after: function (name, given, cb, oneTime) {
      const parent = behindLazy(given);
      check(name, parent, cb);
      const holder: Holder = { unpatch: null, done: false, logged: false };
      return counted(holder, base.after(parent, name, function (this: any, args: any[], result: any) {
        if (!guard.live()) return undefined;
        once(oneTime, holder);
        const previous = guard.enter();
        try {
          const out = cb.call(this, args, result);
          return out === null ? undefined : out;
        } catch (e) {
          failed(holder, "after", name, e);
          return undefined;
        } finally {
          guard.leave(previous);
        }
      }));
    },
    instead: function (name, given, cb, oneTime) {
      const parent = behindLazy(given);
      check(name, parent, cb);
      const holder: Holder = { unpatch: null, done: false, logged: false };
      return counted(holder, base.instead(parent, name, function (this: any, args: any[], original: (a: any[]) => any) {
        if (!guard.live()) return original(args);
        let called = false;
        let result: any;
        const NONE = holder; // a value no error can be
        let thrown: unknown = NONE;
        const spread = function (this: any) {
          called = true;
          // Discord's own code: not the plugin's.
          const outer = guard.suspend();
          try {
            result = original(Array.prototype.slice.call(arguments));
            return result;
          } catch (e) {
            thrown = e;
            throw e;
          } finally {
            guard.leave(outer);
          }
        };
        once(oneTime, holder);
        const previous = guard.enter();
        try {
          return cb.call(this, args, spread);
        } catch (e) {
          // An error from Discord's function goes on to its caller as it is.
          if (thrown !== NONE && e === thrown) throw e;
          failed(holder, "instead", name, e);
        } finally {
          guard.leave(previous);
        }
        // The callback failed: Discord's function, never twice.
        return called ? result : original(args);
      }));
    },
  };
}
