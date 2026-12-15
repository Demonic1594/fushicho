import type { Logger } from "./logger";
import type { Filter, Metro } from "./metro";
import type { Patcher, Unpatch } from "./patcher";
import type { Cancel } from "./util";

/**
 * A scope records everything an owner (a plugin or a tweak) set up through it:
 * patches, module waits and stop callbacks. `dispose()` undoes all of it,
 * newest first, and keeps going when one undo fails.
 */
export interface Scope {
  patcher: Patcher;
  waitFor(filter: Filter, callback: (value: any) => void): Cancel;
  onEach(filter: Filter, callback: (value: any) => void): Cancel;
  onDispose(fn: () => void): void;
  dispose(): void;
  readonly size: number;
}

export function createScope(owner: string, basePatcher: Patcher, metro: Metro, log: Logger): Scope {
  let undos: Array<() => unknown> = [];

  function track<T extends () => unknown>(undo: T): T {
    let done = false;
    const once = function () {
      if (done) return false;
      done = true;
      undos = undos.filter(function (u) { return u !== once; });
      return undo();
    } as unknown as T;
    undos.push(once);
    return once;
  }

  const patcher: Patcher = {
    before: function (o, n, f) { return track(basePatcher.before(o, n, f)) as Unpatch; },
    after: function (o, n, f) { return track(basePatcher.after(o, n, f)) as Unpatch; },
    instead: function (o, n, f) { return track(basePatcher.instead(o, n, f)) as Unpatch; },
  };

  return {
    patcher: patcher,
    waitFor: function (filter, callback) { return track(metro.waitFor(filter, callback)) as Cancel; },
    onEach: function (filter, callback) { return track(metro.onEach(filter, callback)) as Cancel; },
    onDispose: function (fn) {
      if (typeof fn !== "function") throw new TypeError("onStop/onDispose needs a function");
      track(fn);
    },
    dispose: function () {
      while (undos.length) {
        const undo = undos[undos.length - 1];
        try {
          undo();
        } catch (e) {
          log.error("cleanup failed for " + owner + ":", e);
        }
        // `undo` removes itself; guard against an undo that re-adds itself.
        if (undos[undos.length - 1] === undo) undos.pop();
      }
    },
    get size() { return undos.length; },
  };
}
