import type { Logger } from "../logger";
import { clock } from "../metro";
import { errorMessage, hasOwn, later } from "../util";

/**
 * Storage with the shape Vendetta-format plugins use (`vendetta.storage` and
 * `vendetta.plugin.storage`), written for Fushicho from that behaviour:
 *
 *  - `createProxy(target)` wraps an object in a deep proxy. Reading a nested
 *    object returns a proxy for it too; every set or delete, at any depth,
 *    is reported to the proxy's emitter ("SET" / "DEL" with the path).
 *  - A storage made by `createStorage(backend)` writes the whole object back
 *    through its backend after changes. Here the write waits until the
 *    changes stop for a moment (at most a couple of seconds, longer for a
 *    storage that takes long to serialise), a set that stores the value
 *    already there doesn't count as a change, and a file backend doesn't
 *    write text that is already in the file.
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
    // Lists are replaced, never changed in place, so emit needs no copy.
    on: function (event, fn) {
      const list = listeners[event] || [];
      if (list.indexOf(fn) === -1) listeners[event] = list.concat([fn]);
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
      const list = listeners[event];
      if (!list) return;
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

// True while a proxy reports a set or delete that changed nothing (the same
// primitive stored again, a delete of a missing key). Listeners still hear
// it, as plugins expect; a storage's own saver skips it.
let unchanged = false;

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
  // Our own proxies: a list a plugin made from them (list.filter(...)) and
  // stored holds them as they are, and they are not wrapped once more.
  const ours = new WeakSet<object>();

  function report(event: EmitterEvent, path: string[], value: any, same: boolean): void {
    const before = unchanged;
    unchanged = same;
    try {
      emitter.emit(event, { path: path, value: value });
    } finally {
      unchanged = before;
    }
  }

  function wrap(obj: any, path: string[]): any {
    if (ours.has(obj)) return obj;
    const known = proxies.get(obj);
    if (known) return known;
    const p = new Proxy(obj, {
      get: function (t, prop, receiver) {
        if (prop === EMITTER_KEY) return emitter;
        if (prop === RAW_KEY) return t;
        const value = Reflect.get(t, prop, receiver);
        if (value !== null && typeof value === "object" && typeof prop === "string") {
          // A child read before is handed out again without building its path.
          return proxies.get(value) || wrap(value, path.concat(prop));
        }
        return value;
      },
      set: function (t, prop, value) {
        // Store plain values: a proxy assigned back is unwrapped first.
        const plain = rawOf(value);
        const key = prop as any;
        // The same primitive stored again changes nothing to save. (An object
        // stored again may have been changed in place, so it always counts.)
        const same = (plain === null || typeof plain !== "object") && typeof prop === "string" && hasOwn(t, prop) && sameValue((t as any)[key], plain);
        (t as any)[key] = plain;
        report("SET", path.concat(String(prop)), plain, same);
        return true;
      },
      deleteProperty: function (t, prop) {
        const had = typeof prop !== "string" || hasOwn(t, prop);
        const old = (t as any)[prop as any];
        const ok = delete (t as any)[prop as any];
        // A deleted object is named by its proxy, the one plugins hold (useProxy compares it).
        if (ok) report("DEL", path.concat(String(prop)), old !== null && typeof old === "object" && proxies.get(old) || old, !had);
        return ok;
      },
    });
    proxies.set(obj, p);
    ours.add(p);
    return p;
  }

  const proxy = wrap(root, []);
  emitters.set(proxy, emitter);
  return { proxy: proxy, emitter: emitter };
}

function sameValue(a: any, b: any): boolean {
  return a === b ? a !== 0 || 1 / a === 1 / b : a !== a && b !== b;
}

export interface Backend {
  get(): any;
  set(data: any): any;
}

export interface FileIo {
  /** The file's text, or null when there is no such file; rejects when it can't be read. */
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<unknown>;
}

// A save waits for SAVE_QUIET_MS without changes, but no longer than
// SAVE_MAX_WAIT_MS after the first unsaved one. For a storage whose save
// (serialising it) takes long, both grow so saves use at most about 2% of
// the JS thread: a 40 ms save waits at least 2 s.
const SAVE_QUIET_MS = 400;
const SAVE_MAX_WAIT_MS = 2000;
const SAVE_LONGEST_WAIT_MS = 10000;

// How often each file was written or deleted, whichever backend did it: what a
// backend last saw in a file holds only while this hasn't moved on.
const changes = new WeakMap<FileIo, Map<string, { count: number }>>();
function changesOf(io: FileIo, path: string): { count: number } {
  let files = changes.get(io);
  if (!files) {
    files = new Map();
    changes.set(io, files);
  }
  let c = files.get(path);
  if (!c) {
    c = { count: 0 };
    files.set(path, c);
  }
  return c;
}

/** Someone deleted the file: no backend may skip its next write as "already in the file". */
export function noteDeleted(io: FileIo, path: string): void {
  changesOf(io, path).count++;
}

/**
 * A backend over one JSON file (home-relative path). `get` reads and parses
 * it ({} when missing); a file that isn't valid JSON is kept as `.corrupt`
 * and starts empty. A file that couldn't be read (the bridge failed or isn't
 * there) may well hold settings: it starts empty too, but nothing is written
 * over it until a later `get` could read it. `set` writes the JSON, unless
 * the file already holds exactly that text.
 */
