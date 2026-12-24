import type { Bridge } from "../bridge";
import { G } from "../env";
import type { Logger } from "../logger";
import type { Metro, MetroDefined } from "../metro";
import type { Patcher } from "../patcher";
import type { PluginsApi } from "../plugins";
import type { Kit } from "../ui/kit";
import { errorMessage, later } from "../util";
import { createCommands } from "./commands";
import { createCommon } from "./common";
import { createBunny } from "./bunny";
import { guardEarlyLoads } from "./earlyLoad";
import { createEager, vdFilters } from "./eager";
import {
  checkMeta, FILE_PREFIX, fetchCandidate, makeFetchText, normalizeSource, PLUGIN_ID_PREFIX, slugFor, STORAGE_DIR, versionOf,
  type Candidate, type FetchText, type VdMeta,
} from "./install";
import { createGuard, currentRun, sharedGuard, type PluginRun, type RunHealth } from "./guard";
import { createVdPatcher } from "./patcher";
import { createPluginRequests } from "./requests";
import { createVdScreens } from "./screens";
import { createStartGuard } from "./startGuard";
import {
  awaitSyncWrapper, createProxy, fileBackend, loadStorage, makeUseProxy, noteDeleted, safeName, wrapSync,
  type Backend, type FileIo, type StoredProxy,
} from "./storage";
import { getDebugInfo, installLoaderGlobals, makeIdentity, makeLoaderConfig, makeReadOnlyMap, makeSettings, readSysColors } from "./shared";
import { createFallbacks } from "./fallbacks";
import { createTypographyGuard } from "./typography";
import { createUi } from "./ui";
import { createCustomPages, CUSTOM_PAGE_ROUTE, isComponent } from "./pages";
import { findInReactTree, findInTree, makeConstants, safeFetch, unfreeze, without } from "./utils";

/**
 * Vendetta-format plugin compatibility (docs/plugins.md "Vendetta plugins").
 *
 * Fushicho implements the public API that Vendetta, Bunny, Revenge and Kettu
 * give their plugins (the `vendetta` object: same names, argument orders and
 * behaviour) with its own code, on top of its metro, patcher, bridge and
 * settings kit. Installed plugins are ordinary Fushicho plugin files
 * (install.ts) that call `fushicho.vendetta.define(meta, factory)`; each one
 * is registered as a Fushicho plugin whose start() builds its own `vendetta`
 * object, runs the factory and calls `onLoad`, and whose stop() calls
 * `onUnload`, after which Fushicho undoes every patch it left.
 */

export const METRO_CACHE_FILE = "vendetta/metro-cache.json";

/** Key of the "Load modules for Vendetta plugins" switch in the compat layer's settings (default on). */
export const FORCE_LOADING_KEY = "forceModuleLoading";

