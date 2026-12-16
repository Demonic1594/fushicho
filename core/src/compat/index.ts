import type { Bridge } from "../bridge";
import { G } from "../env";
import type { Logger } from "../logger";
import type { Metro, MetroDefined } from "../metro";
import type { PluginsApi } from "../plugins";
import type { Kit } from "../ui/kit";
import { errorMessage, later } from "../util";
import { createCommands } from "./commands";
import { createCommon } from "./common";
import { createEager, vdFilters, type CacheData } from "./eager";
import {
  checkMeta, FILE_PREFIX, fetchCandidate, makeFetchText, PLUGIN_ID_PREFIX, STORAGE_DIR, versionOf,
  type Candidate, type FetchText, type VdMeta,
} from "./install";
import { createVdPatcher } from "./patcher";
import { createVdScreens } from "./screens";
import {
  awaitSyncWrapper, createProxy, fileBackend, loadStorage, makeUseProxy, safeName, wrapSync,
  type Backend, type FileIo, type StoredProxy,
} from "./storage";
import { getDebugInfo, installLoaderGlobals, makeIdentity, makeLoaderConfig, makeReadOnlyMap, makeSettings, readSysColors } from "./shared";
import { createFallbacks } from "./fallbacks";
import { createTypographyGuard } from "./typography";
import { createUi } from "./ui";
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
}

interface Defined {
  meta: VdMeta;
  factory: (vendetta: any) => any;
  instance: any;
  storage: StoredProxy | null;
  removed: boolean;
}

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
}

