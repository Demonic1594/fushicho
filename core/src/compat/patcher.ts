import type { Patcher, Unpatch } from "../patcher";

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
 *    removes itself after its first call.
 *  - Throws when `parent[name]` isn't a function.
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

export function createVdPatcher(base: Patcher): VdPatcher {
  function once(oneTime: boolean | undefined, holder: { unpatch: Unpatch | null; done: boolean }): void {
    if (!oneTime || holder.done) return;
    holder.done = true;
    if (holder.unpatch) holder.unpatch();
  }
  return {
    before: function (name, parent, cb, oneTime) {
      check(name, parent, cb);
      const holder: { unpatch: Unpatch | null; done: boolean } = { unpatch: null, done: false };
      holder.unpatch = base.before(parent, name, function (this: any, args: any[]) {
        try {
          const out = cb.call(this, args);
          return Array.isArray(out) ? out : undefined;
        } finally {
          once(oneTime, holder);
        }
      });
      return holder.unpatch;
    },
    after: function (name, parent, cb, oneTime) {
      check(name, parent, cb);
      const holder: { unpatch: Unpatch | null; done: boolean } = { unpatch: null, done: false };
      holder.unpatch = base.after(parent, name, function (this: any, args: any[], result: any) {
        try {
          const out = cb.call(this, args, result);
          return out === null ? undefined : out;
        } finally {
          once(oneTime, holder);
        }
      });
      return holder.unpatch;
    },
    instead: function (name, parent, cb, oneTime) {
      check(name, parent, cb);
      const holder: { unpatch: Unpatch | null; done: boolean } = { unpatch: null, done: false };
      holder.unpatch = base.instead(parent, name, function (this: any, args: any[], original: (a: any[]) => any) {
        const spread = function (this: any) { return original(Array.prototype.slice.call(arguments)); };
        try {
          return cb.call(this, args, spread);
        } finally {
          once(oneTime, holder);
        }
      });
      return holder.unpatch;
    },
  };
}
