import type { Logger } from "../logger";
import { errorMessage, later } from "../util";

/**
 * Storage with the shape Vendetta-format plugins use (`vendetta.storage` and
 * `vendetta.plugin.storage`), written for Fushicho from that behaviour:
 *
 *  - `createProxy(target)` wraps an object in a deep proxy. Reading a nested
 *    object returns a proxy for it too; every set or delete, at any depth,
 *    is reported to the proxy's emitter ("SET" / "DEL" with the path).
 *  - A storage made by `createStorage(backend)` writes the whole object back
 *    through its backend after each change (debounced here).
 *  - `useProxy(proxy)` is a React hook: the component renders again after
 *    each change.
 *  - `wrapSync(promise)` gives an object usable at once that forwards to the
 *    promise's value once it resolved; `awaitSyncWrapper(wrapped)` waits for it.
 *
 * Every backend here is a JSON file under Fushicho's `vendetta/` folder,
 * written through the loader's bridge: MMKV store names and file paths only
 * pick the file name, so a plugin can't reach another folder.
 */

export type EmitterEvent = "SET" | "DEL" | "GET";
export type Listener = (event: EmitterEvent, data: { path: string[]; value: any }) => void;

export interface Emitter {
  on(event: EmitterEvent, fn: Listener): void;
  off(event: EmitterEvent, fn: Listener): void;
  once(event: EmitterEvent, fn: Listener): void;
  emit(event: EmitterEvent, data: { path: string[]; value: any }): void;
}

export function createEmitter(log?: Logger): Emitter {
  const listeners: Record<string, Listener[]> = { SET: [], DEL: [], GET: [] };
  const emitter: Emitter = {
    on: function (event, fn) {
      const list = listeners[event] || (listeners[event] = []);
      if (list.indexOf(fn) === -1) list.push(fn);
    },
    off: function (event, fn) {
      const list = listeners[event];
      if (list) listeners[event] = list.filter(function (x) { return x !== fn; });
    },
    once: function (event, fn) {
      const wrapper: Listener = function (e, d) {
        emitter.off(event, wrapper);
        fn(e, d);
      };
      emitter.on(event, wrapper);
    },
    emit: function (event, data) {
      const list = (listeners[event] || []).slice();
      for (let i = 0; i < list.length; i++) {
        try {
          list[i](event, data);
        } catch (e) {
          if (log) log.error("vendetta: a storage listener failed:", e);
        }
      }
    },
  };
  return emitter;
}

/** Looked up by plugins that read the emitter straight off a storage proxy. */
export const EMITTER_KEY = typeof Symbol === "function" ? Symbol.for("vendetta.storage.emitter") : "__vendettaStorageEmitter";
const SYNC_KEY = typeof Symbol === "function" ? Symbol.for("vendetta.storage.accessor") : "__vendettaStorageAccessor";
const RAW_KEY = typeof Symbol === "function" ? Symbol("fushicho.vendetta.raw") : "__fushichoRaw";

const emitters = new WeakMap<object, Emitter>();

export function emitterOf(proxy: any): Emitter | undefined {
  if (proxy == null || (typeof proxy !== "object" && typeof proxy !== "function")) return undefined;
  const known = emitters.get(proxy);
  if (known) return known;
  try {
    const e = proxy[EMITTER_KEY];
    return e && typeof e.on === "function" ? e : undefined;
  } catch (_) {
    return undefined;
  }
}

/** The plain object behind a storage proxy (for saving), or the value itself. */
export function rawOf(value: any): any {
  if (value == null || typeof value !== "object") return value;
  try {
    const raw = value[RAW_KEY];
    return raw !== undefined ? raw : value;
  } catch (_) {
    return value;
  }
}

export function createProxy(target?: any, log?: Logger): { proxy: any; emitter: Emitter } {
  const root = target != null && typeof target === "object" ? target : {};
  const emitter = createEmitter(log);
  const proxies = new WeakMap<object, any>();

  function wrap(obj: any, path: string[]): any {
    const known = proxies.get(obj);
    if (known) return known;
    const p = new Proxy(obj, {
      get: function (t, prop, receiver) {
        if (prop === EMITTER_KEY) return emitter;
        if (prop === RAW_KEY) return t;
        const value = Reflect.get(t, prop, receiver);
        if (value !== null && typeof value === "object" && typeof prop === "string") {
          return wrap(value, path.concat(prop));
        }
        return value;
      },
      set: function (t, prop, value) {
        // Store plain values: a proxy assigned back is unwrapped first.
        const plain = rawOf(value);
        (t as any)[prop as any] = plain;
        emitter.emit("SET", { path: path.concat(String(prop)), value: plain });
        return true;
      },
      deleteProperty: function (t, prop) {
        const old = (t as any)[prop as any];
        const ok = delete (t as any)[prop as any];
        if (ok) emitter.emit("DEL", { path: path.concat(String(prop)), value: old });
        return ok;
      },
    });
    proxies.set(obj, p);
    return p;
  }

  const proxy = wrap(root, []);
  emitters.set(proxy, emitter);
  return { proxy: proxy, emitter: emitter };
}

export interface Backend {
  get(): any;
  set(data: any): any;
}

export interface FileIo {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<unknown>;
}

const SAVE_DELAY_MS = 400;

/**
 * A backend over one JSON file (home-relative path). `get` reads and parses
 * it ({} when missing); a file that isn't valid JSON is kept as `.corrupt`
 * and starts empty. `set` writes the JSON.
 */
