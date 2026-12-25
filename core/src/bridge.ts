import type { NativePayload } from "./env";
import type { Logger } from "./logger";
import type { Metro } from "./metro";
import { nativeModule } from "./nativeModule";
import { errorMessage, hasTimers, jsonClone, later } from "./util";

/**
 * Bridge client, version 1 (contract section 4).
 *
 * The loader hooks React Native's FileReaderModule.readAsDataURL on the Java
 * side. A call whose argument has a `fushicho` key is answered by the loader
 * with `{ result }` or `{ error }`; any other call reaches the original.
 */

const MODULE = "FileReaderModule";
export const BRIDGE_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 15000;
/** For the files of a backup, which can be large. */
const HOLD_TIMEOUT_MS = 30000;

interface FileReaderLike {
  readAsDataURL(data: unknown): unknown;
}

export interface Bridge {
  call(method: string, ...args: unknown[]): Promise<any>;
  readonly available: boolean;
}

export interface BridgeInternals {
  api: Bridge;
  callWithTimeout(method: string, args: unknown[], timeoutMs: number): Promise<any>;
  /** Why the bridge can't be used right now, or null if it looks usable. */
  problem(): string | null;
  /** From now on only the returned `call` may save the config or change the files `covers` names (backup.ts), until `release`. */
  hold(covers: (path: string) => boolean): Hold;
}

export interface Hold {
  call(method: string, ...args: unknown[]): Promise<any>;
  release(): void;
}

export function createBridge(native: NativePayload, metro: Metro, log: Logger): BridgeInternals {
  let cached: FileReaderLike | null = null;
  let held: ((path: string) => boolean) | null = null;

  /** Whether this call would change something that is being put back. */
  function isHeld(method: string, args: unknown[]): boolean {
    if (!held) return false;
    return method === "config.set" || ((method === "fs.write" || method === "fs.delete") && held(String(args[0])));
  }

  function lookup(): FileReaderLike | null {
    return cached || (cached = nativeModule(metro, MODULE, "readAsDataURL"));
  }

  function problem(): string | null {
    if (!native.present) return "the loader's native payload (__fushicho_native) is missing";
    if (native.bridgeVersion !== BRIDGE_VERSION) {
      return "the loader offers bridge version " + String(native.bridgeVersion) + ", the core needs " + BRIDGE_VERSION;
    }
    if (!lookup()) return "React Native's " + MODULE + " native module was not found";
    return null;
  }

  function callWithTimeout(method: string, args: unknown[], timeoutMs: number): Promise<any> {
    if (isHeld(method, args)) return Promise.reject(new Error("a backup is being put back, so nothing else is saved until Discord restarts"));
    return send(method, args, timeoutMs);
  }

  function send(method: string, args: unknown[], timeoutMs: number): Promise<any> {
    return new Promise(function (resolve, reject) {
      if (typeof method !== "string" || !method) {
        reject(new TypeError("bridge.call needs a method name"));
        return;
      }
      const why = problem();
      if (why) {
        reject(new Error("Fushicho bridge unavailable: " + why + " (method " + method + ")"));
        return;
      }
      let payload: unknown;
      try {
        payload = { fushicho: { method: method, args: jsonClone(args, "bridge arguments for " + method) } };
      } catch (e) {
        reject(e);
        return;
      }
      let settled = false;
      let cancelTimer = function () {};
      function finish(ok: boolean, value: unknown) {
        if (settled) return;
        settled = true;
        cancelTimer();
        if (ok) resolve(value);
        else reject(value);
      }
      if (timeoutMs > 0 && hasTimers()) {
        cancelTimer = later(function () {
          finish(false, new Error("Fushicho bridge: " + method + " timed out after " + timeoutMs + " ms"));
        }, timeoutMs);
      }
      let pending: any;
      try {
        pending = (cached as FileReaderLike).readAsDataURL(payload);
      } catch (e) {
        finish(false, new Error("Fushicho bridge: " + method + " failed: " + errorMessage(e)));
        return;
      }
      if (!pending || typeof pending.then !== "function") {
        finish(false, new Error("Fushicho bridge: " + MODULE + ".readAsDataURL did not return a promise"));
        return;
      }
      pending.then(
        function (res: any) {
          if (res != null && typeof res === "object") {
            if ("error" in res && res.error != null) {
              finish(false, new Error("Fushicho bridge: " + method + ": " + String(res.error)));
              return;
            }
            if ("result" in res) {
              finish(true, res.result === undefined ? null : res.result);
              return;
            }
          }
          // A string (data URL) means the original method ran: the loader's hook is missing.
          finish(false, new Error("Fushicho bridge: the loader did not answer " + method + " (is the loader's bridge hook installed?)"));
        },
        function (e: unknown) {
          finish(false, new Error("Fushicho bridge: " + method + " was rejected: " + errorMessage(e)));
        },
      );
    });
  }

  const api: Bridge = {
    call: function (method: string) {
      return callWithTimeout(method, Array.prototype.slice.call(arguments, 1), DEFAULT_TIMEOUT_MS);
    },
    get available() {
      return problem() === null;
    },
  };

  log.debug("bridge client ready");
  function hold(covers: (path: string) => boolean): Hold {
    held = covers;
    return {
      call: function (method: string) { return send(method, Array.prototype.slice.call(arguments, 1), HOLD_TIMEOUT_MS); },
      release: function () { held = null; },
    };
  }

  return { api: api, callWithTimeout: callWithTimeout, problem: problem, hold: hold };
}
