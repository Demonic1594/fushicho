import type { ConfigStore } from "./config";
import type { Logger } from "./logger";
import type { Scope } from "./scope";
import { errorMessage } from "./util";

/**
 * Plugin registry (contract section 6).
 *
 * Plugins register when their file runs (before Discord's bundle). They start
 * once Discord finished booting, unless disabled in config or in safe mode.
 * Everything a plugin sets up through its scoped `api` is undone when it
 * stops, also when `start` throws half way.
 */

export interface PluginDef {
  id: string;
  name?: string;
  description?: string;
  version?: string;
  authors?: string[];
  /** Where it came from when not an ordinary Fushicho plugin, e.g. "vendetta" (compat/). */
  kind?: string;
  /** Settings page shown in Settings > Fushicho > Plugins (see ui/pages.ts). */
  settings?: unknown;
  start(api: any): unknown;
  stop?(): unknown;
}

export interface PluginInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  authors: string[];
  /** "vendetta" for a Vendetta-format plugin, else undefined. */
  kind?: string;
  enabled: boolean;
  running: boolean;
  error: string | null;
  /** True when the plugin has a settings page (static or defined at run time). */
  hasSettings: boolean;
  /** How many times its patch hooks threw this session (they were skipped; it keeps running). */
  hookErrors: number;
}

interface Entry {
  def: PluginDef;
  running: boolean;
  error: string | null;
  scope: Scope | null;
  generation: number;
  /** Page set with api.settings.define(); wins over def.settings while set. */
  runtimeSettings: unknown;
  hookErrors: number;
}

export interface PluginsApi {
  register(def: PluginDef): boolean;
  start(id: string): boolean;
  stop(id: string): boolean;
  setEnabled(id: string, enabled: boolean): boolean;
  list(): PluginInfo[];
  readonly count: number;
}

