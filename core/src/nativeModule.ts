import { G } from "./env";
import type { Metro } from "./metro";

/**
 * A native module's JS object, or null when it isn't there or has no `method`.
 *
 * Where it lives depends on the React Native architecture, so we look in
 * several places, in this order:
 *  1. global.__turboModuleProxy(name)  - new architecture with the bridge
 *  2. global.nativeModuleProxy[name]   - bridgeless, and legacy modules
 *  3. NativeModules[name] from React Native's own module, found through Metro
 *
 * Discord's own JS around a module often loads only when it is first used, so
 * looking for that would find nothing; the native side is always there.
 */
export function nativeModule(metro: Metro, name: string, method: string): any {
  const tries: Array<() => any> = [
    function () { return typeof G.__turboModuleProxy === "function" ? G.__turboModuleProxy(name) : null; },
    function () { const p = G.nativeModuleProxy; return p != null ? p[name] : null; },
    function () {
      const rn = metro.find(metro.filters.byProps("NativeModules"));
      return rn && rn.NativeModules ? rn.NativeModules[name] : null;
    },
  ];
  for (let i = 0; i < tries.length; i++) {
    try {
      const m = tries[i]();
      if (m != null && typeof m[method] === "function") return m;
    } catch (_) {
      /* next place */
    }
  }
  return null;
}
