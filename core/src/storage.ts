import type { ConfigStore } from "./config";
import { hasOwn, jsonClone, setOwn } from "./util";

/**
 * Key/value settings for one owner, kept in config.plugins.settings[namespace]
 * and written to config.json through the bridge (debounced). Values must be
 * JSON-compatible; `get` returns a copy, so change a value with `set`.
 * Namespaces and keys are looked up as own properties only, so names like
 * "constructor" or "toString" never reach inherited values, and a key such as
 * "__proto__" is stored as an ordinary key instead of changing a prototype.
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

/** @param onChange called after each change made through this object. */
export function createStorage(config: ConfigStore, namespace: string, onChange?: () => void): Storage {
  function changed(): void {
    config.save();
    if (onChange) onChange();
  }
  /** This namespace's bag, if it exists (never an inherited property). */
  function existingBag(): Record<string, unknown> | undefined {
    const all = config.data.plugins.settings;
    return hasOwn(all, namespace) ? all[namespace] : undefined;
  }
  function remove(key: string): void {
    checkKey(key);
    const bag = existingBag();
    if (!bag || !hasOwn(bag, key)) return;
    delete bag[key];
    changed();
  }
  return {
    get: function (key) {
      checkKey(key);
      const bag = existingBag();
      if (!bag || !hasOwn(bag, key)) return undefined;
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
      // The same text, number or switch again: nothing to write.
      if (hasOwn(bag, key) && bag[key] === copy) return;
      setOwn(bag, key, copy);
      changed();
    },
    remove: remove,
    keys: function () {
      const bag = existingBag();
      return bag ? Object.keys(bag) : [];
    },
    flush: function () {
      return config.flush();
    },
  };
}