export interface PluginsInternals {
  api: PluginsApi;
  startAll(): void;
  stopAll(): void;
  /** The plugin's settings page definition (unchecked), or undefined. */
  settingsOf(id: string): unknown;
  /** Sets (or with undefined clears) the page defined at run time. */
  setRuntimeSettings(id: string, page: unknown): void;
  /** Stops and starts a running plugin again. */
  restart(id: string): boolean;
  /** One of the plugin's hooks threw (logged and skipped already): counted for its row. */
  noteHookError(id: string, error: unknown): void;
  /** Shows `message` as the plugin's error (null clears it); the next start clears it too. */
  setError(id: string, message: string | null): void;
  /** True while at least one plugin runs. */
  anyRunning(): boolean;
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface PluginHost {
  config: ConfigStore;
  log: Logger;
  isReady(): boolean;
  isSafeMode(): boolean;
  /** Builds the scoped API for one plugin; its scope is disposed on stop. */
  makeApi(id: string): { api: any; scope: Scope };
}

function text(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

export function createPlugins(host: PluginHost): PluginsInternals {
  const log = host.log;
  const entries = new Map<string, Entry>();
  // "Turn off all plugins" in the loader's native recovery dialog (Recovery.kt) sets
  // config.plugins.turnOffAll. Every plugin seen in this session is then turned off, also
  // ones that register late, and the flag is removed once a start that loaded plugins
  // (not safe mode) gets to starting them.
  const turnOffAll = host.config.data.plugins.turnOffAll === true;
  const loadedPlugins = !host.isSafeMode();
  let turnedOff = 0;
  let turnOffDone = false;
  if (turnOffAll) log.warn("recovery: all plugins are being turned off, as asked from the recovery dialog");

  function applyTurnOffAll(id: string): void {
    if (!turnOffAll || host.config.pluginDisabled(id)) return;
    host.config.setPluginDisabled(id, true);
    turnedOff++;
  }

  function finishTurnOffAll(): void {
    if (!turnOffAll || turnOffDone || !loadedPlugins) return;
    turnOffDone = true;
    delete host.config.data.plugins.turnOffAll;
    host.config.save();
    log.info("recovery: turned off " + turnedOff + " plugin(s); turn them back on one by one in Settings > Fushicho > Plugins");
  }

  function fail(entry: Entry, e: unknown, during: string) {
    entry.error = errorMessage(e);
    log.error("plugin " + entry.def.id + " failed to " + during + ":", e);
  }

  function cleanup(entry: Entry) {
    const scope = entry.scope;
    entry.scope = null;
    if (scope) scope.dispose();
  }

  function start(id: string): boolean {
    const entry = entries.get(id);
    if (!entry) return false;
    if (entry.running) return true;
    if (host.isSafeMode()) {
      log.warn("safe mode is on; not starting plugin " + id);
      return false;
    }
    entry.error = null;
    entry.generation++;
    const generation = entry.generation;
    let made: { api: any; scope: Scope };
    try {
      made = host.makeApi(id);
    } catch (e) {
      fail(entry, e, "start");
      return false;
    }
    entry.scope = made.scope;
    entry.running = true;
    let result: unknown;
    try {
      result = entry.def.start(made.api);
    } catch (e) {
      entry.running = false;
      fail(entry, e, "start");
      cleanup(entry);
      return false;
    }
    if (result && typeof (result as any).then === "function") {
      // async start(): a later rejection stops the plugin and undoes its work.
      (result as Promise<unknown>).then(undefined, function (e) {
        if (entry.generation !== generation || !entry.running) return;
        entry.running = false;
        fail(entry, e, "start");
        cleanup(entry);
      });
    }
    log.info("started plugin " + id);
    return true;
  }

  function stop(id: string): boolean {
    const entry = entries.get(id);
    if (!entry || !entry.running) return false;
    entry.running = false;
    entry.generation++;
    try {
      if (typeof entry.def.stop === "function") {
        const r = entry.def.stop();
        if (r && typeof (r as any).then === "function") {
          (r as Promise<unknown>).then(undefined, function (e) { log.error("plugin " + id + " failed to stop cleanly:", e); });
        }
      }
    } catch (e) {
      log.error("plugin " + id + " failed to stop cleanly:", e);
    }
    cleanup(entry);
    log.info("stopped plugin " + id);
    return true;
  }

  function register(def: PluginDef): boolean {
    if (def == null || typeof def !== "object") throw new TypeError("plugins.register needs a plugin object");
    if (typeof def.id !== "string" || !ID_PATTERN.test(def.id)) {
      throw new TypeError("plugin id must be 1-64 letters, digits, '.', '_' or '-', starting with a letter or digit (got " + String(def.id) + ")");
    }
    if (typeof def.start !== "function") throw new TypeError("plugin " + def.id + " needs a start(api) function");
    if (def.stop !== undefined && typeof def.stop !== "function") throw new TypeError("plugin " + def.id + ": stop must be a function");
    if (entries.has(def.id)) {
      log.warn("plugin " + def.id + " is already registered; ignoring the second copy");
      return false;
    }
    entries.set(def.id, { def: def, running: false, error: null, scope: null, generation: 0, runtimeSettings: undefined, hookErrors: 0 });
    log.debug("registered plugin " + def.id);
    applyTurnOffAll(def.id);
    if (host.isReady() && !host.isSafeMode() && !host.config.pluginDisabled(def.id)) start(def.id);
    return true;
  }

  function setEnabled(id: string, enabled: boolean): boolean {
    if (typeof id !== "string" || !id) throw new TypeError("plugins.setEnabled needs a plugin id");
    const on = !!enabled;
    host.config.setPluginDisabled(id, !on);
    if (on) {
      if (host.isReady() && !host.isSafeMode()) start(id);
    } else {
      stop(id);
    }
    return true;
  }

  function settingsOf(id: string): unknown {
    const entry = entries.get(id);
    if (!entry) return undefined;
    if (entry.runtimeSettings !== undefined) return entry.runtimeSettings;
    let s: unknown;
    try {
      s = entry.def.settings;
    } catch (_) {
      s = undefined;
    }
    return s;
  }

  function list(): PluginInfo[] {
    const out: PluginInfo[] = [];
    entries.forEach(function (entry, id) {
      const d = entry.def;
      out.push({
        id: id,
        name: text(d.name, id),
        description: text(d.description, ""),
        version: text(d.version, ""),
        authors: Array.isArray(d.authors) ? d.authors.filter(function (a) { return typeof a === "string"; }) : [],
        kind: typeof d.kind === "string" ? d.kind : undefined,
        enabled: !host.config.pluginDisabled(id),
        running: entry.running,
        error: entry.error,
        hasSettings: settingsOf(id) != null,
        hookErrors: entry.hookErrors,
      });
    });
    return out;
  }

  return {
    setError: function (id, message) {
      const entry = entries.get(id);
      if (entry) entry.error = message;
    },
    anyRunning: function () {
      let any = false;
      entries.forEach(function (entry) { if (entry.running) any = true; });
      return any;
    },
    noteHookError: function (id, error) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.hookErrors++;
      // A Vendetta plugin's own guard (compat/guard.ts) logs and may stop it.
      if (entry.hookErrors === 3 && entry.def.kind !== "vendetta") log.warn("plugin " + id + ": its hooks failed 3 times this session (last: " + errorMessage(error) + "); it keeps running");
    },
    api: {
      register: register,
      start: start,
      stop: stop,
      setEnabled: setEnabled,
      list: list,
      get count() { return entries.size; },
    },
    startAll: function () {
      finishTurnOffAll();
      entries.forEach(function (_e, id) {
        if (!host.config.pluginDisabled(id)) start(id);
      });
    },
    stopAll: function () {
      entries.forEach(function (_e, id) { stop(id); });
    },
    settingsOf: settingsOf,
    setRuntimeSettings: function (id, page) {
      const entry = entries.get(id);
      if (entry) entry.runtimeSettings = page;
    },
    restart: function (id) {
      const entry = entries.get(id);
      if (!entry || !entry.running) return false;
      stop(id);
      return start(id);
    },
  };
}
