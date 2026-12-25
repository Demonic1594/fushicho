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
import { createBackup } from "./backup";
import { createBridge } from "./bridge";
import { createConfigStore } from "./config";
import { createCrashHistory } from "./crashes";
import { G, readNativePayload } from "./env";
import { createLogger, logLineCount, logLinesAfter, onLogLine, recentLog } from "./logger";
import { createMetro } from "./metro";
import { createPatcherCore } from "./patcher";
import { createPlugins } from "./plugins";
import { createAppActions, type RestartKind } from "./restart";
import { createScope } from "./scope";
import { createStorage, SHARED_NAMESPACE } from "./storage";
import { createBadValues } from "./tweaks/badValues";
import { createCrashLog } from "./tweaks/crashLog";
import { createCrashRecover } from "./tweaks/crashRecover";
import { createTweaks } from "./tweaks/index";
import { createNativeTweaks } from "./tweaks/native";
import { createNoTrack } from "./tweaks/noTrack";
import { createQuietStartup } from "./tweaks/quietStartup";
import { createRejections } from "./tweaks/rejections";
import { createSentryOff } from "./tweaks/sentryOff";
import { createStartNotice } from "./tweaks/startNotice";
import { createStartupTimings } from "./tweaks/startupTimings";
import { createTweakGuard } from "./tweaks/tweakGuard";
import { checkValue, normalizePage, valueFor } from "./ui/pages";
import { inUse, pluginPageId } from "./ui/screens";
import { createSettingsUi } from "./ui/settings";
import { createCompat } from "./compat";
import { makeFetchText } from "./compat/install";
import { createDiscordHelpers } from "./discord";
import { createLibrary } from "./library";
import { builtInPlugins } from "./library/builtins";
import { createLibraryScreens, joinExtensions } from "./library/screens";
import { createFonts } from "./looks/fonts";
import { createIcons } from "./looks/icons";
import { createLists } from "./looks/list";
import { createLookScreens } from "./looks/screens";
import { createThemes } from "./themes";
import { createThemeScreens } from "./themes/screens";
import { createUpdates } from "./updates";
import { createFinder, type Finder } from "./finder";
import { buildDiagnostics } from "./diagnostics";
import { checkParts } from "./parts";
import { createToast } from "./ui/toast";
import { errorMessage, flushParkedTimers, hasTimers, later } from "./util";

declare const __FUSHICHO_VERSION__: string;
declare const __FUSHICHO_BUILD__: string;

const VERSION = typeof __FUSHICHO_VERSION__ === "string" ? __FUSHICHO_VERSION__ : "0.0.0-dev";
/** For people: also says which build this is ("0.1.0+e14ee25"). Plugins get the plain one. */
const FULL_VERSION = VERSION + (typeof __FUSHICHO_BUILD__ === "string" ? __FUSHICHO_BUILD__ : "");
const BOOT_OK_DELAY_MS = 10000;
/** A theme made for another Discord version is made again this long after the start, when things are calm. */
const THEME_CHECK_DELAY_MS = 3000;
/** For one font file: up to 24 MB, on a slow connection. */
const FONT_DOWNLOAD_MS = 300000;
/** How much longer boot.ok waits for Vendetta plugins that are still starting. */
const BOOT_OK_EXTRA_WAIT_MS = 20000;
/** native.safeModeReason when the loader could not read config.json (contract section 5). */
const CONFIG_UNREADABLE = "config-unreadable";
// Fallback ready path (see startMetroProbe): how often to look for Metro and
// how long before starting without it.
const METRO_PROBE_INTERVAL_MS = 250;
const METRO_WAIT_MS = 15000;

const LOG_FILE = "logs/core.log";
const LOG_FILE_DELAY_MS = 2000;
/** How much of a log file "Share log" sends: the newest characters, so the share sheet stays fast. */
const SHARE_LOG_MAX = 60000;
const LOG_FILE_MAX_FAILURES = 3;

/**
 * Saves the core's recent log lines to logs/core.log in Fushicho's folder a
 * moment after each new line, so the log can be read on the phone (Files app)
 * without a computer. Gives up quietly after a few failed writes.
 */
function startLogFile(bridge: { call(method: string, ...args: unknown[]): Promise<any>; readonly available: boolean }, discordVersion: string | null): void {
  let scheduled = false;
  let failures = 0;
  function save(): void {
    scheduled = false;
    if (failures >= LOG_FILE_MAX_FAILURES || !bridge.available) return;
    let text: string;
    try {
      text = "Fushicho core " + FULL_VERSION + " log" + (discordVersion ? ", Discord " + discordVersion : "") + "\n" + recentLog().join("\n") + "\n";
      bridge.call("fs.write", LOG_FILE, text).then(
        function () { failures = 0; },
        function () { failures++; },
      );
    } catch (_) {
      failures++;
    }
  }
  onLogLine(function () {
    // Only cheap checks here: this runs on every log line. bridge.available may scan
    // Discord's modules, so save() checks it, at most once per delay.
    if (scheduled || failures >= LOG_FILE_MAX_FAILURES) return;
    scheduled = true;
    later(save, LOG_FILE_DELAY_MS);
  });
}

const LOADER_LOG_DELAY_MS = 300;
/** The loader takes 64 000 characters per log.write and drops the rest. */
const LOADER_LOG_MAX = 60000;

