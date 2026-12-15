import type { Bridge } from "./bridge";
import { G } from "./env";
import type { Logger } from "./logger";
import type { Metro } from "./metro";
import { errorMessage } from "./util";

/**
 * Reload and restart (docs/architecture.md, "Reload and restart").
 *
 *  - Reload: Discord's JavaScript runs again in the same process. The loader
 *    injects Fushicho into the new run, so plugin installs, updates and
 *    switches and JavaScript tweaks apply, and the app stays open. Tried with
 *    Discord's own BundleUpdaterManager.reload first (what Discord's updater
 *    uses), then the loader's `app.reload` (React Native's ReactHost.reload).
 *  - Restart: the process ends and Android starts Discord again; needed for
 *    native tweaks. The loader only relaunches when Android allows it (Discord
 *    in the foreground). For a JavaScript-only change (`restart("js")`) a
 *    relaunch that can't be made becomes a reload; otherwise Discord closes and
 *    the user is told to open it again.
 */

export type RestartKind = "native" | "js";

export interface AppActionsDeps {
  bridge: Bridge;
  metro: Metro;
  log: Logger;
  toast(text: string): void;
  /** Saves pending settings; resolves to false when they couldn't be saved. */
  flush(): Promise<boolean>;
  /** Runs before a reload (index.ts: confirms with boot.ok that this run booted). */
  beforeReload?(): Promise<void>;
}

export const RELOAD_FAILED = "Fushicho could not reload Discord. Close Discord and open it again to apply the change.";
export const CLOSING = "Discord closes now and can't reopen by itself: open it again.";
export const RELOADING_INSTEAD = "Discord can't restart by itself right now, so it reloads instead.";

export function createAppActions(deps: AppActionsDeps) {
  const log = deps.log;

  /** Discord's BundleUpdaterManager native module, if it has reload(). */
  function bundleUpdater(): any {
    const tries: Array<() => any> = [
      function () { return typeof G.__turboModuleProxy === "function" ? G.__turboModuleProxy("BundleUpdaterManager") : null; },
      function () { const p = G.nativeModuleProxy; return p != null ? p.BundleUpdaterManager : null; },
      function () {
        const rn = deps.metro.find(deps.metro.filters.byProps("NativeModules"));
        return rn && rn.NativeModules ? rn.NativeModules.BundleUpdaterManager : null;
      },
    ];
    for (let i = 0; i < tries.length; i++) {
      try {
        const m = tries[i]();
        if (m != null && typeof m.reload === "function") return m;
      } catch (_) {
        /* next place */
      }
    }
    return null;
  }

  function reloadNow(): Promise<void> {
    return (deps.beforeReload ? deps.beforeReload() : Promise.resolve()).then(startReload);
  }

  function startReload(): Promise<void> {
    const bu = bundleUpdater();
    if (bu) {
      try {
        log.info("reload: using Discord's BundleUpdaterManager.reload");
        bu.reload();
        return Promise.resolve();
      } catch (e) {
        log.warn("reload: Discord's BundleUpdaterManager.reload failed:", e);
      }
    } else {
      log.info("reload: Discord's BundleUpdaterManager.reload not found; asking the loader");
    }
    return deps.bridge.call("app.reload").then(function (how: unknown) {
      log.info("reload: the loader started it (" + String(how) + ")");
    });
  }

  function reload(): void {
    deps.flush().then(function (saved) {
      if (!saved) log.warn("reloading although the config could not be saved");
      return reloadNow();
    }).then(undefined, function (e: unknown) {
      log.error("reload failed:", e);
      deps.toast(RELOAD_FAILED);
    });
  }

  function askLoader(ifCannotReopen: "fail" | "close"): Promise<any> {
    return deps.bridge.call("app.restart", { ifCannotReopen: ifCannotReopen }).then(undefined, function (e: unknown) {
      // A loader from before reload existed takes no arguments (and always closes).
      if (/expects no arguments/.test(errorMessage(e))) {
        log.info("restart: the loader takes no options; restarting the old way");
        return deps.bridge.call("app.restart");
      }
      throw e;
    });
  }

  function restart(kind?: RestartKind): void {
    const jsOnly = kind === "js";
    deps.flush().then(function (saved) {
      if (!saved) log.warn("restarting although the config could not be saved");
      log.info("restart: asking the loader to restart Discord" + (jsOnly ? " (or reload if it can't reopen)" : ""));
      return askLoader(jsOnly ? "fail" : "close");
    }).then(function (answer: unknown) {
      if (answer === "closing") {
        log.warn("restart: Discord can't reopen by itself; it closes");
        deps.toast(CLOSING);
      } else {
        log.info("restart: Discord is reopening");
      }
    }, function (e: unknown) {
      if (jsOnly && deps.bridge.available) {
        log.warn("restart: " + errorMessage(e) + "; reloading instead");
        deps.toast(RELOADING_INSTEAD);
        reloadNow().then(undefined, function (e2: unknown) {
          log.error("reload failed:", e2);
          deps.toast(RELOAD_FAILED);
        });
        return;
      }
      log.error("restart failed:", e);
      deps.toast("Fushicho could not restart Discord: " + errorMessage(e) + ". Close Discord and open it again.");
    });
  }

  return { reload: reload, restart: restart };
}
