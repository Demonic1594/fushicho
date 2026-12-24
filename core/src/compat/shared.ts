import { G } from "../env";
import type { Logger } from "../logger";
import { createEmitter, createProxy, EMITTER_KEY, type Emitter } from "./storage";

/**
 * The parts of the `vendetta` object that describe the mod rather than
 * Discord: `settings`, `loader`, `plugins.plugins`, `themes.themes`,
 * `debug.getDebugInfo()` and the `window.__vendetta_*` globals some plugins
 * read. Written for Fushicho from the shapes plugins read (docs/plugins.md
 * "Vendetta plugins"); every value here is Fushicho's own.
 *
 * Nothing a plugin writes here changes how Fushicho loads or what it runs:
 * `settings` and `loader.config` are in-memory objects with the defaults
 * plugins expect (a plugin that sets `loader.config.customLoadUrl` to load
 * another mod changes nothing), and `plugins.plugins` / `themes.themes` are
 * read-only views. Writes are logged once.
 */

/** The defaults the Vendetta family's settings store starts with, so reads like `settings.debuggerUrl.split(":")` work. */
export function makeSettings(log: Logger): any {
  return watchWrites(createProxy({
    debuggerUrl: "",
    developerSettings: false,
    enableDiscordDeveloperSettings: false,
    enableAutoDebugger: false,
    enableEvalCommand: false,
    safeMode: { enabled: false, currentThemeId: null },
  }, log), log, "vendetta.settings", "they last until Discord restarts and change nothing in Fushicho");
}

/** `vendetta.loader.config`: the loader's own settings in the Vendetta family. Fushicho's loader ignores them. */
export function makeLoaderConfig(log: Logger): any {
  return watchWrites(createProxy({
    customLoadUrl: { enabled: false, url: "" },
    loadReactDevTools: false,
  }, log), log, "vendetta.loader.config", "Fushicho's loader ignores them (it only loads Fushicho)");
}

function watchWrites(made: { proxy: any; emitter: Emitter }, log: Logger, what: string, why: string): any {
  let told = false;
  const tell = function (_e: string, d: { path: string[] }) {
    if (told) return;
    told = true;
    log.info("vendetta: a plugin changed " + what + "." + (d && d.path ? d.path.join(".") : "?") + "; " + why);
  };
  made.emitter.on("SET", tell);
  made.emitter.on("DEL", tell);
  return made.proxy;
}

// ------------------------------------------------------------------ Material You colours

const SYSCOLOR_KEYS = ["neutral1", "neutral2", "accent1", "accent2", "accent3"];
const HEX = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;

/**
 * Android's Material You palettes from the loader's payload
 * (`__fushicho_native.syscolors`: five lists of 13 hex colours, light to
 * dark), checked and frozen; null when the loader sent none or they are
 * malformed.
 */
export function readSysColors(raw?: unknown): any {
  let src: any = raw;
  if (arguments.length === 0) {
    try {
      const n = G.__fushicho_native;
      src = n && typeof n === "object" ? n.syscolors : undefined;
    } catch (_) {
      src = undefined;
    }
  }
  if (src == null || typeof src !== "object") return null;
  const out: any = {};
  for (let i = 0; i < SYSCOLOR_KEYS.length; i++) {
    const k = SYSCOLOR_KEYS[i];
    let list: any;
    try {
      list = src[k];
    } catch (_) {
      return null;
    }
    if (!Array.isArray(list) || list.length !== 13) return null;
    for (let j = 0; j < list.length; j++) if (typeof list[j] !== "string" || !HEX.test(list[j])) return null;
    out[k] = Object.freeze(list.slice());
  }
  return Object.freeze(out);
}

// ------------------------------------------------------------------ identity and globals

export const SYSCOLORS_PROP = "__vendetta_syscolors";

/** `window.__vendetta_loader` / `vendetta.loader.identity`: who loaded the plugins and what the loader can do. */
export function makeIdentity(version: string, sysColors: any): any {
  const features: any = {};
  if (sysColors) features.syscolors = Object.freeze({ prop: SYSCOLORS_PROP });
  return Object.freeze({
    name: "Fushicho",
    type: "fushicho",
    version: version,
    features: Object.freeze(features),
  });
}

/**
 * Sets the globals Vendetta-family loaders provide, each only when nothing
 * else set it: `__vendetta_loader`, `__vendetta_syscolors` (only with the
 * loader's colours) and `__vendetta_theme` (null: no theme of Vendetta's own).
 * Called when the first Vendetta plugin starts, never at boot.
 */
export function installLoaderGlobals(identity: any, sysColors: any, log: Logger): void {
  const set = function (name: string, value: any) {
    try {
      if (name in G) return;
      Object.defineProperty(G, name, { value: value, writable: true, configurable: true, enumerable: false });
    } catch (e) {
      log.warn("vendetta: setting " + name + " failed:", e);
    }
  };
  set("__vendetta_loader", identity);
  if (sysColors) set(SYSCOLORS_PROP, sysColors);
  set("__vendetta_theme", null);
}

// ------------------------------------------------------------------ read-only maps