/**
 * Copies the core's log lines (not debug) into the loader's log, logs/loader.log,
 * through the bridge's log.write, so one file shows both. The first failed
 * write is reported once through onFail (a toast), then forwarding stops.
 */
function startLoaderLog(bridge: { call(method: string, ...args: unknown[]): Promise<any>; readonly available: boolean }, onFail: (why: string) => void): void {
  let sent = 0;
  let scheduled = false;
  let stopped = false;
  let waits = 0;
  function flush(): void {
    scheduled = false;
    if (stopped) return;
    if (!bridge.available) {
      // The bridge may need Discord's modules first; give up after about 30 s.
      if (++waits > 15) {
        stopped = true;
        onFail("its link to the loader is not available");
        return;
      }
      later(flush, 2000);
      scheduled = true;
      return;
    }
    let lines = logLinesAfter(sent);
    if (!lines.length) return;
    sent = logLineCount();
    let size = 0;
    for (let i = 0; i < lines.length; i++) {
      size += lines[i].length + 1;
      if (size <= LOADER_LOG_MAX || !i) continue;
      // The rest goes in the next call.
      sent -= lines.length - i;
      lines = lines.slice(0, i);
      scheduled = true;
      later(flush, 0);
    }
    bridge.call("log.write", lines.join("\n")).then(undefined, function (e: unknown) {
      if (stopped) return;
      stopped = true;
      onFail(errorMessage(e));
    });
  }
  onLogLine(function () {
    if (scheduled || stopped) return;
    scheduled = true;
    later(flush, LOADER_LOG_DELAY_MS);
  });
  scheduled = true;
  later(flush, 0);
}

