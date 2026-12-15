import { G, type NativePayload } from "./env";
import type { Logger } from "./logger";
import type { Metro } from "./metro";
import { errorMessage, hasTimers, jsonClone, later } from "./util";

/**
 * Bridge client, version 1 (contract section 4).
 *
 * The loader hooks React Native's FileReaderModule.readAsDataURL on the Java
 * side. A call whose argument has a `fushicho` key is answered by the loader
 * with `{ result }` or `{ error }`; any other call reaches the original.
 *
 * Where the JS object for that native module lives depends on the React
 * Native architecture, so we look in several places, in this order:
 *  1. global.__turboModuleProxy(name)  - new architecture with the bridge
 *  2. global.nativeModuleProxy[name]   - bridgeless, and legacy modules
 *  3. NativeModules[name] from React Native's own module, found through Metro
 */

const MODULE = "FileReaderModule";
export const BRIDGE_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 15000;

interface FileReaderLike {
  readAsDataURL(data: unknown): unknown;
}

function usable(m: unknown): m is FileReaderLike {
  try {
    return m != null && typeof (m as any).readAsDataURL === "function";
  } catch (_) {
    return false;
  }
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
}

export function createBridge(native: NativePayload, metro: Metro, log: Logger): BridgeInternals {
  let cached: FileReaderLike | null = null;

  function lookup(): FileReaderLike | null {
    if (cached) return cached;
    const tries: Array<() => unknown> = [
      function () { return typeof G.__turboModuleProxy === "function" ? G.__turboModuleProxy(MODULE) : null; },
      function () { const p = G.nativeModuleProxy; return p != null ? p[MODULE] : null; },
      function () {
        const rn = metro.find(metro.filters.byProps("NativeModules"));
        return rn && rn.NativeModules ? rn.NativeModules[MODULE] : null;
      },
    ];
    for (let i = 0; i < tries.length; i++) {
      let m: unknown = null;
      try {
        m = tries[i]();
      } catch (_) {
        m = null;
      }
      if (usable(m)) {
        cached = m;
        return m;
      }
    }
    return null;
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
  return { api: api, callWithTimeout: callWithTimeout, problem: problem };
}