export function fileBackend(io: FileIo, path: string, log: Logger, fallback?: () => any): Backend {
  const file = changesOf(io, path);
  let inFile: string | null = null; // the file's text as read or last written, when `file.count` was `seenAt`
  let seenAt = -1;
  let unread = false; // the last read failed: what the file holds isn't known
  return {
    get: function () {
      const at = file.count;
      return io.read(path).then(function (text) {
        unread = false;
        if (text == null || text === "") return fallback ? fallback() : {};
        try {
          const data = JSON.parse(text);
          if (data !== null && typeof data === "object") {
            inFile = text;
            seenAt = at;
            return data;
          }
        } catch (_) {
          /* fall through */
        }
        log.warn("vendetta: " + path + " was not valid JSON; kept as " + path + ".corrupt and starting empty");
        io.write(path + ".corrupt", text).then(undefined, function () {});
        return fallback ? fallback() : {};
      }, function (e) {
        unread = true;
        log.warn("vendetta: reading " + path + " failed (" + errorMessage(e) + "); starting empty, and changes are not saved so the file isn't overwritten");
        return fallback ? fallback() : {};
      });
    },
    set: function (data: any) {
      if (unread) return Promise.resolve(false);
      let text: string;
      try {
        text = JSON.stringify(rawOf(data));
      } catch (e) {
        log.error("vendetta: " + path + " can't be saved as JSON:", e);
        return Promise.resolve(false);
      }
      const next = text === undefined ? "{}" : text;
      if (next === inFile && seenAt === file.count) return Promise.resolve(true);
      inFile = null; // unknown until the write is done
      const mine = ++file.count;
      return Promise.resolve(io.write(path, next)).then(function (r) {
        // An older write that ends while a newer one is under way says nothing about the file,
        // and neither does one that failed.
        if (mine === file.count && r !== false) {
          inFile = next;
          seenAt = mine;
        }
        return r;
      });
    },
  };
}

export interface StoredProxy {
  proxy: any;
  /** Saves now what is waiting (or failed to save last time); resolves once no save is under way. */
  flush(): Promise<unknown>;
  /** Drops a pending save and stops saving for good (uninstall: the file is about to be deleted). */
  close(): void;
}

/**
 * Loads a backend's data into a storage proxy that saves itself after changes
 * (debounced, see SAVE_QUIET_MS). While it has something unsaved it is in
 * `waiting`, so its owner can save every such storage at once. `onChange`
 * hears of each real change.
 */
export function loadStorage(backend: Backend, log: Logger, waiting?: Set<StoredProxy>, onChange?: () => void): Promise<StoredProxy> {
  return Promise.resolve(backend.get()).then(function (data) {
    const made = createProxy(data && typeof data === "object" ? data : {}, log);
    let timer: (() => void) | null = null;
    let pending = false;
    let closed = false;
    let lastCost = 0; // ms the last save took on the JS thread
    let waited = 0; // ms since the first unsaved change (in timer steps)
    let changedSinceArm = false;
    let unsaved = false; // the last save failed: flush() and the next change try again
    let saving: Promise<unknown> = Promise.resolve();
    function quietMs(): number {
      return Math.min(SAVE_LONGEST_WAIT_MS, Math.max(SAVE_QUIET_MS, lastCost * 10));
    }
    function maxWaitMs(): number {
      return Math.min(SAVE_LONGEST_WAIT_MS, Math.max(SAVE_MAX_WAIT_MS, lastCost * 50));
    }
    function save(): Promise<unknown> {
      pending = false;
      waited = 0;
      if (timer) {
        timer();
        timer = null;
      }
      if (closed) return Promise.resolve();
      unsaved = false;
      if (waiting) waiting.delete(stored);
      const failed = function () {
        if (closed) return;
        unsaved = true;
        if (waiting) waiting.add(stored);
      };
      const t0 = clock();
      try {
        const r = backend.set(made.proxy);
        lastCost = clock() - t0;
        saving = Promise.resolve(r).then(function (ok) {
          if (ok === false) failed();
        }, function (e) {
          failed();
          log.warn("vendetta: saving storage failed:", e);
        });
        return saving;
      } catch (e) {
        failed();
        log.warn("vendetta: saving storage failed:", e);
        return Promise.resolve();
      }
    }
    function arm(ms: number): void {
      changedSinceArm = false;
      // Changes in the same run of code as the arming are one burst with it.
      Promise.resolve().then(function () { changedSinceArm = false; });
      timer = later(function () {
        timer = null;
        if (!pending) return;
        waited += ms;
        // Still changing: wait for a quiet moment, up to the longest wait.
        const room = maxWaitMs() - waited;
        if (changedSinceArm && room > 0) arm(Math.min(quietMs(), room));
        else save();
      }, ms);
    }
    const changed = function () {
      if (closed || unchanged) return;
      if (onChange) onChange();
      changedSinceArm = true;
      if (pending) return;
      pending = true;
      waited = 0;
      if (waiting) waiting.add(stored);
      arm(quietMs());
    };
    made.emitter.on("SET", changed);
    made.emitter.on("DEL", changed);
    const stored: StoredProxy = {
      proxy: made.proxy,
      flush: function () { return pending || unsaved ? save() : saving; },
      close: function () {
        closed = true;
        pending = false;
        unsaved = false;
        if (waiting) waiting.delete(stored);
        if (timer) {
          timer();
          timer = null;
        }
      },
    };
    return stored;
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
