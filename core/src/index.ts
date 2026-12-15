/*
 * Fushicho core.
 *
 * Runs inside Discord's JavaScript engine (Hermes) just BEFORE Discord's own
 * bundle: the Android loader injects home/native.js, then this file, then
 * every plugin file, then lets Discord's bundle load (docs/architecture.md).
 *
 * Nothing here may break Discord: every step that touches Discord is guarded,
 * and a failure is logged (logcat, tag ReactNativeJS, prefix "[Fushicho]").
 */
import { createBridge } from "./bridge";
import { createConfigStore } from "./config";
import { G, readNativePayload } from "./env";
import { createLogger } from "./logger";
import { createMetro } from "./metro";
import { createPatcherCore } from "./patcher";
import { createPlugins } from "./plugins";
import { createScope } from "./scope";
import { createStorage, SHARED_NAMESPACE } from "./storage";
import { createTweaks, type TweakContext } from "./tweaks/index";
import { createNoTrack } from "./tweaks/noTrack";
import { createSettingsUi } from "./ui/settings";
import { createToast } from "./ui/toast";
import { flushParkedTimers, hasTimers, later } from "./util";

declare const __FUSHICHO_VERSION__: string;

const VERSION = typeof __FUSHICHO_VERSION__ === "string" ? __FUSHICHO_VERSION__ : "0.0.0-dev";
const BOOT_OK_DELAY_MS = 10000;

