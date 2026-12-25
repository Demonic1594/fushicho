import type { ConfigStore } from "./config";
import type { Logger } from "./logger";
import type { PluginParts } from "./parts";
import type { Scope } from "./scope";
import { describeSpeed, type HookTime } from "./speed";
import { errorMessage } from "./util";

/**
 * Plugin registry (contract section 6).
 *
 * Plugins register when their file runs (before Discord's bundle). They start
 * once Discord finished booting, unless disabled in config or in safe mode.
 * Everything a plugin sets up through its scoped `api` is undone when it
 * stops, also when `start` throws half way.
 */

export interface PluginOrigin {
  /** "vencord", "equicord", "aliucord", "bluecord" or "unbound". */
  client: string;
  plugin: string;
  /** Who made the original. */
  by: string[];
  /** What works differently here. */
  differs?: string;
}

export interface PluginDef {
  id: string;
  name?: string;
  description?: string;
  version?: string;
  authors?: string[];
  /** Where it came from when not an ordinary Fushicho plugin, e.g. "vendetta" (compat/). */
  kind?: string;
  /** The plugin of another client it was modelled on (the library's plugins). */
  origin?: PluginOrigin;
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
  origin?: PluginOrigin;
  /** Part of the core: off until the user turns it on, and it can't be removed. */
  builtIn: boolean;
  enabled: boolean;
  running: boolean;
  /** Kept from running for now by the search for a bad plugin (finder.ts), whatever `enabled` says. */
  held: boolean;
  error: string | null;
  /** True when the plugin has a settings page (static or defined at run time). */
  hasSettings: boolean;
  /** How many times its patch hooks threw this session (they were skipped; it keeps running). */
  hookErrors: number;
  /** The Discord parts it waited for in this run (scope.ts); empty while it isn't running. */
  parts: PluginParts;
  /** Whether its hooks slow Discord down, in words (speed.ts); null while it isn't running or none of them ran. */
  speed: { slow: boolean; text: string } | null;
}

interface Entry {
  def: PluginDef;
  builtIn: boolean;
  running: boolean;
  error: string | null;
  scope: Scope | null;
  generation: number;
  startedAt: number;
  /** Page set with api.settings.define(); wins over def.settings while set. */
  runtimeSettings: unknown;
  hookErrors: number;
}

export interface PluginsApi {
  register(def: PluginDef): boolean;
  start(id: string): boolean;
  stop(id: string): boolean;
  setEnabled(id: string, enabled: boolean): boolean;
  /** The installed ones, then the built-in ones. */
  list(): PluginInfo[];
  /** What the plugin's hooks took since it started, by patched function (a sample: speed.ts). */
  speed(id: string): HookTime[];
  /** How many are installed or, built in, turned on. */
  readonly count: number;
}

export interface PluginsInternals {
  api: PluginsApi;
  /** Registers a plugin that is part of the core. A plugin file with the same id is used instead of it. */
  registerBuiltIn(def: PluginDef): void;
  /** Stops a plugin and forgets it, with its saved settings. Its file is the caller's to delete. */
  remove(id: string): boolean;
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
  /** Whether the search for a bad plugin keeps it from running (finder.ts). */
  isHeld(id: string): boolean;
  /** What a plugin's patch hooks took (patcher.ts). */
  timings(id: string): HookTime[];
  /** Builds the scoped API for one plugin; its scope is disposed on stop. */
  makeApi(id: string): { api: any; scope: Scope };
}

function text(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter(function (a) { return typeof a === "string"; }) : [];
}

function originOf(o: any): PluginOrigin | undefined {
  if (o === null || typeof o !== "object" || typeof o.client !== "string" || typeof o.plugin !== "string") return undefined;
  return { client: o.client, plugin: o.plugin, by: strings(o.by), differs: text(o.differs, "") };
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

  function isOff(id: string): boolean {
    const entry = entries.get(id);
    return entry && entry.builtIn ? !host.config.builtInEnabled(id) : host.config.pluginDisabled(id);
  }
  function setOff(id: string, off: boolean): void {
    const entry = entries.get(id);
    if (entry && entry.builtIn) host.config.setBuiltInEnabled(id, !off);
    else host.config.setPluginDisabled(id, off);
  }

  function applyTurnOffAll(id: string): void {
    if (!turnOffAll || isOff(id)) return;
    setOff(id, true);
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
    if (host.isHeld(id)) {
      log.debug("plugin " + id + " doesn't run in this step of the search for a bad plugin");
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
    entry.startedAt = Date.now();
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

  function add(def: PluginDef, builtIn: boolean): void {
    entries.set(def.id, { def: def, builtIn: builtIn, running: false, error: null, scope: null, generation: 0, startedAt: 0, runtimeSettings: undefined, hookErrors: 0 });
    applyTurnOffAll(def.id);
  }

  function register(def: PluginDef): boolean {
    if (def == null || typeof def !== "object") throw new TypeError("plugins.register needs a plugin object");
    if (typeof def.id !== "string" || !ID_PATTERN.test(def.id)) {
      throw new TypeError("plugin id must be 1-64 letters, digits, '.', '_' or '-', starting with a letter or digit (got " + String(def.id) + ")");
    }
    if (typeof def.start !== "function") throw new TypeError("plugin " + def.id + " needs a start(api) function");
    if (def.stop !== undefined && typeof def.stop !== "function") throw new TypeError("plugin " + def.id + ": stop must be a function");
    const known = entries.get(def.id);
    if (known && known.builtIn && !known.running) {
      log.info("plugin " + def.id + ": its file is used instead of the built-in one");
      entries.delete(def.id);
    } else if (known) {
      log.warn("plugin " + def.id + " is already registered; ignoring the second copy");
      return false;
    }
    add(def, false);
    log.debug("registered plugin " + def.id);
    if (host.isReady() && !host.isSafeMode() && !isOff(def.id)) start(def.id);
    return true;
  }

  function setEnabled(id: string, enabled: boolean): boolean {
    if (typeof id !== "string" || !id) throw new TypeError("plugins.setEnabled needs a plugin id");
    const on = !!enabled;
    setOff(id, !on);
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
        authors: strings(d.authors),
        kind: typeof d.kind === "string" ? d.kind : undefined,
        origin: originOf(d.origin),
        builtIn: entry.builtIn,
        enabled: !isOff(id),
        running: entry.running,
        held: !entry.running && host.isHeld(id),
        error: entry.error,
        hasSettings: settingsOf(id) != null,
        hookErrors: entry.hookErrors,
        parts: entry.running && entry.scope ? entry.scope.parts() : { found: [], waiting: [], missing: [] },
        speed: entry.running ? describeSpeed(host.timings(id), Math.max(1, Date.now() - entry.startedAt)) : null,
      });
    });
    return out.filter(function (p) { return !p.builtIn; }).concat(out.filter(function (p) { return p.builtIn; }));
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
      speed: function (id) { return entries.has(id) ? host.timings(id) : []; },
      get count() {
        let n = 0;
        entries.forEach(function (e, id) { if (!e.builtIn || !isOff(id)) n++; });
        return n;
      },
    },
    startAll: function () {
      finishTurnOffAll();
      entries.forEach(function (_e, id) {
        if (!isOff(id)) start(id);
      });
    },
    registerBuiltIn: function (def) { if (!entries.has(def.id)) add(def, true); },
    remove: function (id) {
      stop(id);
      host.config.forgetPlugin(id);
      return entries.delete(id);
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
