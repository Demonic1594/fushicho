import type { Logger } from "./logger";
import type { Filter, Metro } from "./metro";
import type { Patcher, Unpatch } from "./patcher";
import type { Cancel } from "./util";

/**
 * A scope records everything an owner (a plugin or a tweak) set up through it:
 * patches, module waits and stop callbacks. `dispose()` undoes all of it,
 * newest first, and keeps going when one undo fails.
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
  dispose(): void;
  readonly size: number;
  readonly disposed: boolean;
}

function noopLike(): boolean {
  return false;
}

export function createScope(owner: string, basePatcher: Patcher, metro: Metro, log: Logger): Scope {
  let undos: Array<() => unknown> = [];
  let disposed = false;

  function track<T extends () => unknown>(undo: T, what: string): T {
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
    before: function (o, n, f) { return track(basePatcher.before(o, n, f), "patch") as Unpatch; },
    after: function (o, n, f) { return track(basePatcher.after(o, n, f), "patch") as Unpatch; },
    instead: function (o, n, f) { return track(basePatcher.instead(o, n, f), "patch") as Unpatch; },
  };

  return {
    patcher: patcher,
    waitFor: function (filter, callback) {
      if (disposed) return track(noopLike, "module wait") as Cancel; // don't even call back
      return track(metro.waitFor(filter, callback), "module wait") as Cancel;
    },
    onEach: function (filter, callback) {
      if (disposed) return track(noopLike, "module watch") as Cancel;
      return track(metro.onEach(filter, callback), "module watch") as Cancel;
    },
    waitForPath: function (path, callback) {
      if (disposed) return track(noopLike, "module wait") as Cancel;
      return track(metro.waitForPath(path, callback), "module wait") as Cancel;
    },
    onDispose: function (fn) {
      if (typeof fn !== "function") throw new TypeError("onStop/onDispose needs a function");
      track(fn, "stop callback");
    },
    dispose: function () {
      disposed = true;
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
    get disposed() { return disposed; },
  };
}
