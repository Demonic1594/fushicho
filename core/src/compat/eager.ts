import { G } from "../env";
import type { Logger } from "../logger";
import { isCatchAll, type MetroDefined } from "../metro";
import { hasOwn } from "../util";

/**
 * Module finders with the semantics Vendetta-format plugins expect.
 *
 * Fushicho's own finders only look at modules Discord has initialised. The
 * Vendetta family's finders are synchronous and eager: they walk every module
 * Metro was given, by id, and initialise the ones Discord hasn't needed yet,
 * until one matches. These do the same, written for Fushicho from that
 * behaviour (no code taken from those projects):
 *
 *  - Modules are walked in ascending id order; the first match wins. For an
 *    ES module the `default` export is tested before the module itself.
 *  - A module that isn't initialised yet is initialised through Metro's own
 *    require with React Native's fatal error handler muted. One that throws is
 *    remembered and skipped from then on; Metro never runs a factory twice.
 *    This forced loading happens only while `canForce()` says so (compat/
 *    index.ts: a Vendetta plugin is starting or running and the user's
 *    "Load modules for Vendetta plugins" switch is on). Otherwise the finders
 *    look only at modules Discord already initialised, and what they find is
 *    not written to the cache (it may not be the first match by id).
 *  - Exports that would match anything (the global object, catch-all proxies,
 *    Discord's intl message proxy) are skipped. A filter that throws counts as
 *    "no match".
 *  - Results of the named finders are kept in a cache file per Discord
 *    version (filter key -> module id, or "none" with how many modules there
 *    were), so later starts initialise only the modules they need. A cached
 *    id is always tested again, and a stale entry falls back to the walk.
 */

export type VdFilter = ((m: any) => any) & { vdKey?: string };

export interface CacheData {
  v: number;
  discord: string;
  keys: Record<string, CacheEntry>;
}

export type CacheEntry = { id: unknown } | { ids: unknown[] } | { none: number };

export interface CacheStore {
  load(): Promise<unknown>;
  save(data: CacheData): void;
}

export interface EagerStats {
  finds: number;
  walks: number;
  cacheHits: number;
  cacheMisses: number;
  initialised: number;
  failed: number;
  /** Finds that ran without forced loading (no Vendetta plugin active, or the switch is off). */
  unforced: number;
}

// 2: filter keys are the filter's kind and its JSON-encoded arguments, so two
// different filters can't share an entry ("props:a,b" was both byProps("a,b")
// and byProps("a", "b")).
export const CACHE_FORMAT = 2;

const LAZY_TARGET = typeof Symbol === "function" ? Symbol("fushicho.vendetta.lazyTarget") : "__fushichoLazyTarget";

