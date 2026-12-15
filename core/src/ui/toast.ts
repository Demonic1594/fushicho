import { G } from "../env";
import type { Logger } from "../logger";
import type { Metro } from "../metro";

/**
 * Android toast through React Native's ToastAndroid (found through Metro), or
 * straight through the native ToastAndroid module if React Native's JS module
 * isn't there. Before Discord finished booting the toast waits for "ready".
 * Never throws.
 */
export function createToast(metro: Metro, log: Logger, isReady: () => boolean, onReady: (fn: () => void) => void) {
  const queue: string[] = [];
  let queued = false;

  function viaReactNative(message: string): boolean {
    const rn = metro.find(metro.filters.byProps("ToastAndroid"));
    const t = rn && rn.ToastAndroid;
    if (!t || typeof t.show !== "function") return false;
    t.show(message, typeof t.SHORT === "number" ? t.SHORT : 0);
    return true;
  }

  function viaNativeModule(message: string): boolean {
    let m: any = null;
    try {
      if (typeof G.__turboModuleProxy === "function") m = G.__turboModuleProxy("ToastAndroid");
    } catch (_) {
      m = null;
    }
    if (!m) {
      try {
        m = G.nativeModuleProxy ? G.nativeModuleProxy.ToastAndroid : null;
      } catch (_) {
        m = null;
      }
    }
    if (!m || typeof m.show !== "function") return false;
    m.show(message, 0); // 0 = Toast.LENGTH_SHORT
    return true;
  }

  function show(message: string): boolean {
    try {
      if (viaReactNative(message)) return true;
    } catch (e) {
      log.warn("toast via React Native failed:", e);
    }
    try {
      if (viaNativeModule(message)) return true;
    } catch (e) {
      log.warn("toast via native module failed:", e);
    }
    return false;
  }

  function flush() {
    queued = false;
    const list = queue.splice(0);
    for (let i = 0; i < list.length; i++) {
      if (!show(list[i])) log.warn("no way to show a toast; message was:", list[i]);
    }
  }

  return function toast(text: unknown): boolean {
    const message = String(text);
    if (isReady()) {
      if (show(message)) return true;
      log.warn("no way to show a toast; message was:", message);
      return false;
    }
    queue.push(message);
    if (!queued) {
      queued = true;
      onReady(flush);
    }
    return true;
  };
}