function main(): void {
  const coreStartedAt = Date.now();
  const log = createLogger();

  if (G.fushicho != null) {
    log.warn("core loaded twice; keeping the first copy (" + String(G.fushicho.version) + ")");
    return;
  }

  const native = readNativePayload();
  if (!native.present) log.warn("no native payload (__fushicho_native): running without the loader's config and bridge");

  const metroInternals = createMetro(log);
  const metro = metroInternals.api;
  // Hook errors per owner: tweakGuard counts a tweak's, a plugin's are counted for its row.
  let onHookError: (owner: string, e: unknown) => void = function () {};
  const patcherCore = createPatcherCore(log, function (owner, e) { onHookError(owner, e); });
  const patcher = patcherCore.create("");
  const bridgeInternals = createBridge(native, metro, log);
  const bridge = bridgeInternals.api;
  // The loader could not read config.json: native.config is the defaults, and
  // writing them back would replace the user's config (the loader refuses
  // config.set then too). Safe mode for this boot, nothing persisted.
  const configUnreadable = native.safeModeReason === CONFIG_UNREADABLE;
  const config = createConfigStore(native.config, bridgeInternals, log, !configUnreadable, function () { watchBackground(); });
  startLogFile(bridgeInternals.api, native.discord.versionName);
  const crashHistory = createCrashHistory(bridgeInternals.api, log);

  // ---------------------------------------------------------------- state
  let ready = false;
  let starting = true; // until the plugins that are on were started
  let readyAt: number | null = null;
  let readyScheduled = false;
  const readyCallbacks: Array<() => void> = [];
  // Effective safe mode for this boot. config.data.safeMode stays the STORED
  // value (it is what every config save writes back); crash-loop safe mode
  // comes only from native.safeModeReason and is never persisted. Only
  // app.setSafeMode changes the stored value. Any non-null reason from the
  // loader ("crash-loop", "config-unreadable", "user", or one added later)
  // means safe mode.
  let safeMode = native.safeModeReason != null || config.data.safeMode === true;
  let safeModeReason: string | null = native.safeModeReason || (config.data.safeMode ? "user" : null);

  // In a start in safe mode the loader runs no plugin file (contract section 1): turning safe
  // mode off brings the tweaks and built-in plugins on, the installed ones only come with a reload.
  const pluginFilesSkipped = safeMode;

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

  // Timers stop while Discord is in the background, and it may be closed from there: what was
  // changed just before is then written at once. Listened for from the first change on, not at boot.
  let backgroundWatched = false;
  function watchBackground(): void {
    if (backgroundWatched || !ready) return;
    try {
      const RN = metro.find(metro.filters.byProps("View", "Text", "ScrollView", "Switch"));
      const AppState = RN && RN.AppState;
      if (!AppState || typeof AppState.addEventListener !== "function") return;
      backgroundWatched = true;
      AppState.addEventListener("change", function (state: unknown) {
        if (state === "background" || state === "inactive") config.flush();
      });
    } catch (e) {
      backgroundWatched = true;
      log.warn("settings can't be saved early when Discord goes to the background:", e);
    }
  }

  const toast = createToast(metro, log, function () { return ready; }, onReady);
  startLoaderLog(bridgeInternals.api, function (why) {
    log.warn("could not write to the loader's log:", why);
    onReady(function () { toast("Fushicho can't reach its loader: " + why); });
  });

  let weakLogged = false;
  function makeScope(owner: string) {
    if (!weakLogged) {
      weakLogged = true;
      log.info(typeof (globalThis as any).WeakRef === "function"
        ? "scopes: patches on objects that aren't module exports are held weakly"
        : "scopes: this engine has no WeakRef; every patch is held until its owner stops");
    }
    return createScope(owner, patcherCore.create(owner), metro, log, metroInternals.isModuleExports);
  }

  // ---------------------------------------------------------------- themes
  // Before Discord's code runs: its colours have to be there before anything reads them.
  const colorTable = metro.filters.byProps("SemanticColor", "RawColor");
  const themes = createThemes({
    config: config,
    bridge: bridge,
    waitFor: function (callback) { metro.waitFor(colorTable, callback); },
    find: function () { return metro.find(colorTable); },
    text: typeof G.__fushicho_theme === "string" ? G.__fushicho_theme : null,
    build: native.discord.versionCode + "/" + native.discord.bundleKey,
    safeMode: function () { return safeMode; },
    log: createLogger("themes"),
    fetchText: makeFetchText(),
  });
  themes.start();
  onReady(function () { later(themes.afterStart, THEME_CHECK_DELAY_MS); });
  const icons = createIcons({
    bridge: bridge,
    fetchText: makeFetchText(),
    storage: createStorage(config, "_looks"),
    waitFor: function (callback) { metro.waitFor(metro.filters.byProps("addCustomSourceTransformer"), callback); },
    safeMode: function () { return safeMode; },
    log: createLogger("icons"),
  });
  icons.start();
  const fonts = createFonts({
    bridge: bridge,
    fetchText: makeFetchText(),
    download: function (url, path, sha256) { return bridgeInternals.callWithTimeout("fonts.download", [url, path, sha256], FONT_DOWNLOAD_MS); },
    shown: native.nativeFonts ? native.nativeFonts.key : "",
    log: createLogger("fonts"),
  });

  // ---------------------------------------------------------------- tweaks
  const discordVersion = native.discord.versionName
    ? native.discord.versionName + (native.discord.versionCode != null ? " (" + native.discord.versionCode + ")" : "")
    : null;
  const tweaks = createTweaks({
    config: config,
    log: log,
    makeScope: makeScope,
    isSafeMode: function () { return safeMode; },
    isReady: function () { return ready; },
    onReady: onReady,
    nativeReports: native.nativeTweaks,
    discordVersion: discordVersion,
    toast: function (text) { onReady(function () { toast(text); }); },
  });
  tweaks.register(createNoTrack());
  tweaks.register(createSentryOff());
  tweaks.register(createTweakGuard(tweaks.tripped));
  tweaks.register(createCrashLog({
    onModuleError: metroInternals.onModuleError,
    discordVersion: discordVersion,
    record: function (message, stack) { crashHistory.record(message, stack, discordVersion); },
  }));
  // A crash of Discord's JavaScript: a reload is enough when Discord can't reopen by itself.
  tweaks.register(createCrashRecover({ metro: metro, restart: function () { restart("js"); } }));
  // Async errors nobody handled, named by plugin file; on before Discord's bundle runs.
  tweaks.register(createRejections({ plugins: function () { return plugins.api.list(); } }));
  // Values from plugins that crash Discord's native code.
  tweaks.register(createBadValues({
    pluginsRun: function () { return plugins.anyRunning(); },
    afterLast: function (o, n, f) { return patcherCore.afterLast("tweak badValues", o, n, f); },
  }));
  tweaks.register(createStartupTimings({
    loaderStartedAt: native.startedAt,
    coreStartedAt: coreStartedAt,
    readyAt: function () { return readyAt; },
    stats: metroInternals.stats,
  }));
  tweaks.register(createQuietStartup());
  // The start notice says how much of Discord Fushicho can see, so a problem shows on the phone without logs.
  tweaks.register(createStartNotice(VERSION, toast, function () {
    const parts: string[] = [];
    if (metro.moduleCount === 0) parts.push("It can't see Discord's modules, so its settings and tracking blocking are off.");
    else parts.push("(" + metro.moduleCount + " Discord modules)");
    const problem = bridgeInternals.problem();
    if (problem) parts.push("Its link to the loader isn't working: " + problem + ".");
    const tripped = tweaks.tripped();
    if (tripped.length) parts.push("Turned off after errors: " + tripped.join(", ") + ".");
    return parts.join(" ");
  }));
  createNativeTweaks().forEach(function (def) { tweaks.register(def); });

  // ---------------------------------------------------------------- plugins
  let api: any = null; // the public object, built below
  // Settings UI, created further down: the kit is only needed once a plugin draws something.
  let kitFrom: ReturnType<typeof createSettingsUi> | null = null;
  const getKit = function () { return kitFrom ? kitFrom.getKit() : null; };
  const discordHelpers = createDiscordHelpers({ metro: metro, scope: makeScope("api.discord"), log: createLogger("discord"), isStarting: function () { return starting; }, toast: function (t) { toast(t); }, getKit: getKit });

  let finder: Finder; // needs the plugins; set below, before any plugin registers
  const plugins = createPlugins({
    config: config,
    log: log,
    isReady: function () { return ready; },
    isSafeMode: function () { return safeMode; },
    isHeld: function (id) { return finder.holds(id); },
    timings: function (id) { return patcherCore.timings("plugin " + id); },
    makeApi: function (id) {
      const scope = makeScope("plugin " + id);
      let alive = true;
      scope.onDispose(function () { alive = false; });
      const storage = createStorage(config, id);
      const logger = createLogger(id);
      let discord: any = null; // made when the plugin first reads it
      const scoped = {
        id: id,
        version: VERSION,
        get ready() { return ready; },
        onReady: function (fn: () => void) { onReady(function () { if (alive) fn(); }); },
        onStop: scope.onDispose,
        log: logger,
        get discord() { return discord || (discord = discordHelpers.forPlugin(id, scope, logger)); },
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
          findByPath: metro.findByPath,
          waitForPath: scope.waitForPath,
          get moduleCount() { return metro.moduleCount; },
        }),
        patcher: Object.freeze(discordHelpers.watchPatches(id, scope.patcher, scope)),
        plugins: api.plugins,
        tweaks: api.tweaks,
        storage: Object.freeze(storage),
        settings: Object.freeze(makePluginSettings(id, scope, storage, function () { return alive; })),
        bridge: api.bridge,
        ui: api.ui,
        app: api.app,
      };
      return { api: Object.freeze(scoped), scope: scope };
    },
  });

  onHookError = function (owner, e) {
    if (owner.indexOf("tweak ") === 0) tweaks.reportError(owner.slice(6), e);
    else if (owner.indexOf("plugin ") === 0) plugins.noteHookError(owner.slice(7), e);
  };

  builtInPlugins().forEach(plugins.registerBuiltIn);

  // `api.settings`: the plugin's settings page and its values (ui/pages.ts).
  function currentPage(id: string) {
    const raw = plugins.settingsOf(id);
    return raw == null ? null : normalizePage(raw);
  }
  function makePluginSettings(id: string, scope: { onDispose(fn: () => void): void }, storage: ReturnType<typeof createStorage>, isAlive: () => boolean) {
    // The page this run defined last; put back to the static page when the run stops.
    let defined: unknown;
    let disposerSet = false;
    // The same values as `storage`; what is saved through it is a setting, not one of the plugin's own notes.
    const values = createStorage(config, id, function () { discordHelpers.settingChanged(id); });
    return {
      /** Replaces the plugin's settings page until it stops; returns the problems found (empty when fine). */
      define: function (page: unknown): string[] {
        if (page === null || typeof page !== "object") throw new TypeError("settings.define needs a page object like { title, items: [...] }");
        const checked = normalizePage(page);
        if (checked.errors.length) log.warn("plugin " + id + ": problems in its settings page: " + checked.errors.join("; "));
        // An api kept from a stopped run must not replace the page of the run after it.
        if (!isAlive()) {
          log.warn("plugin " + id + " is stopped: settings.define() through its old api is ignored");
          return checked.errors.slice();
        }
        defined = page;
        plugins.setRuntimeSettings(id, page);
        if (!disposerSet) {
          disposerSet = true;
          scope.onDispose(function () {
            if (defined !== undefined && plugins.settingsOf(id) === defined) plugins.setRuntimeSettings(id, undefined);
            defined = undefined;
          });
        }
        return checked.errors.slice();
      },
      /** The value of a setting: stored, else its default from the settings page. */
      get: function (key: string): any {
        return valueFor(currentPage(id), storage, key);
      },
      /** Saves a value; throws a TypeError when the settings page declares `key` and the value doesn't fit it. */
      set: function (key: string, value: unknown): void {
        const problem = checkValue(currentPage(id), key, value);
        if (problem) throw new TypeError(problem);
        values.set(key, value);
      },
      /** Opens this plugin's page in Settings > Fushicho, or one of its sub pages ("a/b"). */
      open: function (subPage?: string): boolean {
        const path = typeof subPage === "string" && subPage ? subPage.split("/") : [];
        return settings.openSettings(pluginPageId(id, path));
      },
    };
  }

  // ---------------------------------------------------------------- app
  function setSafeMode(on: boolean): void {
    const value = !!on;
    if (configUnreadable) {
      // The stored config is unknown (it may have safe mode on or plugins
      // disabled) and can't be saved: stay in safe mode until a restart.
      if (!value) {
        log.warn("safe mode can't be turned off: config.json could not be read when Discord started");
        toast("Fushicho can't turn safe mode off: its config file could not be read when Discord started. Restart Discord to try again.");
      }
      return;
    }
    config.setSafeMode(value);
    if (value === safeMode) return;
    safeMode = value;
    if (value) {
      safeModeReason = "user";
      plugins.stopAll();
      tweaks.undoAll();
      toast("Fushicho safe mode on: plugins and tweaks are off, also after a restart, until you turn safe mode off in Discord's Settings > Fushicho.");
    } else {
      safeModeReason = null;
      tweaks.applyEnabled();
      if (ready) plugins.startAll();
      toast(pluginFilesSkipped
        ? "Fushicho safe mode off: tweaks are on. Reload Discord to load your plugins."
        : "Fushicho safe mode off: plugins and tweaks are on.");
    }
  }

  // Reload (the app stays open) and restart (the process ends), restart.ts.
  // Each injection counts towards crash-loop protection until boot.ok; a reload
  // the user asks for in a run that booted (ready) first confirms that run, so
  // a few quick reloads never add up to safe mode.
  let bootOkSent = false;
  const appActions = createAppActions({
    bridge: bridge, metro: metro, log: createLogger("app"), toast: function (t) { toast(t); },
    flush: function () {
      compat.flushStorage(); // first: the bridge then does these writes before the reload
      return config.flush();
    },
    beforeReload: function () {
      if (bootOkSent || !ready) return Promise.resolve();
      return bridge.call("boot.ok").then(function () {
        bootOkSent = true;
        log.info("boot.ok sent before the reload: this run booted");
      }, function (e: unknown) { log.warn("boot.ok before the reload failed:", e); });
    },
  });
  function restart(kind?: RestartKind): void {
    appActions.restart(kind === "js" ? "js" : "native");
  }
  function reload(): void {
    appActions.reload();
  }


  // Hands text to Android's share sheet (React Native's Share), or copies it when Share isn't
  // there or `how` is "copy", so a log can be sent without a file manager.
  function shareText(text: string, title: string, what: string, how: "share" | "copy"): Promise<void> {
    return Promise.resolve().then(function (): Promise<void> | void {
      if (how === "share") {
        const RN = metro.find(metro.filters.byProps("View", "Text", "ScrollView", "Switch"));
        const Share = RN && RN.Share;
        if (Share && typeof Share.share === "function") {
          return Promise.resolve(Share.share({ message: text, title: title })).then(function () {});
        }
      }
      const Clipboard = metro.find(metro.filters.byProps("setString", "getString"));
      if (Clipboard && typeof Clipboard.setString === "function") {
        Clipboard.setString(text);
        toast("Copied " + what + ". Paste it where you want to send it.");
        return;
      }
      throw new Error("Fushicho can't share or copy here");
    });
  }

  // Shares the end of a log file (as it is: it isn't scrubbed; Share diagnostics is).
  function shareLog(which: "loader" | "core"): void {
    const path = which === "loader" ? "logs/loader.log" : LOG_FILE;
    bridge.call("fs.read", path).then(function (read: unknown): Promise<void> | void {
      if (typeof read !== "string" || !read) {
        toast("No " + which + " log yet.");
        return;
      }
      let text: string = read;
      if (text.length > SHARE_LOG_MAX) text = "[... first " + (text.length - SHARE_LOG_MAX) + " characters cut]\n" + text.slice(-SHARE_LOG_MAX);
      return shareText(text, "Fushicho " + which + " log", "the " + which + " log", "share").then(undefined, function (e: unknown) {
        if (errorMessage(e) !== "Fushicho can't share or copy here") throw e;
        toast("Fushicho can't share or copy here. The file is files/fushicho/" + path + " in Discord's data.");
      });
    }).then(undefined, function (e: unknown) {
      log.error("sharing the " + which + " log failed:", e);
      toast("Could not share the " + which + " log: " + errorMessage(e));
    });
  }

  // Share diagnostics (diagnostics.ts): versions, the tweak report, the plugin list and recent
  // log lines in one scrubbed text.
  function collectDiagnostics(): Promise<string> {
    const readLoader: Promise<string | null> = bridge.available
      ? bridge.call("fs.read", "logs/loader.log").then(function (t: unknown) {
        return typeof t === "string" ? t : null;
      }, function (e: unknown) { return "(the loader log could not be read: " + errorMessage(e) + ")"; })
      : Promise.resolve("(the loader log could not be read: the link to the loader isn't working)");
    return readLoader.then(function (loaderLog) {
      let d: any = {};
      try {
        d = compat.api.shared.debug.getDebugInfo() || {};
      } catch (e) {
        log.warn("diagnostics: reading the versions failed:", e);
      }
      const sub = function (o: any, k: string): any { return o && typeof o === "object" ? o[k] : undefined; };
      let summary = "";
      try {
        summary = tweaks.summary();
      } catch (_) {
        summary = "";
      }
      return buildDiagnostics({
        generatedAt: new Date().toISOString(),
        core: FULL_VERSION,
        loader: native.loaderVersion,
        discord: discordVersion,
        react: sub(d.react, "version"),
        reactNative: sub(d.react, "nativeVersion"),
        hermes: sub(d.hermes, "version"),
        bytecode: sub(d.hermes, "bytecodeVersion"),
        android: sub(d.os, "version"),
        sdk: sub(d.os, "sdk"),
        safeMode: safeMode,
        safeModeReason: safeModeReason,
        bridgeProblem: bridgeInternals.problem(),
        moduleCount: metro.moduleCount,
        pathCount: metro.pathCount,
        update: updates.describe(),
        theme: themes.describe() && themes.describe() + "; Android: " + (native.nativeTheme || "nothing reported"),
        looks: [native.nativeFonts && "fonts: " + native.nativeFonts.note, icons.describe() && "icons: " + icons.describe()].filter(Boolean).join("; "),
        tweaks: tweaks.api.list(),
        tweakSummary: summary,
        plugins: inUse(plugins.api.list()).map(function (p) { return Object.assign({}, p, { times: p.running ? plugins.api.speed(p.id) : [] }); }),
        parts: discordCheck(),
        coreLog: recentLog(),
        loaderLog: loaderLog,
      });
    });
  }

  /** Which Discord parts plugins can use on this phone (parts.ts). */
  function discordCheck() {
    return checkParts(metro, plugins.api.list().filter(function (p) { return p.running; }));
  }

  function shareDiagnostics(how: "share" | "copy"): void {
    collectDiagnostics().then(function (text) {
      return shareText(text, "Fushicho diagnostics", "the diagnostics", how);
    }).then(undefined, function (e: unknown) {
      log.error("sharing the diagnostics failed:", e);
      toast("Could not " + (how === "copy" ? "copy" : "share") + " the diagnostics: " + errorMessage(e));
    });
  }

  // ------------------------------------------------- Vendetta plugins (compat/)
  // Created before the settings UI, which shows its pages; it reaches the UI
  // kit lazily, once `settings` exists.
  const compat = createCompat({
    log: createLogger("vendetta"),
    makeLogger: createLogger,
    metro: metro,
    defined: metroInternals.defined,
    plugins: plugins.api,
    bridge: bridge,
    version: VERSION,
    discordVersion: discordVersion || "unknown",
    discordBundle: native.discord.bundleKey,
    toast: function (text) { onReady(function () { toast(text); }); },
    getKit: getKit,
    restart: function () { restart(); },
    reload: function () { reload(); },
    appInfo: function () { return appInfo(); },
    prefs: createStorage(config, "_vendetta"),
    setPluginError: plugins.setError,
    noteHookError: plugins.noteHookError,
    guardPatcher: patcherCore.create("vendetta guard"),
    routeAdded: function (route) { return kitFrom ? kitFrom.hasRoute(route) : false; },
    settingChanged: function (id) { discordHelpers.settingChanged(id, true); },
  });
  compat.setSharedPatcher(patcherCore.create("vendetta"));
  Object.keys(compat.pluginApi).forEach(function (k) {
    Object.defineProperty(plugins.api, k, { value: (compat.pluginApi as any)[k], enumerable: true });
  });

  // ------------------------------------------------- plugin library (library/)
  const pluginLibrary = createLibrary({
    fetchText: makeFetchText(),
    bridge: bridge,
    storage: createStorage(config, "_library"),
    plugins: plugins.api.list,
    removePlugin: plugins.remove,
    setEnabled: function (id, on) { plugins.api.setEnabled(id, on); },
    pluginFilesSkipped: pluginFilesSkipped,
    hold: function () { return finder.searching(); },
    updated: function (names) { toast("Fushicho updated " + names.join(", ") + ". Reload Discord to use " + (names.length === 1 ? "it." : "them.")); },
    log: createLogger("library"),
  });
  const library = createLibraryScreens({
    library: pluginLibrary,
    reload: function () { reload(); },
    toast: function (t) { toast(t); },
    log: createLogger("library"),
  });

  const lists = createLists(makeFetchText());
  const lookScreens = createLookScreens({
    lists: lists,
    fonts: fonts,
    icons: icons,
    safeMode: function () { return safeMode; },
    restart: function () { restart(); },
    reload: function () { reload(); },
    toast: function (t) { toast(t); },
    log: createLogger("looks"),
  });
  const themeScreens = createThemeScreens({
    themes: themes,
    lists: lists,
    more: lookScreens.rows,
    pickColor: function (color, onPick) {
      const m = metro.findByPath("modules/color_picker/native/showCustomColorPickerActionSheet.tsx");
      if (!m || typeof m.default !== "function") return false;
      m.default({ color: parseInt(color.slice(1, 7), 16) || 0, onSelect: function (n: any) { if (typeof n === "number") onPick("#" + ("00000" + n.toString(16)).slice(-6)); } });
      return true;
    },
    safeMode: function () { return safeMode; },
    restart: function () { restart(); },
    toast: function (t) { toast(t); },
    log: createLogger("themes"),
  });

  finder = createFinder({
    storage: createStorage(config, "_finder"),
    plugins: plugins.api.list,
    setEnabled: function (id, on) { plugins.api.setEnabled(id, on); },
    setError: plugins.setError,
    versionBefore: pluginLibrary.before,
    leaveSafeMode: function () { if (config.data.safeMode) config.setSafeMode(false); },
    safeMode: function () { return safeMode; },
    safeModeReason: function () { return safeModeReason; },
    lastStartCrashed: native.lastStartCrashed,
    reload: reload,
    toast: function (t) { toast(t); },
    log: createLogger("finder"),
  });

  const updates = createUpdates({
    bridge: bridge,
    config: config,
    storage: createStorage(config, "_updates"),
    reload: reload,
    toast: function (t) { toast(t); },
    log: createLogger("updates"),
  });

  const backup = createBackup({
    bridge: bridgeInternals,
    config: config,
    unreadable: configUnreadable,
    metro: metro,
    flushStorage: compat.flushStorage,
    restart: function () { restart(); },
    toast: function (t) { toast(t); },
    version: FULL_VERSION,
    log: createLogger("backup"),
  });

  const settingsScope = makeScope("settings");
  const settings = createSettingsUi({
    metro: metro,
    log: createLogger("settings"),
    scope: settingsScope,
    snapshot: function () {
      return {
        version: FULL_VERSION,
        loaderVersion: native.loaderVersion,
        discordVersion: discordVersion,
        safeMode: safeMode,
        safeModeReason: safeModeReason,
        bridgeProblem: bridgeInternals.problem(),
        pluginsPath: native.paths.plugins,
        pluginFilesSkipped: pluginFilesSkipped,
        plugins: plugins.api.list(),
        tweaks: tweaks.api.list(),
        moduleCount: metro.moduleCount,
        pathCount: metro.pathCount,
      };
    },
    setSafeMode: setSafeMode,
    setTweak: function (id, on) { tweaks.api.setEnabled(id, on); },
    setTweakOption: function (id, key, on) { tweaks.api.setOption(id, key, on); },
    setPlugin: function (id, on) { plugins.api.setEnabled(id, on); },
    restart: function () { restart(); },
    reload: reload,
    shareLog: shareLog,
    shareDiagnostics: shareDiagnostics,
    discordCheck: discordCheck,
    pluginSettings: plugins.settingsOf,
    pluginStorage: function (id) { return createStorage(config, id, function () { discordHelpers.settingChanged(id); }); },
    restartPlugin: plugins.restart,
    recentLog: recentLog,
    crashes: crashHistory.list,
    clearCrashes: crashHistory.clear,
    toast: toast,
    extensions: joinExtensions([finder.screens, themeScreens, lookScreens.screens, updates.screens, backup.screens, library, compat.screens]),
    hiddenRoutes: compat.routes,
  });
  kitFrom = settings;

  // ---------------------------------------------------------------- app.info
  // `fushicho.app.info()` returns a fresh object. The same static fields are
  // also readable as properties of the function (`app.info.loaderVersion`),
  // for code written against the first version where `info` was an object.
  const staticInfo = {
    loaderVersion: native.loaderVersion,
    discordVersionName: native.discord.versionName,
    discordVersionCode: native.discord.versionCode,
    home: native.paths.home,
    plugins: native.paths.plugins,
  };
  const appInfo: any = function info() {
    return {
      version: VERSION,
      loaderVersion: staticInfo.loaderVersion,
      discordVersionName: staticInfo.discordVersionName,
      discordVersionCode: staticInfo.discordVersionCode,
      home: staticInfo.home,
      plugins: staticInfo.plugins,
      safeMode: safeMode,
      safeModeReason: safeModeReason,
    };
  };
  Object.keys(staticInfo).forEach(function (k) {
    Object.defineProperty(appInfo, k, { value: (staticInfo as any)[k], enumerable: true });
  });
  Object.freeze(appInfo);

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
      findByPath: metro.findByPath,
      waitForPath: metro.waitForPath,
      get moduleCount() { return metro.moduleCount; },
      get pathCount() { return metro.pathCount; },
    }),
    patcher: Object.freeze(patcher),
    plugins: Object.freeze(plugins.api),
    tweaks: Object.freeze(tweaks.api),
    storage: Object.freeze(createStorage(config, SHARED_NAMESPACE)),
    bridge: Object.freeze(bridge),
    ui: Object.freeze({ toast: toast, openSettings: settings.openSettings }),
    vendetta: compat.api,
    app: Object.freeze({
      get safeMode() { return safeMode; },
      get safeModeReason() { return safeModeReason; },
      setSafeMode: setSafeMode,
      /** Ends Discord's process and has Android start it again (needed for native tweaks). */
      restart: function () { restart(); },
      /** Runs Discord's JavaScript again with Fushicho; the app stays open. */
      reload: reload,
      info: appInfo,
      discordCheck: discordCheck,
    }),
  };
  G.fushicho = Object.freeze(api);

  // ---------------------------------------------------------------- ready
  let degraded = false; // ready without having found Metro

  function markReady(): void {
    if (ready) return;
    ready = true;
    readyAt = Date.now();
    flushParkedTimers();
    log.info("Discord finished booting; " + metro.moduleCount + " modules seen, " + plugins.api.count + " plugins registered");
    if (metro.moduleCount === 0 && !metroInternals.bundleRanBefore && !degraded) {
      log.error("no Discord modules were seen: finding modules won't work in this Discord version");
    }
    try {
      finder.beforeStart();
    } catch (e) {
      log.error("the plugin finder failed:", e);
    }
    if (safeMode) {
      toast(safeModeReason === "crash-loop"
        ? "Fushicho: Discord kept crashing, so safe mode is on and plugins are off. Turn it off in Settings > Fushicho."
        : configUnreadable
          ? "Fushicho: its config file (config.json) could not be read, so safe mode is on for this start, plugins are off and settings aren't saved. Restart Discord to try again."
          : "Fushicho safe mode is on: plugins are off.");
    } else {
      plugins.startAll();
    }
    starting = false;
    const callbacks = readyCallbacks.splice(0);
    for (let i = 0; i < callbacks.length; i++) {
      try {
        callbacks[i]();
      } catch (e) {
        log.error("onReady callback failed:", e);
      }
    }
    settings.reportLater();
    crashHistory.load();
    updates.start();
    pluginLibrary.start();
    later(function () {
      // A Vendetta plugin still starting (its finders may be loading modules)
      // is waited for, a bounded time, so a crash it causes counts towards
      // crash-loop protection.
      compat.afterStarts(function () {
        try {
          compat.report();
        } catch (e) {
          log.warn("the Vendetta plugin report failed:", e);
        }
        finder.worked();
        bridge.call("boot.ok").then(
          function () { bootOkSent = true; log.info("boot.ok sent"); },
          function (e: unknown) { log.warn("boot.ok failed:", e); },
        );
      }, BOOT_OK_EXTRA_WAIT_MS);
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

  // Fallback ready path, for when the global `__r` call is never seen (with
  // Hermes, a non-empty __METRO_GLOBAL_PREFIX__ and metro >= 0.88 Discord
  // calls `<prefix>__r`, and the prefix is set without our setter running).
  // A timer callback never runs in the middle of a script, so once a timer
  // finds Metro's globals, Discord's bundle has run all its synchronous code:
  // that is "Discord finished booting" too. If Metro is still not found after
  // METRO_WAIT_MS, start anyway (degraded): plugins start, module finders
  // return nothing until modules appear, and boot.ok is still sent, because
  // a missing Metro is not a crash and must not count towards safe mode.
  let probeStarted = false;
  function startMetroProbe(): void {
    if (probeStarted || ready) return;
    probeStarted = true;
    let waited = 0;
    function step(): void {
      if (ready) return;
      let found = false;
      try {
        found = metroInternals.probe();
      } catch (e) {
        log.error("looking for Metro failed:", e);
      }
      if (found) {
        markReady();
        return;
      }
      if (waited >= METRO_WAIT_MS) {
        degraded = true;
        log.warn("Discord's module system (Metro) was not found " + METRO_WAIT_MS / 1000 + " s after timers started; " +
          "starting anyway: plugins start, but module finders return nothing until modules appear");
        markReady();
        return;
      }
      waited += METRO_PROBE_INTERVAL_MS;
      later(step, METRO_PROBE_INTERVAL_MS);
    }
    later(step, 0);
  }

  // Timers may exist already (bridgeless React Native installs them natively)
  // or appear while the bundle's first module runs (React Native's
  // InitializeCore). In the second case, notice a plain assignment to the
  // global setTimeout; one made with defineProperty replaces our accessor,
  // and then the `__r` path above is the only one.
  function whenTimersExist(fn: () => void): void {
    if (hasTimers()) {
      fn();
      return;
    }
    let desc: PropertyDescriptor | undefined;
    try {
      desc = Object.getOwnPropertyDescriptor(G, "setTimeout");
    } catch (_) {
      desc = undefined;
    }
    if (desc && (!desc.configurable || desc.get || desc.set)) return;
    let current = desc ? desc.value : undefined;
    try {
      Object.defineProperty(G, "setTimeout", {
        configurable: true,
        enumerable: desc ? !!desc.enumerable : true,
        get: function () { return current; },
        set: function (v) {
          current = v;
          try {
            Object.defineProperty(G, "setTimeout", { value: v, writable: true, configurable: true, enumerable: true });
          } catch (_) {
            /* keep the accessor; it still returns the value */
          }
          if (typeof v === "function") {
            try {
              fn();
            } catch (e) {
              log.error("ready fallback failed:", e);
            }
          }
        },
      });
    } catch (e) {
      log.warn("cannot watch for timers; the ready fallback is off:", e);
    }
  }
  whenTimersExist(startMetroProbe);

  // Old-architecture React Native installs timers with polyfillGlobal, which
  // uses Object.defineProperty: that replaces the accessor above without
  // calling its setter, so the timer path never fires there. A bridge answer
  // needs no timers: the loader answers on the native side, and React Native
  // delivers it in a later JS task, after the scripts already queued (Discord's
  // bundle) have run. Starting the probe from there is safe to repeat
  // (startMetroProbe runs once), and it only starts once timers exist, since
  // a probe step without timers would wait until "ready".
  // On the old architecture the bridge's native module can't be reached
  // before Discord's bundle defines React Native's NativeModules (it sets the
  // global __fbGenNativeModule), so a call that fails without timers is made
  // once more after that assignment, from a promise job, which runs after the
  // bundle's synchronous code.
  let bridgeProbeRetried = false;
  function startMetroProbeFromBridge(): void {
    const settled = function (): void {
      if (ready || probeStarted) return;
      if (hasTimers()) {
        startMetroProbe();
        return;
      }
      if (bridgeProbeRetried || typeof Promise !== "function") return;
      bridgeProbeRetried = true;
      whenGlobalAssigned("__fbGenNativeModule", function () {
        Promise.resolve().then(startMetroProbeFromBridge);
      });
    };
    try {
      bridge.call("bridge.info").then(settled, function (e: unknown) {
        log.debug("bridge.info at start failed (" + errorMessage(e) + ")");
        settled();
      });
    } catch (e) {
      log.debug("bridge.info at start failed (" + errorMessage(e) + ")");
    }
  }

  // Calls fn once when a script assigns `name` on the global object (a plain
  // assignment; defineProperty replaces the accessor silently, as above).
  function whenGlobalAssigned(name: string, fn: () => void): void {
    let desc: PropertyDescriptor | undefined;
    try {
      desc = Object.getOwnPropertyDescriptor(G, name);
    } catch (_) {
      desc = undefined;
    }
    if (desc) return; // already there: nothing to wait for
    let current: unknown;
    try {
      Object.defineProperty(G, name, {
        configurable: true,
        enumerable: true,
        get: function () { return current; },
        set: function (v) {
          current = v;
          try {
            Object.defineProperty(G, name, { value: v, writable: true, configurable: true, enumerable: true });
          } catch (_) {
            /* keep the accessor; it still returns the value */
          }
          try {
            fn();
          } catch (e) {
            log.error("ready fallback failed:", e);
          }
        },
      });
    } catch (e) {
      log.debug("cannot watch " + name + ": " + errorMessage(e));
    }
  }
  if (typeof Promise === "function") startMetroProbeFromBridge();

  // ---------------------------------------------------------------- start
  if (!safeMode) tweaks.applyEnabled();
  settings.install();

  log.info("core " + FULL_VERSION + " loaded (loader " + String(native.loaderVersion) + ", safe mode " + (safeMode ? String(safeModeReason) : "off") + ")");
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