function compareIds(a: any, b: any): number {
  const na = typeof a === "number";
  const nb = typeof b === "number";
  if (na && nb) return a - b;
  if (na) return -1;
  if (nb) return 1;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** False for exports no filter should see. */
export function usableExport(e: any): boolean {
  if (e == null || (typeof e !== "object" && typeof e !== "function")) return false;
  if (e === G) return false;
  if (isCatchAll(e)) return false;
  try {
    if (typeof Symbol === "function" && Symbol.toStringTag && e[Symbol.toStringTag] === "IntlMessagesProxy") return false;
  } catch (_) {
    return false;
  }
  return true;
}

function safeTest(filter: VdFilter, value: any): boolean {
  try {
    return !!filter(value);
  } catch (_) {
    return false;
  }
}

/** The export a filter matched (default first), wrapped so a falsy export still counts. */
function testExports(filter: VdFilter, exports: any): { value: any } | undefined {
  if (!usableExport(exports)) return undefined;
  let def: any;
  try {
    def = exports.__esModule ? exports.default : undefined;
  } catch (_) {
    def = undefined;
  }
  if (def != null && usableExport(def) && safeTest(filter, def)) return { value: def };
  if (safeTest(filter, exports)) return { value: exports };
  return undefined;
}

/** Gives a filter its cache key; read-only, so a plugin can't make two filters share an entry by accident. */
export function keyed(filter: VdFilter, key: string): VdFilter {
  try {
    Object.defineProperty(filter, "vdKey", { value: key, writable: false, enumerable: false, configurable: false });
  } catch (_) {
    filter.vdKey = key;
  }
  return filter;
}

function keyOf(kind: string, args: unknown[]): string {
  let text: string;
  try {
    text = JSON.stringify(args.map(function (a) { return typeof a === "string" ? a : String(a); }));
  } catch (_) {
    text = String(args);
  }
  return kind + ":" + text;
}

function read(m: any, key: string): any {
  try {
    return m == null ? undefined : m[key];
  } catch (_) {
    return undefined;
  }
}

export const vdFilters = {
  byProps: function (...props: any[]): VdFilter {
    return keyed(function (m: any) {
      if (!props.length || m == null) return false;
      for (let i = 0; i < props.length; i++) if (m[props[i]] === undefined) return false;
      return true;
    }, keyOf("props", props));
  },
  byName: function (name: string, defaultExp?: boolean): VdFilter {
    const d = defaultExp !== false;
    return keyed(function (m: any) {
      return d ? read(m, "name") === name : read(read(m, "default"), "name") === name;
    }, keyOf(d ? "name" : "name.module", [name]));
  },
  byDisplayName: function (name: string, defaultExp?: boolean): VdFilter {
    const d = defaultExp !== false;
    return keyed(function (m: any) {
      return d ? read(m, "displayName") === name : read(read(m, "default"), "displayName") === name;
    }, keyOf(d ? "displayName" : "displayName.module", [name]));
  },
  byTypeName: function (name: string, defaultExp?: boolean): VdFilter {
    const d = defaultExp !== false;
    return keyed(function (m: any) {
      return d ? read(read(m, "type"), "name") === name : read(read(read(m, "default"), "type"), "name") === name;
    }, keyOf(d ? "typeName" : "typeName.module", [name]));
  },
  byStoreName: function (name: string): VdFilter {
    return keyed(function (m: any) {
      const getName = read(m, "getName");
      return typeof getName === "function" && getName.length === 0 && getName.call(m) === name;
    }, keyOf("store", [name]));
  },
};

export interface Eager {
  filters: typeof vdFilters;
  find(filter: VdFilter): any;
  findAll(filter: VdFilter): any[];
  /** A proxy that looks the module up on first use (Bunny-style lazy finders). */
  lazy(resolve: () => any, what: string): any;
  /** The module table, read-only: `modules[id]` is `{ isInitialized, publicModule: { exports } }`; never initialises anything. */
  modules: any;
  /** Waits (at most a few seconds) for the cache file to be read. */
  ready(): Promise<void>;
  stats(): EagerStats;
  /** Writes pending cache changes now (tests). */
  flushCache(): void;
}

export function createEager(defined: MetroDefined, log: Logger, discordVersion: string, store: CacheStore | null, canForce?: () => boolean): Eager {
  const failed = new Set<unknown>();
  let sorted: unknown[] = [];
  let sortedFor = -1;
  let known = new Set<unknown>();
  const stats: EagerStats = { finds: 0, walks: 0, cacheHits: 0, cacheMisses: 0, initialised: 0, failed: 0, unforced: 0 };
  let cache: CacheData = { v: CACHE_FORMAT, discord: discordVersion, keys: Object.create(null) };
  let dirty = false;
  let saveScheduled = false;

  function order(): unknown[] {
    const ids = defined.ids();
    if (ids.length !== sortedFor) {
      sorted = ids.slice().sort(compareIds);
      sortedFor = ids.length;
      known = new Set(sorted);
    }
    return sorted;
  }

  function forcing(): boolean {
    let on = false;
    try {
      on = canForce ? canForce() === true : true;
    } catch (_) {
      on = false;
    }
    if (!on) stats.unforced++;
    return on;
  }

  function exportsFor(id: unknown, force: boolean): any {
    if (failed.has(id)) return undefined;
    if (defined.initialised(id)) return defined.exportsOf(id);
    if (!force) return undefined;
    const r = defined.load(id);
    if (!r.ok) {
      failed.add(id);
      stats.failed++;
      return undefined;
    }
    stats.initialised++;
    return r.exports;
  }

  function remember(key: string | undefined, entry: CacheEntry): void {
    if (!key) return;
    const old = hasOwn(cache.keys, key) ? cache.keys[key] : undefined;
    if (old && JSON.stringify(old) === JSON.stringify(entry)) return;
    cache.keys[key] = entry;
    dirty = true;
    scheduleSave();
  }

  function scheduleSave(): void {
    if (!store || saveScheduled) return;
    saveScheduled = true;
    const run = function () {
      saveScheduled = false;
      flush();
    };
    try {
      if (typeof G.setTimeout === "function") G.setTimeout(run, 2000);
      else saveScheduled = false;
    } catch (_) {
      saveScheduled = false;
    }
  }

  function flush(): void {
    if (!store || !dirty) return;
    dirty = false;
    try {
      store.save(cache);
    } catch (e) {
      log.warn("vendetta: saving the module cache failed:", e);
    }
  }

  function find(filter: VdFilter): any {
    if (typeof filter !== "function") throw new TypeError("find needs a filter function");
    stats.finds++;
    const force = forcing();
    const key = typeof filter.vdKey === "string" ? filter.vdKey : undefined;
    const ids = order();
    if (key && hasOwn(cache.keys, key)) {
      const c: any = cache.keys[key];
      if (c && typeof c.none === "number") {
        if (ids.length <= c.none) {
          stats.cacheHits++;
          return undefined;
        }
      } else if (c && "id" in c && known.has(c.id)) {
        // Only an id Metro was given: a damaged cache never makes us require an unknown module.
        const hit = testExports(filter, exportsFor(c.id, force));
        if (hit) {
          stats.cacheHits++;
          return hit.value;
        }
      }
      stats.cacheMisses++;
    }
    stats.walks++;
    for (let i = 0; i < ids.length; i++) {
      const hit = testExports(filter, exportsFor(ids[i], force));
      if (hit) {
        if (force) remember(key, { id: ids[i] });
        return hit.value;
      }
    }
    if (force) remember(key, { none: ids.length });
    return undefined;
  }

  function findAll(filter: VdFilter): any[] {
    if (typeof filter !== "function") throw new TypeError("findAll needs a filter function");
    stats.finds++;
    const force = forcing();
    const key = typeof filter.vdKey === "string" ? "all|" + filter.vdKey : undefined;
    const ids = order();
    if (key && hasOwn(cache.keys, key)) {
      const c: any = cache.keys[key];
      if (c && Array.isArray(c.ids) && typeof c.count === "number" && c.count === ids.length) {
        const out: any[] = [];
        let stale = false;
        for (let i = 0; i < c.ids.length; i++) {
          if (!known.has(c.ids[i])) {
            stale = true;
            break;
          }
          const hit = testExports(filter, exportsFor(c.ids[i], force));
          if (!hit) {
            stale = true;
            break;
          }
          out.push(hit.value);
        }
        if (!stale) {
          stats.cacheHits++;
          return out;
        }
      }
      stats.cacheMisses++;
    }
    stats.walks++;
    const out: any[] = [];
    const matched: unknown[] = [];
    for (let i = 0; i < ids.length; i++) {
      const hit = testExports(filter, exportsFor(ids[i], force));
      if (hit) {
        out.push(hit.value);
        matched.push(ids[i]);
      }
    }
    if (force) remember(key, { ids: matched, count: ids.length } as any);
    return out;
  }

  function lazy(resolve: () => any, what: string): any {
    let value: any;
    let found = false;
    function target(): any {
      if (found) return value;
      const v = resolve();
      if (v != null) {
        value = v;
        found = true;
      }
      return v;
    }
    function need(): any {
      const t = target();
      if (t == null || (typeof t !== "object" && typeof t !== "function")) {
        throw new Error(what + " was not found in this Discord version");
      }
      return t;
    }
    // An arrow function as the proxy's target: callable, and it has no
    // non-configurable own properties that would constrain the traps.
    return new Proxy(() => {}, {
      get: function (_t, p) {
        if (p === LAZY_TARGET) return target();
        return Reflect.get(need(), p);
      },
      set: function (_t, p, v) { return Reflect.set(need(), p, v); },
      has: function (_t, p) { return Reflect.has(need(), p); },
      deleteProperty: function (_t, p) { return Reflect.deleteProperty(need(), p); },
      ownKeys: function () { return Reflect.ownKeys(need()); },
      getOwnPropertyDescriptor: function (_t, p) {
        const d = Reflect.getOwnPropertyDescriptor(need(), p);
        if (d) d.configurable = true;
        return d;
      },
      defineProperty: function (_t, p, d) { return Reflect.defineProperty(need(), p, d); },
      getPrototypeOf: function () { return Reflect.getPrototypeOf(need()); },
      apply: function (_t, self, args) { return Reflect.apply(need(), self, args); },
    });
  }

  function moduleEntry(p: string): any {
    const ids = defined.ids();
    let id: unknown = p;
    for (let i = 0; i < ids.length; i++) if (String(ids[i]) === p) { id = ids[i]; break; }
    if (ids.indexOf(id) === -1) return undefined;
    const init = defined.initialised(id);
    return { isInitialized: init, publicModule: { exports: init ? defined.exportsOf(id) : undefined } };
  }

  const modules: any = typeof Proxy === "function" ? new Proxy(Object.create(null), {
    get: function (_t, p) {
      if (typeof p !== "string") return undefined;
      return moduleEntry(p);
    },
    has: function (_t, p) {
      return typeof p === "string" && defined.ids().some(function (id) { return String(id) === p; });
    },
    ownKeys: function () { return defined.ids().map(String); },
    getOwnPropertyDescriptor: function (_t, p) {
      if (typeof p !== "string" || !defined.ids().some(function (id) { return String(id) === p; })) return undefined;
      return { configurable: true, enumerable: true, writable: false, value: moduleEntry(p) };
    },
    set: function () { return false; },
    defineProperty: function () { return false; },
    deleteProperty: function () { return false; },
  }) : Object.create(null);

  let loading: Promise<void> | null = null;
  function ready(): Promise<void> {
    if (loading) return loading;
    if (!store) {
      loading = Promise.resolve();
      return loading;
    }
    const s = store;
    loading = new Promise<void>(function (resolve) {
      let done = false;
      const finish = function () {
        if (done) return;
        done = true;
        resolve();
      };
      try {
        if (typeof G.setTimeout === "function") G.setTimeout(finish, 3000);
      } catch (_) {
        /* no timer: the read decides */
      }
      s.load().then(function (raw: any) {
        if (raw && typeof raw === "object" && raw.v === CACHE_FORMAT && raw.discord === discordVersion && raw.keys && typeof raw.keys === "object") {
          const keys = Object.create(null);
          Object.keys(raw.keys).forEach(function (k) { keys[k] = raw.keys[k]; });
          // Anything found before the file was read is newer: it wins.
          Object.keys(cache.keys).forEach(function (k) { keys[k] = cache.keys[k]; });
          cache = { v: CACHE_FORMAT, discord: discordVersion, keys: keys };
          log.info("vendetta: module cache loaded (" + Object.keys(keys).length + " entries)");
        } else if (raw != null) {
          dirty = true; // replace the file of another Discord version
          log.info("vendetta: module cache is for another Discord version or format; starting a new one");
        }
        finish();
      }, function (e: unknown) {
        log.warn("vendetta: reading the module cache failed:", e);
        finish();
      });
    });
    return loading;
  }

  return {
    filters: vdFilters,
    find: find,
    findAll: findAll,
    lazy: lazy,
    modules: modules,
    ready: ready,
    stats: function () {
      return { finds: stats.finds, walks: stats.walks, cacheHits: stats.cacheHits, cacheMisses: stats.cacheMisses, initialised: stats.initialised, failed: stats.failed, unforced: stats.unforced };
    },
    flushCache: flush,
  };
}