function main(): void {
  const log = createLogger();

  if (G.fushicho != null) {
    log.warn("core loaded twice; keeping the first copy (" + String(G.fushicho.version) + ")");
    return;
  }

  const native = readNativePayload();
  if (!native.present) log.warn("no native payload (__fushicho_native): running without the loader's config and bridge");

  const metroInternals = createMetro(log);
  const metro = metroInternals.api;
  const patcherCore = createPatcherCore(log);
  const patcher = patcherCore.create("");
  const bridgeInternals = createBridge(native, metro, log);
  const bridge = bridgeInternals.api;
  const config = createConfigStore(native.config, bridgeInternals, log);

  // ---------------------------------------------------------------- state
  let ready = false;
  let readyScheduled = false;
  const readyCallbacks: Array<() => void> = [];
  let safeMode = native.safeModeReason != null || config.data.safeMode === true;
  let safeModeReason: string | null = native.safeModeReason || (config.data.safeMode ? "user" : null);

  function onReady(fn: () => void): void {
    if (typeof fn !== "function") throw new TypeError("onReady needs a function");
    if (!ready) {
      readyCallbacks.push(fn);
      return;
    }
    try {
      fn();
    } catch (e) {
      log.error("onReady callback failed:", e);
    }
  }

  const toast = createToast(metro, log, function () { return ready; }, onReady);

  function makeScope(owner: string) {
    return createScope(owner, patcherCore.create(owner), metro, log);
  }

  // ---------------------------------------------------------------- tweaks
  const tweaks = createTweaks(
    config,
    log,
    function (id): TweakContext {
      const scope = makeScope("tweak " + id);
      let alive = true;
      scope.onDispose(function () { alive = false; });
      const ctx = scope as TweakContext;
      ctx.log = createLogger("tweak:" + id);
      ctx.onReady = function (fn) {
        onReady(function () { if (alive) fn(); });
      };
      return ctx;
    },
    function () { return safeMode; },
  );
  tweaks.register(createNoTrack());

  // ---------------------------------------------------------------- plugins
  let api: any = null; // the public object, built below

  const plugins = createPlugins({
    config: config,
    log: log,
    isReady: function () { return ready; },
    isSafeMode: function () { return safeMode; },
    makeApi: function (id) {
      const scope = makeScope("plugin " + id);
      let alive = true;
      scope.onDispose(function () { alive = false; });
      const scoped = {
        id: id,
        version: VERSION,
        get ready() { return ready; },
        onReady: function (fn: () => void) { onReady(function () { if (alive) fn(); }); },
        onStop: scope.onDispose,
        log: createLogger(id),
        metro: Object.freeze({
          filters: metro.filters,
          find: metro.find,
          findAll: metro.findAll,
          findModule: metro.findModule,
          findByProps: metro.findByProps,
          findByName: metro.findByName,
          findByStoreName: metro.findByStoreName,
          waitFor: scope.waitFor,
          onEach: scope.onEach,
          get moduleCount() { return metro.moduleCount; },
        }),
        patcher: Object.freeze(scope.patcher),
        plugins: api.plugins,
        tweaks: api.tweaks,
        storage: Object.freeze(createStorage(config, id)),
        bridge: api.bridge,
        ui: api.ui,
        app: api.app,
      };
      return { api: Object.freeze(scoped), scope: scope };
    },
  });

  // ---------------------------------------------------------------- app
  function setSafeMode(on: boolean): void {
    const value = !!on;
    config.setSafeMode(value);
    if (value === safeMode) return;
    safeMode = value;
    if (value) {
      safeModeReason = "user";
      plugins.stopAll();
      tweaks.undoAll();
      toast("Fushicho safe mode on: plugins and tweaks are off. Fushicho stays off from the next start until safe mode is turned off in the Fushicho app.");
    } else {
      safeModeReason = null;
      tweaks.applyEnabled();
      if (ready) plugins.startAll();
      toast("Fushicho safe mode off: plugins and tweaks are on.");
    }
  }

  function restart(): void {
    config.flush().then(function (saved) {
      if (!saved) log.warn("restarting although the config could not be saved");
      return bridge.call("app.restart");
    }).then(undefined, function (e: unknown) {
      log.error("restart failed:", e);
      toast("Fushicho could not restart Discord: " + String(e && (e as Error).message ? (e as Error).message : e));
    });
  }

  const settingsScope = makeScope("settings");
  const settings = createSettingsUi({
    metro: metro,
    log: createLogger("settings"),
    scope: settingsScope,
    snapshot: function () {
      return {
        version: VERSION,
        loaderVersion: native.loaderVersion,
        discordVersion: native.discord.versionName
          ? native.discord.versionName + (native.discord.versionCode != null ? " (" + native.discord.versionCode + ")" : "")
          : null,
        safeMode: safeMode,
        safeModeReason: safeModeReason,
        bridgeProblem: bridgeInternals.problem(),
        pluginsPath: native.paths.plugins,
        plugins: plugins.api.list(),
        tweaks: tweaks.api.list(),
      };
    },
    setSafeMode: setSafeMode,
    setTweak: function (id, on) { tweaks.api.setEnabled(id, on); },
    setPlugin: function (id, on) { plugins.api.setEnabled(id, on); },
    restart: restart,
  });

  // ---------------------------------------------------------------- public API
  api = {
    version: VERSION,
    get ready() { return ready; },
    onReady: onReady,
    log: createLogger(),
    metro: Object.freeze({
      filters: metro.filters,
      find: metro.find,
      findAll: metro.findAll,
      findModule: metro.findModule,
      findByProps: metro.findByProps,
      findByName: metro.findByName,
      findByStoreName: metro.findByStoreName,
      waitFor: metro.waitFor,
      onEach: metro.onEach,
      get moduleCount() { return metro.moduleCount; },
    }),
    patcher: Object.freeze(patcher),
    plugins: Object.freeze(plugins.api),
    tweaks: Object.freeze(tweaks.api),
    storage: Object.freeze(createStorage(config, SHARED_NAMESPACE)),
    bridge: Object.freeze(bridge),
    ui: Object.freeze({ toast: toast, openSettings: settings.openSettings }),
    app: Object.freeze({
      get safeMode() { return safeMode; },
      get safeModeReason() { return safeModeReason; },
      setSafeMode: setSafeMode,
      restart: restart,
      info: Object.freeze({
        loaderVersion: native.loaderVersion,
        discordVersionName: native.discord.versionName,
        discordVersionCode: native.discord.versionCode,
        home: native.paths.home,
        plugins: native.paths.plugins,
      }),
    }),
  };
  G.fushicho = Object.freeze(api);

  // ---------------------------------------------------------------- ready
  function markReady(): void {
    if (ready) return;
    ready = true;
    flushParkedTimers();
    log.info("Discord finished booting; " + metro.moduleCount + " modules seen, " + plugins.api.count + " plugins registered");
    if (metro.moduleCount === 0 && !metroInternals.bundleRanBefore) {
      log.error("no Discord modules were seen: finding modules won't work in this Discord version");
    }
    if (safeMode) {
      toast(safeModeReason === "crash-loop"
        ? "Fushicho: Discord kept crashing, so safe mode is on and plugins are off. Turn it off in Settings > Fushicho."
        : "Fushicho safe mode is on: plugins are off.");
    } else {
      plugins.startAll();
    }
    const callbacks = readyCallbacks.splice(0);
    for (let i = 0; i < callbacks.length; i++) {
      try {
        callbacks[i]();
      } catch (e) {
        log.error("onReady callback failed:", e);
      }
    }
    settings.reportLater();
    later(function () {
      bridge.call("boot.ok").then(
        function () { log.info("boot.ok sent"); },
        function (e: unknown) { log.warn("boot.ok failed:", e); },
      );
    }, BOOT_OK_DELAY_MS);
  }

  function scheduleReady(): void {
    if (readyScheduled) return;
    readyScheduled = true;
    // "Discord finished booting" = the first zero-delay timer after the first
    // global __r(...) call: the bundle's boot calls run synchronously, so the
    // timer fires once the whole bundle has executed.
    if (hasTimers() || typeof Promise !== "function") {
      later(markReady, 0);
      return;
    }
    // No timers yet (unexpected boot order): wait for the current script to
    // finish, then use a timer if one exists by then.
    Promise.resolve().then(function () {
      if (hasTimers()) later(markReady, 0);
      else markReady();
    });
  }

  metroInternals.setGlobalRequireListener(scheduleReady);
  if (metroInternals.bundleRanBefore) scheduleReady();

  // ---------------------------------------------------------------- start
  if (!safeMode) tweaks.applyEnabled();
  settings.install();

  log.info("core " + VERSION + " loaded (loader " + String(native.loaderVersion) + ", safe mode " + (safeMode ? String(safeModeReason) : "off") + ")");
}

try {
  main();
} catch (e) {
  try {
    createLogger().error("core failed to start; Discord continues without it:", e);
  } catch (_) {
    /* nothing else we can do */
  }
}