export interface ReadOnlyMap {
  proxy: any;
  emitter: Emitter;
  /** Tells listeners (and useProxy) that an entry changed. */
  changed(key: string, value: any): void;
  removed(key: string): void;
}

/**
 * A view shaped like the Vendetta family's storage maps (`plugins.plugins`,
 * `themes.themes`): `Object.keys`, `in`, reads and the storage emitter
 * (`map[Symbol.for("vendetta.storage.emitter")]`, also used by useProxy)
 * work; writes and deletes are ignored, since installs happen in Fushicho's
 * own screens.
 */
export function makeReadOnlyMap(snapshot: () => Record<string, any>, what: string, log: Logger): ReadOnlyMap {
  const emitter = createEmitter(log);
  let told = false;
  function refuse(key: unknown): boolean {
    if (!told) {
      told = true;
      log.warn("vendetta: a plugin tried to change " + what + "." + String(key) + "; it is read-only in Fushicho (install and remove plugins in Settings > Fushicho > Plugins)");
    }
    return true; // no TypeError in strict-mode plugin code
  }
  function current(): Record<string, any> {
    try {
      return snapshot() || {};
    } catch (e) {
      log.warn("vendetta: reading " + what + " failed:", e);
      return {};
    }
  }
  const proxy = new Proxy({}, {
    get: function (_t, p) {
      if (p === EMITTER_KEY) return emitter;
      if (typeof p !== "string") return undefined;
      const all = current();
      return Object.prototype.hasOwnProperty.call(all, p) ? all[p] : undefined;
    },
    has: function (_t, p) {
      return typeof p === "string" && Object.prototype.hasOwnProperty.call(current(), p);
    },
    ownKeys: function () { return Object.keys(current()); },
    getOwnPropertyDescriptor: function (_t, p) {
      if (typeof p !== "string") return undefined;
      const all = current();
      if (!Object.prototype.hasOwnProperty.call(all, p)) return undefined;
      return { value: all[p], writable: false, enumerable: true, configurable: true };
    },
    set: function (_t, p) { return refuse(p); },
    defineProperty: function (_t, p) { return refuse(p); },
    deleteProperty: function (_t, p) { return refuse(p); },
  });
  return {
    proxy: proxy,
    emitter: emitter,
    changed: function (key, value) { emitter.emit("SET", { path: [key], value: value }); },
    removed: function (key) { emitter.emit("DEL", { path: [key], value: undefined }); },
  };
}

// ------------------------------------------------------------------ debug info

export interface DebugDeps {
  version: string;
  appInfo(): any;
  React(): any;
  ReactNative(): any;
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    const v = fn();
    return v === undefined || v === null ? fallback : v;
  } catch (_) {
    return fallback;
  }
}

/**
 * `vendetta.debug.getDebugInfo()`: the fields plugins read (bug reports,
 * "about" pages): vendetta/bunny, discord, react, hermes, os and device.
 * Every field is read defensively; a value this build doesn't expose is
 * undefined rather than an exception.
 */
export function getDebugInfo(deps: DebugDeps): any {
  const info = safe(function () { return deps.appInfo(); }, {} as any);
  const RN = safe(function () { return deps.ReactNative(); }, null as any);
  const React = safe(function () { return deps.React(); }, null as any);
  const platform = RN && RN.Platform ? RN.Platform : null;
  const pc: any = safe(function () { return platform.constants; }, {});
  const hermes: any = safe(function () {
    const h = G.HermesInternal;
    return h && typeof h.getRuntimeProperties === "function" ? h.getRuntimeProperties() : {};
  }, {});
  const hermesVersion = typeof hermes["OSS Release Version"] === "string" ? hermes["OSS Release Version"] : undefined;
  const rnv = pc.reactNativeVersion;
  const prefix = "for RN ";
  const nativeVersion = hermesVersion && hermesVersion.indexOf(prefix) === 0
    ? hermesVersion.slice(prefix.length)
    : rnv && typeof rnv === "object" ? [rnv.major, rnv.minor, rnv.patch].join(".") : undefined;
  const deviceModule: any = safe(function () {
    const nm = RN.NativeModules;
    return nm.NativeDeviceModule || nm.DCDDeviceManager || nm.DeviceManager || {};
  }, {});
  const loaderVersion = info.loaderVersion;
  const version = "fushicho-" + deps.version;
  return {
    vendetta: { version: version, loader: "Fushicho" },
    bunny: { version: version, loader: { name: "Fushicho", version: loaderVersion } },
    fushicho: { core: deps.version, loader: loaderVersion },
    discord: { version: info.discordVersionName, build: info.discordVersionCode },
    react: { version: React ? React.version : undefined, nativeVersion: nativeVersion },
    hermes: { version: hermesVersion, buildType: hermes.Build, bytecodeVersion: hermes["Bytecode Version"] },
    os: {
      name: platform && platform.OS === "ios" ? "iOS" : "Android",
      version: pc.Release !== undefined ? pc.Release : platform ? platform.Version : undefined,
      sdk: platform ? platform.Version : undefined,
    },
    device: {
      manufacturer: pc.Manufacturer,
      brand: pc.Brand,
      model: pc.Model,
      codename: deviceModule.device,
    },
  };
}
