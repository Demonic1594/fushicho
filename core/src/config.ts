import type { BridgeInternals } from "./bridge";
import type { Logger } from "./logger";
import { errorMessage, hasOwn, isPlainObject, later, setOwn, type Cancel } from "./util";

/**
 * In-memory copy of home/config.json (contract section 3).
 *
 * The loader passes the file's contents in the native payload. The core edits
 * this copy and writes the whole object back through the bridge
 * (`config.set`), debounced. Unknown keys are kept. Without a bridge every
 * change still works in memory for this session; writes are retried on the
 * next change and on `flush()`.
 *
 * With `persist` false (the loader could not read config.json and passed the
 * defaults, safe mode reason "config-unreadable") nothing is ever written:
 * writing would replace the user's real config with these defaults. Changes
 * then live in memory for this session only, and `flush()` resolves to false.
 */

export interface ConfigData {
  safeMode: boolean;
  devCore: boolean;
  tweaks: Record<string, boolean>;
  plugins: { disabled: string[]; settings: Record<string, Record<string, unknown>>; [k: string]: unknown };
  [k: string]: unknown;
}

const SAVE_DELAY_MS = 300;
const LARGE_CONFIG_BYTES = 512 * 1024;

export function normalizeConfig(raw: unknown, log: Logger): ConfigData {
  let base: Record<string, any> = {};
  if (isPlainObject(raw)) {
    try {
      base = JSON.parse(JSON.stringify(raw));
    } catch (e) {
      log.warn("config from the loader could not be copied; starting from defaults:", e);
      base = {};
    }
  } else if (raw !== undefined && raw !== null) {
    log.warn("config from the loader is not an object; starting from defaults");
  }
  if (typeof base.safeMode !== "boolean") base.safeMode = false;
  if (typeof base.devCore !== "boolean") base.devCore = false;
  if (!isPlainObject(base.tweaks)) base.tweaks = {};
  const tweaks = base.tweaks as Record<string, unknown>;
  Object.keys(tweaks).forEach(function (k) {
    if (typeof tweaks[k] !== "boolean") delete tweaks[k];
  });
  if (!isPlainObject(base.plugins)) base.plugins = {};
  const plugins = base.plugins as Record<string, any>;
  plugins.disabled = Array.isArray(plugins.disabled)
    ? plugins.disabled.filter(function (x: unknown, i: number, a: unknown[]) { return typeof x === "string" && a.indexOf(x) === i; })
    : [];
  if (!isPlainObject(plugins.settings)) plugins.settings = {};
  const settings = plugins.settings as Record<string, unknown>;
  Object.keys(settings).forEach(function (k) {
    if (!isPlainObject(settings[k])) setOwn(settings, k, {});
  });
  return base as ConfigData;
}

export interface ConfigStore {
  readonly data: ConfigData;
  tweakEnabled(id: string, fallback: boolean): boolean;
  setTweak(id: string, on: boolean): void;
  pluginDisabled(id: string): boolean;
  setPluginDisabled(id: string, disabled: boolean): void;
  settingsFor(namespace: string): Record<string, unknown>;
  setSafeMode(on: boolean): void;
  /** Marks the config changed; it is written after a short delay. */
  save(): void;
  /** Writes pending changes now. Resolves to true when the file is up to date. */
  flush(): Promise<boolean>;
}

export function createConfigStore(raw: unknown, bridge: BridgeInternals, log: Logger, persist?: boolean): ConfigStore {
  const data = normalizeConfig(raw, log);
  const canPersist = persist !== false;
  let warnedNoPersist = false;
  let version = 0; // bumped on every change
  let savedVersion = 0;
  let timer: Cancel | null = null;
  let writing: Promise<boolean> | null = null;
  let lastError = "";

  function write(): Promise<boolean> {
    if (writing) {
      // Chain: after the running write, write again if more changed meanwhile.
      return writing.then(function () { return savedVersion === version ? true : write(); });
    }
    if (savedVersion === version) return Promise.resolve(true);
    if (!canPersist) {
      if (!warnedNoPersist) {
        warnedNoPersist = true;
        log.warn("config.json could not be read when Discord started, so changes are not saved in this session (restart Discord to try again)");
      }
      return Promise.resolve(false);
    }
    const target = version;
    let snapshot: unknown;
    let size = 0;
    try {
      const text = JSON.stringify(data);
      size = text.length;
      snapshot = JSON.parse(text);
    } catch (e) {
      log.error("config can't be saved, it is not JSON-compatible:", e);
      return Promise.resolve(false);
    }
    if (size > LARGE_CONFIG_BYTES) log.warn("config.json is large (" + size + " characters); plugins may be storing too much");
    writing = bridge.callWithTimeout("config.set", [snapshot], 15000).then(
      function () {
        writing = null;
        if (savedVersion < target) savedVersion = target;
        lastError = "";
        return savedVersion === version;
      },
      function (e: unknown) {
        writing = null;
        const msg = errorMessage(e);
        // Say it once per distinct problem: a missing bridge would otherwise log on every change.
        if (msg !== lastError) log.warn("config was not saved (changes stay in memory for now):", msg);
        lastError = msg;
        return false;
      },
    );
    return writing;
  }

  function save(): void {
    version++;
    if (timer) timer();
    timer = later(function () {
      timer = null;
      write();
    }, SAVE_DELAY_MS);
  }

  return {
    data: data,
    tweakEnabled: function (id, fallback) {
      const v = hasOwn(data.tweaks, id) ? data.tweaks[id] : undefined;
      return typeof v === "boolean" ? v : fallback;
    },
    setTweak: function (id, on) {
      if (hasOwn(data.tweaks, id) && data.tweaks[id] === on) return;
      setOwn(data.tweaks, id, on);
      save();
    },
    pluginDisabled: function (id) {
      return data.plugins.disabled.indexOf(id) !== -1;
    },
    setPluginDisabled: function (id, disabled) {
      const list = data.plugins.disabled;
      const i = list.indexOf(id);
      if (disabled && i === -1) list.push(id);
      else if (!disabled && i !== -1) list.splice(i, 1);
      else return;
      save();
    },
    settingsFor: function (namespace) {
      const all = data.plugins.settings;
      if (!hasOwn(all, namespace) || !isPlainObject(all[namespace])) setOwn(all, namespace, {});
      return all[namespace];
    },
    setSafeMode: function (on) {
      if (data.safeMode === on) return;
      data.safeMode = on;
      save();
    },
    save: save,
    flush: function () {
      if (timer) {
        timer();
        timer = null;
      }
      return write();
    },
  };
}