/** A small key/value store for the compat layer's own settings (index.ts: config.json, namespace "_vendetta"). */
export interface CompatPrefs {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export interface CompatDeps {
  log: Logger;
  makeLogger(name: string): Logger;
  metro: Metro;
  defined: MetroDefined;
  plugins: PluginsApi;
  bridge: Bridge;
  version: string;
  discordVersion: string;
  /** Which JavaScript bundle Discord runs (the payload's `discord.bundle.key`), or null when unknown. */
  discordBundle?: string | null;
  toast(text: string): unknown;
  getKit(): Kit | null;
  restart(): void;
  /** Runs Discord's JavaScript again with Fushicho (installs and updates apply; the app stays open). */
  reload(): void;
  appInfo(): any;
  /** The compat layer's own settings; without it the switches keep their defaults for this session. */
  prefs?: CompatPrefs;
  /** For tests: a fetch that replaces the global one. */
  fetchText?: FetchText;
  /** Shows a message as the plugin's error on its page (null clears it). */
  setPluginError?(id: string, message: string | null): void;
  /** One of a plugin's callbacks threw (it was contained): counted on its row. */
  noteHookError?(id: string, error: unknown): void;
  /** Fushicho's patcher for the compat layer's own, never undone, patches (Flux tracking). */
  guardPatcher?: Patcher;
  /** True when Settings registered this route (ui/settings.ts: VendettaCustomPage). */
  routeAdded?(route: string): boolean;
  /** The user changed something in a plugin's storage: what it does to messages may look different. */
  settingChanged?(id: string): void;
}

interface Defined {
  meta: VdMeta;
  factory: (vendetta: any, ...timers: any[]) => any;
  instance: any;
  storage: StoredProxy | null;
  removed: boolean;
  /** The current or last run (guard.ts). */
  run: PluginRun | null;
  /** The manifest plugins see (manifestOf), made once. */
  shown?: any;
}

/**
 * The manifest a plugin (and `plugins.plugins`) sees: a copy of its own (some
 * plugins rename themselves in it, and Fushicho's own questions must still
 * name them as installed), with `hash` filled in from the installed code's
 * SHA-256 when the manifest has none, as plugins read `manifest.hash` for a
 * "Build: …" line or to spot updates.
 */
function manifestOf(d: Defined): any {
  if (d.shown) return d.shown;
  const shown: any = JSON.parse(JSON.stringify(d.meta.manifest));
  if (!shown.hash) shown.hash = d.meta.hash;
  d.shown = shown;
  return shown;
}

/** How long a start waits for an async onLoad before it counts as started (it keeps running). */
export const ONLOAD_LIMIT_MS = 15000;

export interface VdPluginSummary {
  id: string;
  name: string;
  source: string;
  version: string;
  hash: string;
  size: number;
  authors: string[];
  description: string;
  /** Its file ran this start (it is in the Plugins list). */
  loaded: boolean;
  /** Installed, updated or removed since Discord started: a reload applies it. */
  restartNeeded: boolean;
  removed: boolean;
  update: VdUpdate | null;
}

export interface VdUpdate {
  id: string;
  name: string;
  oldVersion: string;
  newVersion: string;
  oldHash: string;
  newHash: string;
  oldSize: number;
  newSize: number;
  source: string;
  /** What the new code uses (uses.ts), for the question before it is installed. */
  uses: string[];
}

export function createCompat(deps: CompatDeps) {
  const log = deps.log;
  const bridge = deps.bridge;
  const fetchText = deps.fetchText || makeFetchText();

  const io: FileIo = {
    read: function (path) {
      // Not null: that means "no such file", and a storage would later be saved over the real one.
      if (!bridge.available) return Promise.reject(new Error("the loader's bridge isn't available"));
      return bridge.call("fs.read", path);
    },
    write: function (path, text) {
      if (!bridge.available) return Promise.resolve(false);
      return bridge.call("fs.write", path, text);
    },
  };

  function deleteFile(path: string): Promise<unknown> {
    noteDeleted(io, path);
    return bridge.call("fs.delete", path);
  }

  // Forced module loading (eager.ts) happens only while a Vendetta plugin is
  // starting or running and the user's switch is on: never at boot, never for
  // Fushicho's own plugins and tweaks.
  const active = new Set<string>();
  let forceFallback = true;
  function forceLoadingOn(): boolean {
    if (!deps.prefs) return forceFallback;
    try {
      return deps.prefs.get(FORCE_LOADING_KEY) !== false;
    } catch (_) {
      return forceFallback;
    }
  }
  function setForceLoading(on: boolean): void {
    forceFallback = !!on;
    if (!deps.prefs) return;
    try {
      deps.prefs.set(FORCE_LOADING_KEY, !!on);
    } catch (e) {
      log.warn("vendetta: saving the module loading switch failed:", e);
    }
  }
  function canForce(): boolean {
    return active.size > 0 && forceLoadingOn();
  }

  // Starts in progress, so boot.ok can wait for them (index.ts): a crash while
  // a Vendetta plugin starts then still counts towards crash-loop protection.
  const starting = new Set<Promise<unknown>>();
  function afterStarts(fn: () => void, maxMs: number): void {
    if (!starting.size) {
      fn();
      return;
    }
    let done = false;
    const finish = function () {
      if (done) return;
      done = true;
      fn();
    };
    later(finish, maxMs); // at most this long, also when a start never settles
    const wait = function () {
      if (done) return;
      if (!starting.size) {
        finish();
        return;
      }
      const waits: Array<Promise<unknown>> = [];
      starting.forEach(function (p) { waits.push(p.then(undefined, function () {})); });
      Promise.all(waits).then(wait);
    };
    wait();
  }

  const eager = createEager(deps.defined, log, deps.discordVersion, {
    load: function () { return io.read(METRO_CACHE_FILE); },
    save: function (text: string) {
      io.write(METRO_CACHE_FILE, text).then(undefined, function (e) { log.warn("vendetta: writing the module cache failed:", errorMessage(e)); });
    },
  }, canForce, deps.discordBundle);
  const typo = createTypographyGuard(log);
  // Pages plugins open with navigation.push("VendettaCustomPage", ...): pages.ts.
  const pages = createCustomPages({
    log: log,
    React: function () { return commonParts.React(); },
    getKit: deps.getKit,
    routeAdded: function () {
      try {
        return deps.routeAdded ? deps.routeAdded(CUSTOM_PAGE_ROUTE) === true : false;
      } catch (_) {
        return false;
      }
    },
  });
  const commonParts = createCommon({ eager: eager, metro: deps.metro, log: log, guard: typo.guard, wrapNavigationNative: pages.wrapNavigationNative });
  const uiParts = createUi({
    eager: eager,
    log: log,
    React: commonParts.React,
    ReactNative: commonParts.ReactNative,
    tokens: commonParts.tokens,
    toastsModule: commonParts.discordToasts,
    toasts: commonParts.toastAdapter,
    constants: function () { return commonParts.common.constants; },
    getKit: deps.getKit,
    androidToast: deps.toast,
  });

  const defs = new Map<string, Defined>();
  const sessionInstalls = new Map<string, Candidate>(); // installed or updated since start (file written)
  const pendingUpdates = new Map<string, Candidate>();
  const removedIds = new Set<string>();
  const removing = new Set<string>(); // an uninstall is under way

  // ------------------------------------------------------------ shared vendetta object
  const f = vdFilters;
  // What plugins get from the finders: modules with Discord's text styles or
  // fonts are handed over through typography.ts, so a variant this Discord
  // dropped resolves to the nearest one instead of failing the plugin.
  const g = typo.guard;
  function one(filter: any): any { return g(eager.find(filter)); }
  function all(filter: any): any[] { return eager.findAll(filter).map(g); }
  const fallbacks = createFallbacks({ log: log, React: commonParts.React, ReactNative: commonParts.ReactNative });
  function byPropsOne(props: string[]): any { return one(f.byProps.apply(null, props)); }
  function lazyOf(filter: any, what: string): any { return eager.lazy(function () { return g(eager.find(filter)); }, what); }
  const metroApi = Object.freeze({
    find: function (filter: any) { return one(filter); },
    findAll: function (filter: any) { return all(filter); },
    findByProps: function (...props: any[]) { return fallbacks.findByProps(props, byPropsOne); },
    findByPropsAll: function (...props: any[]) { return all(f.byProps.apply(null, props)); },
    findByName: function (name: string, defaultExp?: boolean) {
      // Plugins that ask for "create" mean the library that makes stores, whose
      // default export it is; other functions have that name too. As in Kettu and Revenge.
      if (name === "create" && defaultExp === undefined) {
        const m = one(f.byName(name, false));
        if (m != null) return m.default;
      }
      return one(f.byName(name, defaultExp));
    },
    findByNameAll: function (name: string, defaultExp?: boolean) { return all(f.byName(name, defaultExp)); },
    findByDisplayName: function (name: string, defaultExp?: boolean) { return one(f.byDisplayName(name, defaultExp)); },
    findByDisplayNameAll: function (name: string, defaultExp?: boolean) { return all(f.byDisplayName(name, defaultExp)); },
    findByTypeName: function (name: string, defaultExp?: boolean) { return one(f.byTypeName(name, defaultExp)); },
    findByTypeNameAll: function (name: string, defaultExp?: boolean) { return all(f.byTypeName(name, defaultExp)); },
    findByStoreName: function (name: string) { return g(eager.findStore(name)); },
    findLazy: function (filter: any) { return lazyOf(filter, "A module"); },
    findByPropsLazy: function (...props: any[]) { return lazyOf(f.byProps.apply(null, props), "A module with " + props.join(", ")); },
    findByNameLazy: function (name: string, defaultExp?: boolean) { return lazyOf(f.byName(name, defaultExp), "A module named " + name); },
    findByDisplayNameLazy: function (name: string, defaultExp?: boolean) { return lazyOf(f.byDisplayName(name, defaultExp), "A module named " + name); },
    findByTypeNameLazy: function (name: string, defaultExp?: boolean) { return lazyOf(f.byTypeName(name, defaultExp), "A module named " + name); },
    findByStoreNameLazy: function (name: string) { return eager.lazy(function () { return g(eager.findStore(name)); }, "The store " + name); },
    filters: vdFilters,
    modules: eager.modules,
    common: commonParts.common,
  });

  // Every storage of a plugin's with a change not saved yet (flushAll).
  const unsavedStorages = new Set<StoredProxy>();

  /**
   * The file of the MMKV store `name`. In Vendetta a plugin's storage is the
   * store named after its id (its URL), and plugins that copy settings between
   * phones read and write it that way: here that is the plugin's storage file.
   */
  function storeFile(name: unknown): string {
    if (typeof name === "string" && name.charAt(name.length - 1) === "/") {
      try {
        if (normalizeSource(name) === name) return STORAGE_DIR + slugFor(name) + ".json";
      } catch (_) {
        /* not a plugin's URL */
      }
    }
    return "vendetta/mmkv/" + safeName(name) + ".json";
  }
  function mmkvBackend(name: string): Backend {
    const backend = fileBackend(io, storeFile(name), log);
    return {
      get: function () {
        // A running plugin's changes may still wait to be saved.
        const d = bySource(name);
        return d && d.storage && !d.removed ? d.storage.flush().then(backend.get) : backend.get();
      },
      set: backend.set,
    };
  }

  const useProxy = makeUseProxy(commonParts.React);
  const storageApi = Object.freeze({
    createProxy: function (target?: any) { return createProxy(target, log); },
    useProxy: useProxy,
    createStorage: function (backend: Backend) {
      if (!backend || typeof backend.get !== "function" || typeof backend.set !== "function") return Promise.reject(new TypeError("createStorage needs a backend with get() and set()"));
      return loadStorage(backend, log, unsavedStorages).then(function (s) { return s.proxy; });
    },
    wrapSync: wrapSync,
    awaitSyncWrapper: awaitSyncWrapper,
    createMMKVBackend: mmkvBackend,
    purgeStorage: function (name: string) {
      if (!bridge.available) return Promise.resolve();
      return deleteFile(storeFile(name)).then(function () {});
    },
    createFileBackend: function (path: string) { return fileBackend(io, "vendetta/files/" + safeName(path), log); },
  });

  // Vendetta's own calls take a source with or without its last "/".
  function isSource(meta: VdMeta, source: unknown): boolean {
    return meta.source === source || meta.id === source || (typeof source === "string" && meta.source === source + "/");
  }
  function bySource(source: unknown): Defined | undefined {
    let hit: Defined | undefined;
    defs.forEach(function (d) { if (isSource(d.meta, source)) hit = d; });
    return hit;
  }
  /** One installed this session: its file is there, and it runs after a reload. */
  function newBySource(source: unknown): Candidate | undefined {
    let hit: Candidate | undefined;
    sessionInstalls.forEach(function (c) { if (isSource(c, source)) hit = c; });
    return hit;
  }
  // New ones that start switched off, or were switched off since.
  const newOff = new Set<string>();
  function switchNew(c: Candidate, on: boolean): void {
    if (on) newOff.delete(c.id);
    else newOff.add(c.id);
    try {
      deps.plugins.setEnabled(c.id, on);
    } catch (e) {
      log.warn("vendetta: switching " + c.manifest.name + (on ? " on" : " off") + " failed:", e);
    }
    sourceChanged(c.source);
  }

  const pluginsApi: any = {
    startPlugin: function (id: string) {
      const d = bySource(id);
      const c = d && !d.removed ? undefined : newBySource(id);
      if (c) {
        switchNew(c, true);
        return Promise.resolve();
      }
      if (!d) return Promise.reject(new Error("No Vendetta plugin " + String(id)));
      later(function () { deps.plugins.setEnabled(d.meta.id, true); }, 0);
      return Promise.resolve();
    },
    stopPlugin: function (id: string, disable?: boolean) {
      const d = bySource(id);
      const c = d && !d.removed ? undefined : newBySource(id);
      if (c) {
        if (disable !== false) switchNew(c, false);
        return;
      }
      if (!d) return;
      // Later, so a plugin stopping itself from onLoad isn't stopped half way through starting.
      later(function () {
        if (disable === false) deps.plugins.stop(d.meta.id);
        else deps.plugins.setEnabled(d.meta.id, false);
      }, 0);
    },
    getSettings: function (id: string) {
      const d = bySource(id);
      return d && d.instance ? d.instance.settings : undefined;
    },
  };
  // `plugins.plugins`: the installed Vendetta plugins by source URL, shaped like the family's storage map (read-only).
  function pluginEntries(): Record<string, any> {
    const out: any = {};
    const infos = deps.plugins.list();
    defs.forEach(function (d) {
      if (d.removed) return;
      const info = infos.filter(function (p) { return p.id === d.meta.id; })[0];
      out[d.meta.source] = { id: d.meta.source, manifest: manifestOf(d), enabled: !!(info && info.enabled), update: false, js: "" };
    });
    sessionInstalls.forEach(function (c) {
      if (!out[c.source]) out[c.source] = { id: c.source, manifest: JSON.parse(JSON.stringify(c.manifest)), enabled: !newOff.has(c.id), update: false, js: "" };
    });
    return out;
  }
  const pluginsMap = makeReadOnlyMap(pluginEntries, "vendetta.plugins.plugins", log);
  // Sent from the lifecycle (startPlugin, the onStop of a run, uninstall), so a
  // plugin's switch in Fushicho's settings or a stop by the guard is heard too.
  const lastSent: Record<string, string> = Object.create(null);
  function pluginChanged(d: Defined | undefined): void {
    if (d) sourceChanged(d.meta.source);
  }
  function sourceChanged(source: string): void {
    later(function () {
      const e = pluginEntries()[source];
      const now = e ? (e.enabled ? "on" : "off") : "gone";
      if (lastSent[source] === now) return; // nothing a listener can see changed
      lastSent[source] = now;
      if (e) pluginsMap.changed(source, e);
      else pluginsMap.removed(source);
    }, 0);
  }
  pluginsApi.plugins = pluginsMap.proxy;
  // Installing, updating and removing: always the user's own yes or no (requests.ts).
  const requestsFor = createPluginRequests({
    check: check,
    install: installAs,
    checkUpdate: checkUpdate,
    update: update,
    uninstall: uninstall,
    find: function (source) {
      const d = bySource(source);
      const meta = d && !d.removed ? d.meta : newBySource(source);
      return meta ? { id: meta.id, name: meta.manifest.name } : null;
    },
    ReactNative: commonParts.ReactNative,
    toast: function (t) { deps.toast(t); },
    log: log,
  });
  /** `vendetta.plugins` for one plugin: its own name is in the questions. */
  function pluginsApiFor(id: string, asker: string): any {
    return Object.freeze(Object.assign({}, pluginsApi, requestsFor(id, asker)));
  }

  function rejectThemes() { return Promise.reject(new Error("Themes aren't supported by Fushicho.")); }
  const themesMap = makeReadOnlyMap(function () { return {}; }, "vendetta.themes.themes", log);
  const sysColors = readSysColors();
  const identity = makeIdentity(deps.version, sysColors);

  const sharedLogger = {
    log: function () { log.info.apply(null, arguments as any); },
    info: function () { log.info.apply(null, arguments as any); },
    warn: function () { log.warn.apply(null, arguments as any); },
    error: function () { log.error.apply(null, arguments as any); },
    verbose: function () { log.debug.apply(null, arguments as any); },
    trace: function () { log.debug.apply(null, arguments as any); },
    time: function () { log.debug.apply(null, arguments as any); },
  };

  const shared: any = {
    metro: metroApi,
    constants: Object.freeze(makeConstants()),
    utils: Object.freeze({ findInReactTree: findInReactTree, findInTree: findInTree, safeFetch: safeFetch, unfreeze: unfreeze, without: without }),
    debug: Object.freeze({
      getDebugInfo: function () {
        return getDebugInfo({ version: deps.version, appInfo: deps.appInfo, React: commonParts.React, ReactNative: commonParts.ReactNative });
      },
      connectToDebugger: function () { log.warn("vendetta: connectToDebugger isn't supported by Fushicho"); },
    }),
    ui: uiParts.ui,
    plugins: pluginsApiFor("", "A script"),
    themes: Object.freeze({
      themes: themesMap.proxy,
      fetchTheme: rejectThemes, installTheme: rejectThemes, selectTheme: rejectThemes, removeTheme: rejectThemes, updateThemes: rejectThemes,
      getCurrentTheme: function () { return null; },
    }),
    commands: Object.freeze({ registerCommand: function () { throw new Error("registerCommand: use the vendetta object a plugin is given"); } }),
    storage: storageApi,
    settings: makeSettings(log),
    loader: Object.freeze({ identity: identity, config: makeLoaderConfig(log) }),
    logger: Object.freeze(sharedLogger),
    version: "fushicho-" + deps.version,
    unload: function () {},
  };
  // Patches through the global object belong to no plugin and are never undone automatically.
  shared.patcher = null;

  function ensureGlobals(): void {
    const set = function (name: string, value: any) {
      if (value === undefined) return;
      try {
        if (G[name] === undefined) Object.defineProperty(G, name, { value: value, writable: true, configurable: true, enumerable: false });
      } catch (_) {
        /* leave it */
      }
    };
    set("React", commonParts.React());
    set("ReactNative", commonParts.ReactNative());
    set("vendetta", sharedObject());
    if (G.bunny === undefined) {
      try {
        // The plugin's own while its code runs, so what it patches is undone with it.
        Object.defineProperty(G, "bunny", {
          configurable: true,
          enumerable: false,
          get: function () {
            const run = currentRun();
            return bunnyOf(run && vendettaOf.get(run) || sharedObject());
          },
          set: function (value: unknown) { Object.defineProperty(G, "bunny", { value: value, writable: true, configurable: true, enumerable: false }); },
        });
      } catch (_) {
        /* leave it */
      }
    }
    installLoaderGlobals(identity, sysColors, log);
  }

  // Each `vendetta` object's `bunny`, made when a plugin first reads it.
  const vendettaOf = new WeakMap<object, any>(); // a plugin's run -> its vendetta object
  const bunnies = new WeakMap<object, any>();
  const bunnyFor = createBunny({ eager: eager, log: log, byPath: deps.metro.findByPath });
  function bunnyOf(vendetta: any): any {
    let b = bunnies.get(vendetta);
    if (!b) {
      b = bunnyFor(vendetta);
      bunnies.set(vendetta, b);
    }
    return b;
  }

  let sharedFrozen: any = null;
  let sharedPatcher: any = null;
  function sharedObject(): any {
    if (sharedFrozen) return sharedFrozen;
    const o: any = {};
    Object.keys(shared).forEach(function (k) { o[k] = shared[k]; });
    // `vendetta.patcher` outside a plugin: Fushicho's patcher with the Vendetta argument order (not undone on any stop).
    o.patcher = sharedPatcher;
    sharedFrozen = Object.freeze(o);
    return sharedFrozen;
  }

  function vendettaFor(api: any, d: Defined, storage: any, run: PluginRun): any {
    const plog: Logger = api.log;
    const o: any = {};
    Object.keys(shared).forEach(function (k) { o[k] = shared[k]; });
    o.patcher = Object.freeze(createVdPatcher(api.patcher, run));
    o.ui = guardedUi(run);
    o.plugins = pluginsApiFor(d.meta.id, d.meta.manifest.name);
    o.commands = Object.freeze(guardedCommands(createCommands(eager, api.patcher, plog, uiParts.showToast), run));
    o.plugin = Object.freeze({ id: d.meta.source, manifest: manifestOf(d), storage: storage });
    o.logger = Object.freeze({
      log: plog.info, info: plog.info, warn: plog.warn, error: plog.error,
      verbose: plog.debug, trace: plog.debug, time: plog.debug,
    });
    vendettaOf.set(run, o);
    return Object.freeze(o);
  }

  /**
   * `ui` for one plugin: what its alert buttons do runs as its code, and a
   * throw is counted for it. Discord calls them from a tap, where an error
   * nobody catches can close the app.
   */
  function guardedUi(run: PluginRun): any {
    const alerts = uiParts.ui.alerts;
    const contain = function (options: any, names: string[]): any {
      if (options === null || typeof options !== "object") return options;
      const out: any = Object.assign({}, options);
      names.forEach(function (name) {
        const f = options[name];
        if (typeof f !== "function") return;
        let logged = false;
        out[name] = function (this: any) {
          const self = this;
          const args = arguments;
          try {
            return byUser(function () { return run.call(function () { return f.apply(self, args); }); });
          } catch (e) {
            run.failed(e, "alert button (" + name + ")", !logged);
            logged = true;
            return undefined;
          }
        };
      });
      return out;
    };
    return Object.assign({}, uiParts.ui, {
      alerts: Object.assign({}, alerts, {
        showConfirmationAlert: function (options: any) { return alerts.showConfirmationAlert(contain(options, ["onConfirm", "onConfirmSecondary", "onCancel"])); },
      }),
    });
  }

  // A command's execute runs as the plugin's code; a throw is counted for it.
  function guardedCommands(cmds: { registerCommand(c: any): any }, run: PluginRun) {
    return {
      registerCommand: function (command: any) {
        if (command && typeof command === "object" && typeof command.execute === "function") {
          const execute = command.execute;
          let logged = false;
          command.execute = function (this: any) {
            const self = this;
            const args = arguments;
            try {
              return byUser(function () { return run.call(function () { return execute.apply(self, args); }); });
            } catch (e) {
              run.failed(e, "command /" + String(command.name), !logged);
              logged = true;
              try {
                uiParts.showToast("/" + String(command.name) + " failed: " + errorMessage(e));
              } catch (_) {
                /* no toast */
              }
              return undefined;
            }
          };
        }
        return cmds.registerCommand(command);
      },
    };
  }

  // ------------------------------------------------------------ plugin lifecycle (guard.ts, startGuard.ts)
  const guard = createGuard({
    log: log,
    initialising: function () { return typeof deps.defined.busy === "function" ? deps.defined.busy() : false; },
    moduleCount: function () { return deps.metro.moduleCount; },
    // Only among modules Discord already started: the guard never forces modules to load.
    flux: function () {
      const m = deps.metro;
      return m.find(m.filters.byProps("_interceptors", "dispatch")) || m.find(m.filters.byProps("dispatch", "subscribe", "unsubscribe", "register")) || null;
    },
    onFlux: function (callback) {
      deps.metro.waitFor(deps.metro.filters.byProps("dispatch", "subscribe", "unsubscribe", "register"), callback);
    },
    patcher: deps.guardPatcher || { before: noTrack, after: noTrack, instead: noTrack },
    trip: function (id, message) { turnOff(id, message); },
    noteError: deps.noteHookError,
  });
  function noTrack(): never { throw new Error("no patcher for the guard"); }
  const startGuard = createStartGuard({
    io: io,
    log: log,
    available: function () { return bridge.available; },
  });

  /** "what: e's message" as an Error with e's own call stack, so the log shows where in the plugin it happened. */
  function failure(what: string, e: unknown): Error {
    const err = new Error(what + ": " + describe(e));
    try {
      const stack = String((e as Error).stack || "");
      const frames = stack.search(/^\s+at /m);
      if (frames !== -1) err.stack = "Error: " + err.message + "\n" + stack.slice(frames).replace(/^\n/, "");
    } catch (_) {
      /* Fushicho's own stack, then */
    }
    return err;
  }

  function describe(e: unknown): string {
    const m = errorMessage(e);
    return m || "unknown error";
  }

  /** Shows `message` on the plugin's page unless it is running again (or, without `replace`, already shows one). */
  function showError(id: string, message: string, replace?: boolean): void {
    if (!deps.setPluginError) return;
    const info = deps.plugins.list().filter(function (p) { return p.id === id; })[0];
    if (info && !info.running && (replace || !info.error)) deps.setPluginError(id, message);
  }

  /** Stops the plugin, turns its switch off and shows why. */
  function turnOff(id: string, message: string): void {
    try {
      deps.plugins.setEnabled(id, false);
    } catch (e) {
      log.warn("vendetta: turning " + id + " off failed:", e);
    }
    showError(id, message, true);
  }

  function callUnload(d: Defined, stopping: boolean): void {
    const inst = d.instance;
    const run = d.run; // an async onUnload may fail after the next start
    d.instance = null;
    if (!inst || typeof inst.onUnload !== "function") return;
    const name = d.meta.manifest.name;
    const id = d.meta.id;
    const failed = function (e: unknown) {
      const message = "its onUnload failed (Fushicho undid its patches anyway): " + describe(e);
      log.error("vendetta plugin " + name + ": onUnload failed; its patches, commands and tracked subscriptions are undone anyway:", e);
      if (run) run.setFailed(message);
      if (stopping) later(function () { showError(id, message); }, 0);
    };
    try {
      const r = run ? run.call(function () { return inst.onUnload(); }) : inst.onUnload();
      if (r && typeof r.then === "function") r.then(undefined, failed);
    } catch (e) {
      failed(e);
    }
  }

  function plural(n: number, word: string): string {
    return n + " " + word + (n === 1 ? "" : /(?:ch|sh|s|x)$/.test(word) ? "es" : "s");
  }

  // Undoes what the plugin left behind and logs its health line (runs last when its scope is disposed).
  function finishRun(d: Defined, run: PluginRun, ranFor: number): void {
    let c: { patches: number; flux: number; timers: number; globals: number };
    try {
      c = run.cleanup();
    } catch (e) {
      log.error("vendetta plugin " + d.meta.manifest.name + ": cleaning up after it failed:", e);
      return;
    }
    const h = run.health();
    const left: string[] = [];
    if (c.patches) left.push(plural(c.patches, "patch"));
    if (c.flux) left.push(plural(c.flux, "Flux subscription"));
    if (c.timers) left.push(plural(c.timers, "timer"));
    if (c.globals) left.push(plural(c.globals, "global"));
    log.info("vendetta plugin " + d.meta.manifest.name + " stopped after " + Math.round(ranFor / 1000) + " s" +
      (left.length ? "; Fushicho undid what it left: " + left.join(", ") : "") +
      (h.errors ? "; " + plural(h.errors, "callback error") + " this run (last: " + h.lastError + ")" : "") +
      (h.undone.length ? "; " + plural(h.undone.length, "patch") + " undone earlier after repeated failures (" + h.undone.join(", ") + ")" : ""));
  }

  // Saves wait for a quiet moment (storage.ts), up to seconds for a big
  // storage; when Discord goes to the background (it may be closed from
  // there) or is about to reload, every pending save (also of storages plugins
  // made themselves) and the module cache are written at once.
  // Listened for from the first Vendetta plugin start on, never at boot.
  let earlyLoadsGuarded = false;
  let appStateHooked = false;
  /** Before Discord reloads and when it is left. */
  function flushAll(): void {
    startGuard.leaving();
    // A copy: saving takes a storage out of the set (or puts it back when it fails).
    Array.from(unsavedStorages).forEach(function (s) { s.flush(); });
    try {
      eager.flushCache();
    } catch (_) {
      /* written at the next quiet moment */
    }
  }
  function hookAppState(): void {
    if (appStateHooked) return;
    appStateHooked = true;
    try {
      const RN = commonParts.ReactNative();
      const AppState = RN && RN.AppState;
      if (!AppState || typeof AppState.addEventListener !== "function") return;
      AppState.addEventListener("change", function (state: unknown) {
        if (state === "background" || state === "inactive") flushAll();
        else if (state === "active") startGuard.back();
      });
    } catch (e) {
      log.warn("vendetta: can't save plugin storage when Discord goes to the background:", errorMessage(e));
    }
  }

  // A change made while the plugin handles an event, draws or starts is its own
  // bookkeeping. One made outside its callbacks (its settings page), by one of
  // its commands or by a button of its alerts is the user's.
  let userActs = 0;
  function byUser<T>(fn: () => T): T {
    userActs++;
    try {
      return fn();
    } finally {
      userActs--;
    }
  }
  function storageChanged(id: string): void {
    if (deps.settingChanged && (userActs > 0 || !currentRun())) deps.settingChanged(id);
  }

  // Plugins' code runs one at a time, each written down by the start guard first.
  let turn: Promise<unknown> = Promise.resolve();

  function startPlugin(d: Defined, api: any): Promise<void> {
    if (d.removed) {
      return Promise.reject(new Error(sessionInstalls.has(d.meta.id) ? "installed again; it starts after you reload Discord"
        : "uninstalled; reload Discord to remove it from the list"));
    }
    let stopped = false;
    const id = d.meta.id;
    const run = guard.createRun(id, d.meta.manifest.name);
    const since = Date.now();
    d.run = run;
    active.add(id);
    pluginChanged(d);
    api.onStop(function () {
      stopped = true;
      active.delete(id);
      startGuard.end(id);
      finishRun(d, run, Date.now() - since);
      pluginChanged(d);
    });
    const p = runPlugin(d, api, run, function () { return stopped; }).then(undefined, function (e: unknown) {
      if (d.run === run) active.delete(id);
      throw e;
    });
    starting.add(p);
    const settle = function () { starting.delete(p); };
    p.then(settle, settle);
    return p;
  }

  function runPlugin(d: Defined, api: any, run: PluginRun, isStopped: () => boolean): Promise<void> {
    const id = d.meta.id;
    const name = d.meta.manifest.name;
    // Its storage from an earlier start: saved, then closed, so code left over
    // from that start can't write what it still holds over the new start's.
    const old = d.storage;
    d.storage = null;
    const oldSaved = old ? old.flush().then(function () { old.close(); }) : Promise.resolve();
    return Promise.all([
      eager.ready(),
      oldSaved.then(function () { return loadStorage(fileBackend(io, STORAGE_DIR + d.meta.slug + ".json", log), log, unsavedStorages, function () { storageChanged(id); }); }),
      startGuard.load(),
    ]).then(function (results) {
      if (isStopped()) return undefined;
      d.storage = results[1];
      const blamed = startGuard.blamed(id);
      if (blamed) {
        later(function () { turnOff(id, blamed); }, 0);
        throw new Error(blamed);
      }
      const mine = turn.then(function () {
        if (isStopped()) return null;
        return startGuard.begin(id, name).then(function () {
          if (isStopped()) {
            startGuard.end(id);
            return null;
          }
          // Not a promise: the next plugin's turn starts once this one's code returned.
          return { loaded: runCode(d, api, run, isStopped) };
        });
      });
      turn = mine.then(undefined, function () {});
      return mine.then(function (box) { return box ? box.loaded : undefined; });
    }).then(undefined, function (e: unknown) {
      run.setFailed(describe(e));
      // Not when it was turned off and on meanwhile: the plugin is the new start's now.
      if (d.run === run) {
        startGuard.end(id);
        callUnload(d, false);
      }
      throw e;
    });
  }

  /** Runs the plugin's code and onLoad; resolves once onLoad settled or ONLOAD_LIMIT_MS passed. */
  function runCode(d: Defined, api: any, run: PluginRun, isStopped: () => boolean): Promise<void> {
    const id = d.meta.id;
    const name = d.meta.manifest.name;
    const before = eager.stats();
    if (!earlyLoadsGuarded && deps.guardPatcher) {
      earlyLoadsGuarded = true;
      guardEarlyLoads({ metro: deps.metro, patcher: deps.guardPatcher, log: log, loading: eager.loading });
    }
    ensureGlobals();
    hookAppState();
    const vendetta = vendettaFor(api, d, d.storage ? d.storage.proxy : {}, run);
    const t = run.timers;
    const startedAt = Date.now();
    run.snapshotGlobals();
    let instance: any;
    try {
      instance = run.call(function () {
        const raw = d.factory.call(undefined, vendetta, t.setTimeout, t.setInterval, t.clearTimeout, t.clearInterval);
        const ret = typeof raw === "function" ? raw() : raw;
        return ret != null && ret.default != null ? ret.default : ret != null ? ret : {};
      });
    } catch (e) {
      run.diffGlobals();
      throw failure("the plugin's code failed to run", e);
    }
    d.instance = instance;
    if (typeof instance.onLoad !== "function" && !isComponent(instance.settings)) {
      log.warn("vendetta plugin " + name + ": its code returned no onLoad and no settings, so it may do nothing");
    }
    defineSettings(d, api, instance);
    if (isStopped()) {
      run.diffGlobals();
      callUnload(d, false);
      return Promise.resolve();
    }
    let loaded: any;
    try {
      loaded = typeof instance.onLoad === "function" ? run.call(function () { return instance.onLoad(); }) : undefined;
    } catch (e) {
      run.diffGlobals();
      throw failure("onLoad failed", e);
    }
    run.diffGlobals();
    const done = function () {
      const ms = Date.now() - startedAt;
      run.started(ms);
      startGuard.started(id);
      const h = run.health();
      log.info("vendetta plugin " + name + " started in " + ms + " ms (" + plural(h.patches, "patch") + "; finders: " + eager.describe(before) +
        (h.errors ? "; " + plural(h.errors, "callback error") : "") + ")");
    };
    if (!loaded || typeof loaded.then !== "function") {
      done();
      return Promise.resolve();
    }
    return new Promise<void>(function (resolve, reject) {
      let settled = false;
      const cancel = later(function () {
        if (settled) return;
        settled = true;
        log.warn("vendetta plugin " + name + ": its onLoad hasn't finished after " + (ONLOAD_LIMIT_MS / 1000) + " s; Fushicho stops waiting for it (it keeps running)");
        if (!isStopped()) done();
        resolve();
      }, ONLOAD_LIMIT_MS);
      Promise.resolve(loaded).then(function () {
        if (settled) return;
        settled = true;
        cancel();
        if (!isStopped()) done();
        resolve();
      }, function (e: unknown) {
        if (!settled) {
          settled = true;
          cancel();
          reject(failure("onLoad failed", e));
          return;
        }
        // Too late for the start: stop it now, with the reason on its page.
        if (isStopped()) return;
        const message = "onLoad failed after Fushicho stopped waiting for it: " + describe(e);
        log.error("vendetta plugin " + name + ": " + message);
        run.setFailed(message);
        try {
          deps.plugins.stop(id);
        } catch (_) {
          /* already stopped */
        }
        showError(id, message, true);
      });
    });
  }

  function defineSettings(d: Defined, api: any, instance: any): void {
    const Settings = instance.settings;
    if (!isComponent(Settings)) return;
    api.settings.define({
      title: d.meta.manifest.name,
      items: [{
        type: "custom",
        render: function (React: any) {
          // Discord's or the compat layer's error boundary; Fushicho's settings page has one around custom items too.
          const comps = uiParts.components();
          const Boundary = comps ? comps.ErrorBoundary : null;
          const inner = React.createElement(Settings, {});
          const page = Boundary ? React.createElement(Boundary, null, inner) : inner;
          // Pages it opens while VendettaCustomPage isn't a route show in its place (pages.ts).
          const k = deps.getKit();
          return k ? pages.host(k, d.meta.manifest.name, page) : page;
        },
      }],
    });
  }

  // Plugins turned off after a crash in an earlier start show why on their page.
  let notesShown = false;
  function showCrashNotes(): void {
    if (notesShown) return;
    notesShown = true;
    startGuard.load().then(function () {
      const infos = deps.plugins.list();
      startGuard.offIds().forEach(function (id) {
        const info = infos.filter(function (p) { return p.id === id; })[0];
        const note = startGuard.offNote(id);
        // Off already: turning it on is the user trying again, not the start to skip.
        if (info && !info.enabled && !info.running) startGuard.blamed(id);
        if (info && !info.enabled && !info.running && !info.error && note && deps.setPluginError) deps.setPluginError(id, note);
      });
    });
  }

  function define(rawMeta: unknown, factory: unknown): boolean {
    const meta = checkMeta(rawMeta);
    if (!meta) {
      log.error("vendetta: a plugin file passed bad metadata to define(); reinstall it");
      return false;
    }
    if (typeof factory !== "function") {
      log.error("vendetta: plugin " + meta.id + " has no code");
      return false;
    }
    if (defs.has(meta.id)) {
      log.warn("vendetta: plugin " + meta.id + " is defined twice; keeping the first");
      return false;
    }
    const d: Defined = { meta: meta, factory: factory as any, instance: null, storage: null, removed: false, run: null };
    defs.set(meta.id, d);
    // Once Discord is ready (a timer set now waits for it).
    if (!notesShown) later(showCrashNotes, 0);
    try {
      return deps.plugins.register({
        id: meta.id,
        name: meta.manifest.name,
        description: meta.manifest.description,
        version: versionOf(meta.manifest, meta.hash),
        authors: meta.manifest.authors.map(function (a) { return a.name; }),
        kind: "vendetta",
        start: function (api: any) { return startPlugin(d, api); },
        stop: function () {
          callUnload(d, true);
          const s = d.storage;
          if (s) s.flush();
        },
      });
    } catch (e) {
      defs.delete(meta.id);
      log.error("vendetta: registering " + meta.id + " failed:", e);
      return false;
    }
  }

  /** Each Vendetta plugin's health: the plugin page and the report. */
  function health(id: string): RunHealth | null {
    const d = defs.get(id);
    return d && d.run ? d.run.health() : null;
  }

  /** One line per Vendetta plugin, for loader.log (index.ts logs it when boot.ok is sent). */
  function report(): void {
    if (!defs.size) return;
    const infos = deps.plugins.list();
    const parts: string[] = [];
    defs.forEach(function (d, id) {
      const info = infos.filter(function (p) { return p.id === id; })[0];
      const h = d.run ? d.run.health() : null;
      let line = d.meta.manifest.name + ": ";
      if (info && info.error) line += "failed (" + info.error + ")";
      else if (info && info.running && h) {
        line += h.startMs === null ? "still starting" : "running, started in " + h.startMs + " ms";
        line += ", " + plural(h.patches, "patch") + ", " + plural(h.errors, "error");
        if (h.undone.length) line += ", " + plural(h.undone.length, "failing patch") + " undone";
      } else if (info && !info.enabled) line += "off";
      else line += "not running";
      parts.push(line);
    });
    log.info("vendetta plugins: " + parts.join("; "));
  }

  // ------------------------------------------------------------ install / update / uninstall
  function summaryOf(meta: VdMeta, loaded: boolean): VdPluginSummary {
    const pending = pendingUpdates.get(meta.id);
    return {
      id: meta.id,
      name: meta.manifest.name,
      source: meta.source,
      version: versionOf(meta.manifest, meta.hash),
      hash: meta.hash,
      size: meta.size,
      authors: meta.manifest.authors.map(function (a) { return a.name; }),
      description: meta.manifest.description,
      loaded: loaded,
      restartNeeded: sessionInstalls.has(meta.id) || removedIds.has(meta.id),
      removed: removedIds.has(meta.id),
      update: pending ? updateOf(meta, pending) : null,
    };
  }

  function updateOf(meta: VdMeta, c: Candidate): VdUpdate {
    return {
      id: meta.id, name: c.manifest.name, source: meta.source,
      oldVersion: versionOf(meta.manifest, meta.hash), newVersion: c.version,
      oldHash: meta.hash, newHash: c.hash, oldSize: meta.size, newSize: c.size, uses: c.uses,
    };
  }

  /** The newest known metadata: a file written this session wins over the one that ran. */
  function currentMeta(id: string): VdMeta | null {
    const s = sessionInstalls.get(id);
    if (s) return s;
    const d = defs.get(id);
    return d ? d.meta : null;
  }

  function list(): VdPluginSummary[] {
    const out: VdPluginSummary[] = [];
    const seen: Record<string, true> = {};
    defs.forEach(function (d, id) {
      seen[id] = true;
      out.push(summaryOf(currentMeta(id) || d.meta, true));
    });
    sessionInstalls.forEach(function (c, id) {
      if (!seen[id] && !removedIds.has(id)) out.push(summaryOf(c, false));
    });
    return out;
  }

  function check(url: unknown): Promise<Candidate & { installed: boolean }> {
    return fetchCandidate(url, fetchText).then(function (c) {
      const installed = !removedIds.has(c.id) && (defs.has(c.id) || sessionInstalls.has(c.id));
      const out: any = {};
      Object.keys(c).forEach(function (k) { out[k] = (c as any)[k]; });
      out.installed = installed;
      return out;
    });
  }

  function writeFile(path: string, text: string): Promise<void> {
    if (!bridge.available) return Promise.reject(new Error("Fushicho can't write files: " + (errorMessage("the loader's bridge isn't available"))));
    return bridge.call("fs.write", path, text).then(function (ok: unknown) {
      if (ok !== true) throw new Error("writing " + path + " failed");
    });
  }

  /**
   * Installs from a URL, or from a checked candidate (the confirmation
   * screen). The plugin is downloaded again; for a candidate, the code must
   * still be exactly what the user was shown (same SHA-256), or nothing is
   * written.
   */
  function install(urlOrCandidate: unknown): Promise<VdPluginSummary> {
    return installAs(urlOrCandidate, true);
  }

  /** `on`: whether it starts at the next reload. */
  function installAs(urlOrCandidate: unknown, on: boolean): Promise<VdPluginSummary> {
    const shown = urlOrCandidate !== null && typeof urlOrCandidate === "object" && typeof (urlOrCandidate as any).source === "string"
      ? urlOrCandidate as { source: string; hash?: unknown }
      : null;
    const get = shown ? check(shown.source) : check(urlOrCandidate);
    return get.then(function (c) {
      if (shown && shown.hash !== c.hash) {
        throw new Error("The plugin's code changed since you checked it. Check it again to see the new code before installing.");
      }
      if (c.installed) throw new Error(c.manifest.name + " is already installed. Use Check for update on its page.");
      return writeFile(c.file, c.wrapper).then(function () {
        sessionInstalls.set(c.id, c);
        removedIds.delete(c.id);
        switchNew(c, on); // also clears an old "off" switch
        log.info("vendetta: installed " + c.manifest.name + " from " + c.source + " (" + c.size + " bytes, sha256 " + c.hash.slice(0, 12) + "…) as " + c.file + (on ? "; it starts after a reload" : "; it is off"));
        return summaryOf(c, defs.has(c.id));
      });
    });
  }

  function checkUpdate(id: string): Promise<VdUpdate | null> {
    const meta = currentMeta(id);
    if (!meta || removedIds.has(id)) return Promise.reject(new Error("No installed Vendetta plugin " + String(id)));
    return fetchCandidate(meta.source, fetchText).then(function (c) {
      // Compared with what is installed now: it may have been updated or removed during the download.
      const meta = currentMeta(id);
      if (!meta || removedIds.has(id)) throw new Error("This plugin was uninstalled.");
      if (c.hash === meta.hash) {
        pendingUpdates.delete(id);
        return null;
      }
      pendingUpdates.set(id, c);
      log.info("vendetta: update found for " + meta.manifest.name + ": " + versionOf(meta.manifest, meta.hash) + " -> " + c.version + " (" + c.size + " bytes)");
      return updateOf(meta, c);
    });
  }

  /** Writes the update found by the last check; with expectedHash, only if that is still the update found. */
  function update(id: string, expectedHash?: string): Promise<VdPluginSummary> {
    const c = pendingUpdates.get(id);
    if (!c) return Promise.reject(new Error("Check for an update first: only an update you have seen is installed."));
    if (expectedHash !== undefined && expectedHash !== c.hash) {
      return Promise.reject(new Error("A newer check found different code. Look at the update again before installing it."));
    }
    if (removedIds.has(id) || removing.has(id)) return Promise.reject(new Error("This plugin was uninstalled."));
    return writeFile(c.file, c.wrapper).then(function () {
      // A check that ended during the write may have found a newer one.
      if (pendingUpdates.get(id) === c) pendingUpdates.delete(id);
      sessionInstalls.set(id, c);
      log.info("vendetta: updated " + c.manifest.name + " to " + c.version + " (sha256 " + c.hash.slice(0, 12) + "…); it applies after a reload");
      return summaryOf(c, defs.has(id));
    });
  }

  function uninstall(id: string): Promise<boolean> {
    const meta = currentMeta(id);
    if (typeof id !== "string" || id.indexOf(PLUGIN_ID_PREFIX) !== 0 || !meta) return Promise.reject(new Error("No installed Vendetta plugin " + String(id)));
    if (!bridge.available) return Promise.reject(new Error("Fushicho can't delete files: the loader's bridge isn't available"));
    if (removing.has(id)) return Promise.reject(new Error(meta.manifest.name + " is being uninstalled already."));
    removing.add(id);
    const d = defs.get(id);
    const wasRemoved = !!d && d.removed;
    if (d) {
      d.removed = true;
      // Nothing may write its storage file again (also not stop()'s last save): it is deleted next.
      if (d.storage) d.storage.close();
      try {
        deps.plugins.stop(id);
      } catch (e) {
        log.warn("vendetta: stopping " + id + " failed:", e);
      }
    }
    // Exactly the plugin's file and its storage file (and the copy kept when that file was damaged).
    const storageFile = STORAGE_DIR + meta.slug + ".json";
    return deleteFile(FILE_PREFIX + meta.slug + ".js").then(undefined, function (e: unknown) {
      // Its file is still there: it stays installed, and can be started again.
      if (d) d.removed = wasRemoved;
      throw e;
    }).then(function () {
      return deleteFile(storageFile).then(function () { return deleteFile(storageFile + ".corrupt"); }).then(undefined, function (e: unknown) {
        log.warn("vendetta: " + meta.manifest.name + " is uninstalled, but its saved settings (" + storageFile + ") couldn't be deleted:", errorMessage(e));
      });
    }).then(function () {
      removedIds.add(id);
      pendingUpdates.delete(id);
      sessionInstalls.delete(id);
      newOff.delete(id);
      startGuard.forget(id);
      sourceChanged(meta.source);
      log.info("vendetta: uninstalled " + meta.manifest.name + " (" + id + ")");
      removing.delete(id);
      return true;
    }, function (e: unknown) {
      removing.delete(id);
      throw e;
    });
  }

  const api = Object.freeze({
    define: define,
    check: check,
    install: install,
    list: list,
    checkUpdate: checkUpdate,
    update: update,
    uninstall: uninstall,
    /** The `vendetta` object without a plugin (for the console; patches made through it are never undone). */
    get shared() { return sharedObject(); },
    /** How the finders did this session. */
    stats: function () { return eager.stats(); },
    /** The "Load modules for Vendetta plugins" switch (default on). */
    get forceLoading() { return forceLoadingOn(); },
    setForceLoading: setForceLoading,
    /** A Vendetta plugin's health this run (start time, patches, errors, what was cleaned up), or null. */
    health: health,
  });

  // Fushicho's own patcher for the shared object (owner "vendetta"): set by index.ts.
  function setSharedPatcher(p: any): void {
    sharedPatcher = Object.freeze(createVdPatcher(p, sharedGuard(log)));
  }

  const screens = createVdScreens({
    api: {
      check: check, install: install, list: list, checkUpdate: checkUpdate, update: update, uninstall: uninstall,
      isVendetta: function (id: string) { return defs.has(id) || sessionInstalls.has(id); },
      forceLoading: forceLoadingOn,
      setForceLoading: setForceLoading,
      health: health,
    },
    fetchText: fetchText,
    reload: function () {
      flushAll(); // the bridge does these writes before anything the reload asks of it
      deps.reload();
    },
    toast: function (t: string) { deps.toast(t); },
    log: log,
  });

  return {
    api: api,
    /** Added to fushicho.plugins. */
    pluginApi: {
      installVendetta: install,
      checkVendetta: check,
      listVendetta: list,
      checkVendettaUpdate: checkUpdate,
      updateVendetta: update,
      uninstallVendetta: uninstall,
    },
    screens: screens,
    /** Hidden settings routes the compat layer needs (ui/settings.ts registers them). */
    routes: [{ route: CUSTOM_PAGE_ROUTE, title: "Vendetta plugin page", getComponent: pages.screen }],
    setSharedPatcher: setSharedPatcher,
    /** Calls fn once no Vendetta plugin is starting, or after maxMs (index.ts: boot.ok). */
    afterStarts: afterStarts,
    flushCache: eager.flushCache,
    /** Writes what plugins' storages still have waiting; for anything about to end this JavaScript run. */
    flushStorage: flushAll,
    /** Logs one health line per Vendetta plugin (index.ts: when boot.ok is sent). */
    report: report,
  };
}