export function createCompat(deps: CompatDeps) {
  const log = deps.log;
  const bridge = deps.bridge;
  const fetchText = deps.fetchText || makeFetchText();
  let bridgeWarned = false;

  const io: FileIo = {
    read: function (path) {
      if (!bridge.available) {
        if (!bridgeWarned) log.warn("vendetta: the loader's bridge isn't available; storage is kept in memory only");
        bridgeWarned = true;
        return Promise.resolve(null);
      }
      return bridge.call("fs.read", path);
    },
    write: function (path, text) {
      if (!bridge.available) return Promise.resolve(false);
      return bridge.call("fs.write", path, text);
    },
  };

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
    load: function () { return io.read(METRO_CACHE_FILE).then(function (t) { return t ? JSON.parse(t) : null; }); },
    save: function (data: CacheData) {
      io.write(METRO_CACHE_FILE, JSON.stringify(data)).then(undefined, function (e) { log.warn("vendetta: writing the module cache failed:", errorMessage(e)); });
    },
  }, canForce);
  const typo = createTypographyGuard(log);
  const commonParts = createCommon({ eager: eager, metro: deps.metro, log: log, guard: typo.guard });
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
    findByName: function (name: string, defaultExp?: boolean) { return one(f.byName(name, defaultExp)); },
    findByNameAll: function (name: string, defaultExp?: boolean) { return all(f.byName(name, defaultExp)); },
    findByDisplayName: function (name: string, defaultExp?: boolean) { return one(f.byDisplayName(name, defaultExp)); },
    findByDisplayNameAll: function (name: string, defaultExp?: boolean) { return all(f.byDisplayName(name, defaultExp)); },
    findByTypeName: function (name: string, defaultExp?: boolean) { return one(f.byTypeName(name, defaultExp)); },
    findByTypeNameAll: function (name: string, defaultExp?: boolean) { return all(f.byTypeName(name, defaultExp)); },
    findByStoreName: function (name: string) { return one(f.byStoreName(name)); },
    findLazy: function (filter: any) { return lazyOf(filter, "A module"); },
    findByPropsLazy: function (...props: any[]) { return lazyOf(f.byProps.apply(null, props), "A module with " + props.join(", ")); },
    findByNameLazy: function (name: string, defaultExp?: boolean) { return lazyOf(f.byName(name, defaultExp), "A module named " + name); },
    findByDisplayNameLazy: function (name: string, defaultExp?: boolean) { return lazyOf(f.byDisplayName(name, defaultExp), "A module named " + name); },
    findByTypeNameLazy: function (name: string, defaultExp?: boolean) { return lazyOf(f.byTypeName(name, defaultExp), "A module named " + name); },
    findByStoreNameLazy: function (name: string) { return lazyOf(f.byStoreName(name), "The store " + name); },
    filters: vdFilters,
    modules: eager.modules,
    common: commonParts.common,
  });

  const useProxy = makeUseProxy(commonParts.React);
  const storageApi = Object.freeze({
    createProxy: function (target?: any) { return createProxy(target, log); },
    useProxy: useProxy,
    createStorage: function (backend: Backend) {
      if (!backend || typeof backend.get !== "function" || typeof backend.set !== "function") return Promise.reject(new TypeError("createStorage needs a backend with get() and set()"));
      return loadStorage(backend, log).then(function (s) { return s.proxy; });
    },
    wrapSync: wrapSync,
    awaitSyncWrapper: awaitSyncWrapper,
    createMMKVBackend: function (name: string) { return fileBackend(io, "vendetta/mmkv/" + safeName(name) + ".json", log); },
    purgeStorage: function (name: string) {
      if (!bridge.available) return Promise.resolve();
      return bridge.call("fs.delete", "vendetta/mmkv/" + safeName(name) + ".json").then(function () {});
    },
    createFileBackend: function (path: string) { return fileBackend(io, "vendetta/files/" + safeName(path), log); },
  });

  function bySource(source: unknown): Defined | undefined {
    let hit: Defined | undefined;
    defs.forEach(function (d) { if (d.meta.source === source || d.meta.id === source) hit = d; });
    return hit;
  }

  function notHere(what: string) {
    return function () { return Promise.reject(new Error(what + " isn't supported by Fushicho: install and remove Vendetta plugins in Settings > Fushicho > Plugins.")); };
  }

  const pluginsApi: any = {
    fetchPlugin: notHere("vendetta.plugins.fetchPlugin"),
    installPlugin: notHere("vendetta.plugins.installPlugin"),
    removePlugin: notHere("vendetta.plugins.removePlugin"),
    startPlugin: function (id: string) {
      const d = bySource(id);
      if (!d) return Promise.reject(new Error("No Vendetta plugin " + String(id)));
      later(function () { deps.plugins.setEnabled(d.meta.id, true); }, 0);
      pluginChanged(d);
      return Promise.resolve();
    },
    stopPlugin: function (id: string, disable?: boolean) {
      const d = bySource(id);
      if (!d) return;
      // Later, so a plugin stopping itself from onLoad isn't stopped half way through starting.
      later(function () {
        if (disable === false) deps.plugins.stop(d.meta.id);
        else deps.plugins.setEnabled(d.meta.id, false);
      }, 0);
      pluginChanged(d);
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
      out[d.meta.source] = { id: d.meta.source, manifest: d.meta.manifest, enabled: !!(info && info.enabled), update: false, js: "" };
    });
    return out;
  }
  const pluginsMap = makeReadOnlyMap(pluginEntries, "vendetta.plugins.plugins", log);
  function pluginChanged(d: Defined | undefined): void {
    if (!d) return;
    later(function () {
      const e = pluginEntries()[d.meta.source];
      if (e) pluginsMap.changed(d.meta.source, e);
      else pluginsMap.removed(d.meta.source);
    }, 0);
  }
  pluginsApi.plugins = pluginsMap.proxy;
  Object.freeze(pluginsApi);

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
    plugins: pluginsApi,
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
    installLoaderGlobals(identity, sysColors, log);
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

  function vendettaFor(api: any, d: Defined, storage: any): any {
    const plog: Logger = api.log;
    const o: any = {};
    Object.keys(shared).forEach(function (k) { o[k] = shared[k]; });
    o.patcher = Object.freeze(createVdPatcher(api.patcher));
    o.commands = Object.freeze(createCommands(eager, api.patcher, plog));
    o.plugin = Object.freeze({ id: d.meta.source, manifest: d.meta.manifest, storage: storage });
    o.logger = Object.freeze({
      log: plog.info, info: plog.info, warn: plog.warn, error: plog.error,
      verbose: plog.debug, trace: plog.debug, time: plog.debug,
    });
    return Object.freeze(o);
  }

  function callUnload(d: Defined): void {
    const inst = d.instance;
    d.instance = null;
    if (!inst || typeof inst.onUnload !== "function") return;
    try {
      const r = inst.onUnload();
      if (r && typeof r.then === "function") r.then(undefined, function (e: unknown) { log.error("vendetta plugin " + d.meta.manifest.name + ": onUnload failed:", e); });
    } catch (e) {
      log.error("vendetta plugin " + d.meta.manifest.name + ": onUnload failed:", e);
    }
  }

  function startPlugin(d: Defined, api: any): Promise<void> {
    if (d.removed) return Promise.reject(new Error("uninstalled; reload Discord to remove it from the list"));
    let stopped = false;
    const id = d.meta.id;
    active.add(id);
    api.onStop(function () {
      stopped = true;
      active.delete(id);
    });
    const run = runPlugin(d, api, function () { return stopped; }).then(undefined, function (e: unknown) {
      active.delete(id);
      throw e;
    });
    starting.add(run);
    const settle = function () { starting.delete(run); };
    run.then(settle, settle);
    return run;
  }

  function runPlugin(d: Defined, api: any, isStopped: () => boolean): Promise<void> {
    const before = eager.stats();
    const name = d.meta.manifest.name;
    return Promise.all([
      eager.ready(),
      loadStorage(fileBackend(io, STORAGE_DIR + d.meta.slug + ".json", log), log),
    ]).then(function (results) {
      const stored = results[1];
      d.storage = stored;
      if (isStopped()) return undefined;
      ensureGlobals();
      const vendetta = vendettaFor(api, d, stored.proxy);
      let instance: any;
      try {
        const raw = d.factory.call(undefined, vendetta);
        const ret = typeof raw === "function" ? raw() : raw;
        instance = ret != null && ret.default != null ? ret.default : ret != null ? ret : {};
      } catch (e) {
        throw new Error("the plugin's code failed to run: " + errorMessage(e));
      }
      d.instance = instance;
      if (typeof instance.onLoad !== "function" && typeof instance.settings !== "function") {
        log.warn("vendetta plugin " + name + ": its code returned no onLoad and no settings, so it may do nothing");
      }
      if (isStopped()) {
        callUnload(d);
        return undefined;
      }
      const loaded = typeof instance.onLoad === "function" ? instance.onLoad() : undefined;
      return Promise.resolve(loaded).then(function () {
        if (isStopped()) return;
        const Settings = instance.settings;
        if (typeof Settings === "function") {
          api.settings.define({
            title: name,
            items: [{
              type: "custom",
              render: function (React: any) {
                const comps = uiParts.components();
                const Boundary = comps ? comps.ErrorBoundary : null;
                const inner = React.createElement(Settings, {});
                return Boundary ? React.createElement(Boundary, null, inner) : inner;
              },
            }],
          });
        }
        const after = eager.stats();
        log.info("vendetta plugin " + name + " started (" + (after.finds - before.finds) + " finds, " + (after.cacheHits - before.cacheHits) +
          " from the cache, " + (after.initialised - before.initialised) + " modules initialised by finders)");
      });
    }).then(undefined, function (e: unknown) {
      callUnload(d);
      throw e;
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
    const d: Defined = { meta: meta, factory: factory as any, instance: null, storage: null, removed: false };
    defs.set(meta.id, d);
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
          callUnload(d);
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
      oldHash: meta.hash, newHash: c.hash, oldSize: meta.size, newSize: c.size,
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
        try {
          deps.plugins.setEnabled(c.id, true);
        } catch (_) {
          /* only clears an old "off" switch */
        }
        log.info("vendetta: installed " + c.manifest.name + " from " + c.source + " (" + c.size + " bytes, sha256 " + c.hash.slice(0, 12) + "…) as " + c.file + "; it starts after a reload");
        return summaryOf(c, defs.has(c.id));
      });
    });
  }

  function checkUpdate(id: string): Promise<VdUpdate | null> {
    const meta = currentMeta(id);
    if (!meta || removedIds.has(id)) return Promise.reject(new Error("No installed Vendetta plugin " + String(id)));
    return fetchCandidate(meta.source, fetchText).then(function (c) {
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
    if (removedIds.has(id)) return Promise.reject(new Error("This plugin was uninstalled."));
    return writeFile(c.file, c.wrapper).then(function () {
      pendingUpdates.delete(id);
      sessionInstalls.set(id, c);
      log.info("vendetta: updated " + c.manifest.name + " to " + c.version + " (sha256 " + c.hash.slice(0, 12) + "…); it applies after a reload");
      return summaryOf(c, defs.has(id));
    });
  }

  function uninstall(id: string): Promise<boolean> {
    const meta = currentMeta(id);
    if (typeof id !== "string" || id.indexOf(PLUGIN_ID_PREFIX) !== 0 || !meta) return Promise.reject(new Error("No installed Vendetta plugin " + String(id)));
    if (!bridge.available) return Promise.reject(new Error("Fushicho can't delete files: the loader's bridge isn't available"));
    const d = defs.get(id);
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
    return bridge.call("fs.delete", FILE_PREFIX + meta.slug + ".js").then(function () {
      return bridge.call("fs.delete", storageFile);
    }).then(function () {
      return bridge.call("fs.delete", storageFile + ".corrupt");
    }).then(function () {
      removedIds.add(id);
      pendingUpdates.delete(id);
      sessionInstalls.delete(id);
      pluginChanged(d);
      log.info("vendetta: uninstalled " + meta.manifest.name + " (" + id + ")");
      return true;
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
  });

  // Fushicho's own patcher for the shared object (owner "vendetta"): set by index.ts.
  function setSharedPatcher(p: any): void {
    sharedPatcher = Object.freeze(createVdPatcher(p));
  }

  const screens = createVdScreens({
    api: {
      check: check, install: install, list: list, checkUpdate: checkUpdate, update: update, uninstall: uninstall,
      isVendetta: function (id: string) { return defs.has(id) || sessionInstalls.has(id); },
      forceLoading: forceLoadingOn,
      setForceLoading: setForceLoading,
    },
    reload: deps.reload,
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
    setSharedPatcher: setSharedPatcher,
    /** Calls fn once no Vendetta plugin is starting, or after maxMs (index.ts: boot.ok). */
    afterStarts: afterStarts,
    flushCache: eager.flushCache,
  };
}
