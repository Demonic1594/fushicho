import type { ConfigStore } from "./config";
import { jsonClone } from "./util";

/**
 * Key/value settings for one owner, kept in config.plugins.settings[namespace]
 * and written to config.json through the bridge (debounced). Values must be
 * JSON-compatible; `get` returns a copy, so change a value with `set`.
 */
export interface Storage {
  get(key: string): any;
  set(key: string, value: unknown): void;
  remove(key: string): void;
  keys(): string[];
  flush(): Promise<boolean>;
}

/** Namespace used by the global `fushicho.storage` (not a valid plugin id). */
export const SHARED_NAMESPACE = "_shared";

function checkKey(key: unknown): asserts key is string {
  if (typeof key !== "string" || !key) throw new TypeError("storage key must be a non-empty string");
}

export function createStorage(config: ConfigStore, namespace: string): Storage {
  function remove(key: string): void {
    checkKey(key);
    const bag = config.data.plugins.settings[namespace];
    if (!bag || !Object.prototype.hasOwnProperty.call(bag, key)) return;
    delete bag[key];
    config.save();
  }
  return {
    get: function (key) {
      checkKey(key);
      const bag = config.data.plugins.settings[namespace];
      if (!bag || !Object.prototype.hasOwnProperty.call(bag, key)) return undefined;
      const v = bag[key];
      return v !== null && typeof v === "object" ? jsonClone(v, "stored value") : v;
    },
    set: function (key, value) {
      checkKey(key);
      if (value === undefined) {
        remove(key);
        return;
      }
      const copy = jsonClone(value, "value for storage key \"" + key + "\"");
      const bag = config.settingsFor(namespace);
      bag[key] = copy;
      config.save();
    },
    remove: remove,
    keys: function () {
      const bag = config.data.plugins.settings[namespace];
      return bag ? Object.keys(bag) : [];
    },
    flush: function () {
      return config.flush();
    },
  };
}