export function fileBackend(io: FileIo, path: string, log: Logger, fallback?: () => any): Backend {
  return {
    get: function () {
      return io.read(path).then(function (text) {
        if (text == null || text === "") return fallback ? fallback() : {};
        try {
          const data = JSON.parse(text);
          if (data !== null && typeof data === "object") return data;
        } catch (_) {
          /* fall through */
        }
        log.warn("vendetta: " + path + " was not valid JSON; kept as " + path + ".corrupt and starting empty");
        io.write(path + ".corrupt", text).then(undefined, function () {});
        return fallback ? fallback() : {};
      }, function (e) {
        log.warn("vendetta: reading " + path + " failed (" + errorMessage(e) + "); starting empty");
        return fallback ? fallback() : {};
      });
    },
    set: function (data: any) {
      let text: string;
      try {
        text = JSON.stringify(rawOf(data));
      } catch (e) {
        log.error("vendetta: " + path + " can't be saved as JSON:", e);
        return Promise.resolve(false);
      }
      return io.write(path, text === undefined ? "{}" : text);
    },
  };
}

export interface StoredProxy {
  proxy: any;
  flush(): Promise<unknown>;
  /** Drops a pending save and stops saving for good (uninstall: the file is about to be deleted). */
  close(): void;
}

/** Loads a backend's data into a storage proxy that saves itself (debounced) after each change. */
export function loadStorage(backend: Backend, log: Logger): Promise<StoredProxy> {
  return Promise.resolve(backend.get()).then(function (data) {
    const made = createProxy(data && typeof data === "object" ? data : {}, log);
    let timer: (() => void) | null = null;
    let pending = false;
    let closed = false;
    function save(): Promise<unknown> {
      pending = false;
      if (timer) {
        timer();
        timer = null;
      }
      if (closed) return Promise.resolve();
      try {
        return Promise.resolve(backend.set(made.proxy)).then(undefined, function (e) {
          log.warn("vendetta: saving storage failed:", e);
        });
      } catch (e) {
        log.warn("vendetta: saving storage failed:", e);
        return Promise.resolve();
      }
    }
    const changed = function () {
      if (pending || closed) return;
      pending = true;
      timer = later(function () {
        timer = null;
        if (pending) save();
      }, SAVE_DELAY_MS);
    };
    made.emitter.on("SET", changed);
    made.emitter.on("DEL", changed);
    return {
      proxy: made.proxy,
      flush: function () { return pending ? save() : Promise.resolve(); },
      close: function () {
        closed = true;
        pending = false;
        if (timer) {
          timer();
          timer = null;
        }
      },
    };
  });
}

/** `useProxy`: re-renders the calling component after each change to the storage. */
export function makeUseProxy(getReact: () => any) {
  return function useProxy(storage: any): any {
    const emitter = emitterOf(storage);
    if (!emitter) throw new Error("useProxy needs a storage proxy (from plugin.storage or createProxy)");
    const React = getReact();
    if (!React) return storage;
    const pair = React.useState(0);
    const setTick = pair[1];
    const bump = function () { setTick(function (n: number) { return n + 1; }); };
    React.useEffect(function () {
      const listener: Listener = function (event, data) {
        if (event === "DEL" && data && data.value === storage) return;
        bump();
      };
      emitter.on("SET", listener);
      emitter.on("DEL", listener);
      return function () {
        emitter.off("SET", listener);
        emitter.off("DEL", listener);
      };
    }, [emitter]);
    return storage;
  };
}

/**
 * An object usable straight away that forwards to the promise's value once
 * it resolved (before that, to an empty object).
 */
export function wrapSync(promise: any): any {
  let value: any;
  let resolved = false;
  const waiting: Array<() => void> = [];
  Promise.resolve(promise).then(function (v) {
    value = v;
    resolved = true;
    const list = waiting.splice(0);
    for (let i = 0; i < list.length; i++) {
      try {
        list[i]();
      } catch (_) {
        /* ignore */
      }
    }
  });
  const blank = {};
  function target(): any {
    return resolved && value != null && (typeof value === "object" || typeof value === "function") ? value : blank;
  }
  return new Proxy(blank, {
    get: function (_t, p) {
      if (p === SYNC_KEY) return function (cb: () => void) { if (resolved) cb(); else waiting.push(cb); };
      return Reflect.get(target(), p);
    },
    set: function (_t, p, v) { return Reflect.set(target(), p, v); },
    has: function (_t, p) { return Reflect.has(target(), p); },
    deleteProperty: function (_t, p) { return Reflect.deleteProperty(target(), p); },
    ownKeys: function () { return Reflect.ownKeys(target()); },
    getOwnPropertyDescriptor: function (_t, p) {
      const d = Reflect.getOwnPropertyDescriptor(target(), p);
      if (d) d.configurable = true;
      return d;
    },
  });
}

export function awaitSyncWrapper(store: any): Promise<void> {
  return new Promise(function (resolve) {
    let hook: any;
    try {
      hook = store ? store[SYNC_KEY] : undefined;
    } catch (_) {
      hook = undefined;
    }
    if (typeof hook === "function") hook(resolve);
    else resolve();
  });
}

/** A file name from a store name or path: letters, digits, '.', '_' and '-' only. */
export function safeName(name: unknown): string {
  const s = String(name == null ? "store" : name).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_").slice(0, 100);
  return s || "store";
}
