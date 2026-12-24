import { G } from "../env";
import type { Logger } from "../logger";
import { clock, isCatchAll, type MetroDefined } from "../metro";
import { hasOwn, later } from "../util";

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
 *    version, JavaScript bundle (the loader's `discord.bundle.key`, which an
 *    over-the-air update changes) and module count (filter key -> module id,
 *    or "none" with how many modules there were), so later starts initialise
 *    only the modules they need. A cached id is always tested again, and a stale entry falls
 *    back to the walk.
 *
 * Speed (docs/architecture.md, "Vendetta finders"): ids are sorted once per
 * module count. What each module offers a filter (its default export and the
 * module itself, already checked as usable) is worked out once per exports
 * object and kept in arrays by position, so walking initialised modules costs
 * one Map lookup plus the filter calls per module. The cache file is written
 * once the finders have been quiet for a moment, and only when its text
 * changed.
 */

export type VdFilter = ((m: any) => any) & { vdKey?: string };

export interface CacheData {
  v: number;
  discord: string;
  /**
   * The loader's key for Discord's JavaScript bundle (`discord.bundle.key`).
   * Left out when the loader didn't know it; files written before it existed
   * have none and are started anew once the key is known.
   */
  bundle?: string;
  /** How many modules Metro had been given when this cache was started; another count means another bundle. */
  modules?: number;
  keys: Record<string, CacheEntry>;
  /**
   * Modules whose factory threw when a finder loaded them early (often a
   * module for another platform whose native part this phone lacks): later
   * starts don't load them again unless Discord does.
   */
  broken?: CacheId[];
}

type CacheId = number | string;
export type CacheEntry = { id: CacheId } | { ids: CacheId[]; count: number } | { none: number };

export interface CacheStore {
  /** The cache file: its text (or the parsed object), or null when there is none. */
  load(): Promise<unknown>;
  /** Writes the cache file. Only called when its text changed. */
  save(text: string): void;
}

export interface EagerStats {
  finds: number;
  /** Finds that went through the modules one by one (no usable cache entry). */
  walks: number;
  cacheHits: number;
  cacheMisses: number;
  /** Modules the finders initialised (Discord hadn't needed them yet). */
  initialised: number;
  failed: number;
  /** Finds that ran without forced loading (no Vendetta plugin active, or the switch is off). */
  unforced: number;
  /** Modules a filter was tried on. */
  tested: number;
  /** Time spent in the finders, in ms (0.1 steps), including initialising modules. */
  ms: number;
  /** The part of `ms` spent initialising modules. */
  initMs: number;
}

// 2: filter keys are the filter's kind and its JSON-encoded arguments, so two
// different filters can't share an entry ("props:a,b" was both byProps("a,b")
// and byProps("a", "b")). Files without `modules` (written before it was
// added) are still read, and rewritten with it.
export const CACHE_FORMAT = 2;

/** Above this many entries, a save keeps only the ones this session used. */
export const CACHE_MAX_KEYS = 1500;
/** At most this many module ids are remembered as failing to load early. */
export const CACHE_MAX_BROKEN = 2000;
/** Misses logged one by one each start, at most. */
const MAX_MISS_LOGS = 25;

// The cache file is saved (and the summary line logged) once a tick passes
// with no find, or after SAVE_MAX_TICKS ticks of steady use.
const TICK_MS = 500;
const SAVE_MAX_TICKS = 20;
// Summary lines after the first one, at most (only bursts that walked or initialised modules).
const MAX_LATER_SUMMARIES = 3;

/** What each lazy finder's proxy stands for (looked up when asked). */
const lazyTargets = new WeakMap<object, () => any>();

/**
 * A target for a Proxy that stands for a function: it can be called and made
 * with `new`. A bound function, as every other kind has a non-configurable
 * `prototype` in Hermes (arrow functions too). What it still has of those there
 * (`caller`, `arguments`) is `fixed`: a Proxy's traps must report them, or
 * Object.keys and a spread of the Proxy throw.
 */
export function callableTarget(): { target: any; fixed: PropertyKey[] } {
  const target: any = function () {}.bind(null);
  const fixed = Reflect.ownKeys(target).filter(function (k) { return !Reflect.getOwnPropertyDescriptor(target, k)!.configurable; });
  return { target: target, fixed: fixed };
}
export function withFixed(keys: Array<string | symbol>, fixed: PropertyKey[]): Array<string | symbol> {
  return keys.concat(fixed.filter(function (k) { return keys.indexOf(k as string) === -1; }) as string[]);
}

/** The module behind a lazy finder's proxy when this Discord has it; any other value as it is. */
export function behindLazy(value: any): any {
  const target = typeof value === "function" ? lazyTargets.get(value) : undefined;
  const real = target ? target() : undefined;
  return real != null ? real : value;
}

// What we know of the module at a position.
const UNSEEN = 0;
const SEEN = 1;
const BROKEN = 2;
/** "Nothing for a filter here". */
const NOTHING: any = typeof Symbol === "function" ? Symbol("fushicho.vendetta.nothing") : { nothing: true };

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

/** True when ids are already in ascending order (Metro bundles define them that way). */
function inOrder(ids: unknown[]): boolean {
  for (let i = 1; i < ids.length; i++) if (compareIds(ids[i - 1], ids[i]) > 0) return false;
  return true;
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

/** The ES-module default a filter should see first, or NOTHING. */
function defaultOf(exports: any): any {
  let def: any;
  try {
    def = exports.__esModule ? exports.default : undefined;
  } catch (_) {
    def = undefined;
  }
  return def != null && usableExport(def) ? def : NOTHING;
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
    const n = props.length;
    const p0 = props[0];
    // One prop is by far the most common call: no loop for it.
    return keyed(n === 1 ? function (m: any) {
      return m != null && m[p0] !== undefined;
    } : function (m: any) {
      if (!n || m == null) return false;
      for (let i = 0; i < n; i++) if (m[props[i]] === undefined) return false;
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
  /**
   * A Flux store by its name: `getName()` gives it and it has the
   * `_dispatchToken` every store registered with Discord's dispatcher has,
   * so another module that merely has a `getName()` isn't taken for it.
   */
  byStoreName: function (name: string): VdFilter {
    return keyed(function (m: any) {
      return read(m, "_dispatchToken") !== undefined && storeNamed(m, name);
    }, keyOf("store", [name]));
  },
};

function storeNamed(m: any, name: string): boolean {
  const getName = read(m, "getName");
  return typeof getName === "function" && getName.length === 0 && getName.call(m) === name;
}

/**
 * `getName()` alone, without the store shape: used only when no store with
 * `_dispatchToken` has the name (findStore), in case this Discord's stores
 * keep their dispatch token under another name.
 */
export function looseStoreFilter(name: string): VdFilter {
  return keyed(function (m: any) { return storeNamed(m, name); }, keyOf("storeByName", [name]));
}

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
  /** "12 finds, 10 from the cache, 1 full search, 3 modules initialised, 4.2 ms" for the work since `since`. */
  describe(since?: EagerStats): string;
  /** True while a finder loads a module Discord hasn't needed yet. */
  loading(): boolean;
  /** Writes pending cache changes now (tests). */
  flushCache(): void;
  /**
   * A Flux store by name (byStoreName). When no module has the store shape,
   * a module whose getName() gives the name is used, and the log says so
   * once per name.
   */
  findStore(name: string): any;
  /**
   * For an asset name the registry doesn't have yet: loads asset modules
   * Discord hasn't loaded, one at a time, until `found()` says the name is
   * registered. Asset modules are told apart by their dependency list (one
   * entry: a module with `registerAsset`), so no other module is loaded.
   * The answer is cached as "asset:<name>" (the module's id, or "none").
   * Forced loading follows the same rule as the finders.
   */
  loadAsset(name: string, found: () => boolean): boolean;
}

function isId(v: unknown): v is CacheId {
  return typeof v === "number" || typeof v === "string";
}

/** A cache entry as this file writes them, or null for anything else (a damaged or hand-edited file). */
function cleanEntry(e: any): CacheEntry | null {
  if (e == null || typeof e !== "object" || Array.isArray(e)) return null;
  if (hasOwn(e, "id")) return isId(e.id) ? { id: e.id } : null;
  if (hasOwn(e, "none")) return typeof e.none === "number" && e.none >= 0 ? { none: e.none } : null;
  if (hasOwn(e, "ids")) {
    if (!Array.isArray(e.ids) || typeof e.count !== "number") return null;
    for (let i = 0; i < e.ids.length; i++) if (!isId(e.ids[i])) return null;
    return { ids: e.ids.slice(), count: e.count };
  }
  return null;
}

function sameEntry(a: any, b: any): boolean {
  if ("id" in b) return "id" in a && a.id === b.id;
  if ("none" in b) return "none" in a && a.none === b.none;
  if (!("ids" in a) || a.count !== b.count || a.ids.length !== b.ids.length) return false;
  for (let i = 0; i < b.ids.length; i++) if (a.ids[i] !== b.ids[i]) return false;
  return true;
}

/** The start of a filter's source, for the log. */
function shortSource(fn: unknown): string {
  let src = "";
  try {
    src = String(fn).replace(/\s+/g, " ");
  } catch (_) {
    src = "?";
  }
  return src.length > 80 ? src.slice(0, 77) + "..." : src;
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

export function createEager(defined: MetroDefined, log: Logger, discordVersion: string, store: CacheStore | null, canForce?: () => boolean, discordBundle?: string | null): Eager {
  // Only a non-empty string identifies the bundle; anything else means "unknown".
  const bundle: string | undefined = typeof discordBundle === "string" && discordBundle ? discordBundle : undefined;
  // ---- positions: ids sorted once per module count, and what we know of each module
  let sorted: unknown[] = [];
  let sortedFor = -1;
  let position = new Map<unknown, number>(); // id -> position in `sorted`
  let state: number[] = []; // UNSEEN / SEEN / BROKEN
  let seenExports: any[] = []; // the exports object `first` and `second` were worked out from
  let first: any[] = []; // what a filter sees first: the ES default, or the module, or NOTHING
  let second: any[] = []; // what it sees next: the module (when `first` is its default), or NOTHING
  const failedIds = new Set<unknown>(); // kept across re-sorts: Metro never runs a factory twice
  let passedOver: CacheId[] = []; // not broken, and never loaded early (passOverTwin)
  let loadedSeen = false; // every module Discord loaded was looked at since the last sort
  let loadingNow = 0; // > 0 while a module is loaded early

  const stats: EagerStats = { finds: 0, walks: 0, cacheHits: 0, cacheMisses: 0, initialised: 0, failed: 0, unforced: 0, tested: 0, ms: 0, initMs: 0 };
  let msExact = 0;
  let initMsExact = 0;

  let cache: CacheData = { v: CACHE_FORMAT, discord: discordVersion, bundle: bundle, keys: Object.create(null) };
  let lastText: string | null = null; // the file's text as read or last written
  const used = new Set<string>(); // keys looked up or written this session
  let dirty = false;

  function order(): unknown[] {
    const ids = defined.ids();
    if (ids.length !== sortedFor) {
      sorted = inOrder(ids) ? ids.slice() : ids.slice().sort(compareIds);
      sortedFor = ids.length;
      const n = sorted.length;
      position = new Map();
      loadedSeen = false;
      passedOver = [];
      state = new Array(n);
      seenExports = new Array(n);
      first = new Array(n);
      second = new Array(n);
      for (let i = 0; i < n; i++) {
        position.set(sorted[i], i);
        state[i] = failedIds.has(sorted[i]) ? BROKEN : UNSEEN;
      }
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

  /**
   * The module at i is React's renderer. Discord's bundle has a second build
   * of it next to it (one is for profiling, after the module that says which
   * is used), and loading that too would take over the touch events: passed
   * over, unless Discord loads it itself.
   */
  function passOverTwin(i: number): void {
    const flags = i > 0 && defined.initialised(sorted[i - 1]) ? read(defined.exportsOf(sorted[i - 1]), "default") : undefined;
    const twin = read(flags, "reactProfilingEnabled") !== undefined ? i + 1 : i - 1;
    if (state[twin] !== UNSEEN || defined.initialised(sorted[twin])) return;
    state[twin] = BROKEN;
    passedOver.push(sorted[twin] as CacheId);
  }

  function classify(i: number, exports: any): void {
    state[i] = SEEN;
    seenExports[i] = exports;
    if (!usableExport(exports)) {
      first[i] = NOTHING;
      second[i] = NOTHING;
      return;
    }
    if (typeof read(exports, "findHostInstance_DEPRECATED") === "function") passOverTwin(i);
    const def = defaultOf(exports);
    if (def === NOTHING) {
      first[i] = exports;
      second[i] = NOTHING;
    } else {
      first[i] = def;
      second[i] = exports;
    }
  }

  /**
   * Makes sure the module at position i is worked out; false when it can't
   * be looked at (broken, or not initialised and not forcing).
   */
  function prepare(i: number, force: boolean): boolean {
    const st = state[i];
    const id = sorted[i];
    if (st === BROKEN) {
      // Failed to load early in an earlier start: usable if Discord loaded it since.
      if (!defined.initialised(id)) return false;
      classify(i, defined.exportsOf(id));
      return true;
    }
    if (st === SEEN) {
      // An initialised module stays initialised; only a replaced exports object needs a new look.
      const e = defined.exportsOf(id);
      if (e !== seenExports[i]) classify(i, e);
      return true;
    }
    if (defined.initialised(id)) {
      classify(i, defined.exportsOf(id));
      return true;
    }
    if (!force) return false;
    const t0 = clock();
    loadingNow++;
    let r: { ok: boolean; exports: any };
    try {
      r = defined.load(id);
    } finally {
      loadingNow--;
    }
    initMsExact += clock() - t0;
    if (!r.ok) {
      state[i] = BROKEN;
      failedIds.add(id);
      stats.failed++;
      noteBroken(id);
      return false;
    }
    stats.initialised++;
    classify(i, r.exports);
    return true;
  }

  /**
   * Walks every position, calling `onHit(i, export)` for each match until it
   * returns true; with `onlyUnseen`, only modules not looked at yet. The loop is written out (no helper calls for
   * modules already looked at): it runs over every module on a miss.
   */
  function walk(filter: VdFilter, force: boolean, onHit: (i: number, value: any) => boolean, onlyUnseen?: boolean): void {
    const n = sorted.length;
    // What Discord loaded is looked at before a search loads anything: it decides what must not be (passOverTwin).
    if (force && !loadedSeen) {
      loadedSeen = true;
      for (let k = 0; k < n; k++) if (state[k] === UNSEEN && defined.initialised(sorted[k])) classify(k, defined.exportsOf(sorted[k]));
    }
    let tested = 0;
    for (let i = 0; i < n; i++) {
      if (state[i] === SEEN) {
        // The second pass of a find: modules already looked at were tested in the first.
        if (onlyUnseen) continue;
        const e = defined.exportsOf(sorted[i]);
        if (e !== seenExports[i]) classify(i, e);
      } else if (!prepare(i, force)) {
        continue;
      }
      const a = first[i];
      if (a === NOTHING) continue;
      tested++;
      let hit: any = NOTHING;
      try {
        if (filter(a)) hit = a;
      } catch (_) {
        /* a filter that throws doesn't match */
      }
      if (hit === NOTHING) {
        const b = second[i];
        if (b !== NOTHING) {
          try {
            if (filter(b)) hit = b;
          } catch (_) {
            /* no match */
          }
        }
      }
      if (hit !== NOTHING && onHit(i, hit)) break;
    }
    stats.tested += tested;
  }

  /** The export at position i the filter matches (default first), or NOTHING. */
  function testAt(filter: VdFilter, i: number): any {
    const a = first[i];
    if (a === NOTHING) return NOTHING;
    stats.tested++;
    if (safeTest(filter, a)) return a;
    const b = second[i];
    if (b !== NOTHING && safeTest(filter, b)) return b;
    return NOTHING;
  }

  // ---- quiet ticks: save the cache file and log the summary once finds stop
  let ticking = false;
  let ticks = 0;
  let busy = false;
  let summaryBase: EagerStats | null = null;
  let laterSummaries = 0;

  function noteWork(): void {
    busy = true;
    if (ticking) return;
    ticking = true;
    ticks = 0;
    try {
      later(tick, TICK_MS);
    } catch (_) {
      ticking = false;
    }
  }

  function tick(): void {
    ticks++;
    if (busy && ticks < SAVE_MAX_TICKS) {
      busy = false;
      try {
        later(tick, TICK_MS);
        return;
      } catch (_) {
        /* settle now */
      }
    }
    busy = false;
    ticking = false;
    flush();
    logSummary();
  }

  function logSummary(): void {
    const now = snapshot();
    const base = summaryBase;
    if (base && now.finds === base.finds) return;
    summaryBase = now;
    if (base) {
      if ((now.walks === base.walks && now.initialised === base.initialised) || laterSummaries >= MAX_LATER_SUMMARIES) return;
      laterSummaries++;
    }
    log.info("vendetta finders " + (base ? "since then" : "this start") + ": " + describe(base || undefined) +
      "; module cache " + Object.keys(cache.keys).length + " entries");
  }

  // ---- the cache file
  function remember(key: string | undefined, entry: CacheEntry): void {
    if (!key) return;
    used.add(key);
    const old = hasOwn(cache.keys, key) ? cache.keys[key] : undefined;
    if (old && sameEntry(old, entry)) return;
    cache.keys[key] = entry;
    dirty = true;
  }

  function cacheText(): string {
    const keys = Object.keys(cache.keys);
    if (keys.length > CACHE_MAX_KEYS) {
      const kept = Object.create(null);
      for (let i = 0; i < keys.length; i++) if (used.has(keys[i])) kept[keys[i]] = cache.keys[keys[i]];
      cache = { v: CACHE_FORMAT, discord: discordVersion, bundle: cache.bundle, modules: cache.modules, keys: kept, broken: cache.broken };
      log.info("vendetta: module cache had " + keys.length + " entries; kept the " + Object.keys(kept).length + " used this start");
    }
    return JSON.stringify(cache);
  }

  function flush(): void {
    if (!store || !dirty) return;
    dirty = false;
    try {
      if (cache.modules === undefined) cache.modules = order().length;
      const text = cacheText();
      if (text === lastText) return;
      lastText = text;
      store.save(text);
    } catch (e) {
      log.warn("vendetta: saving the module cache failed:", e);
    }
  }

  function describe(since?: EagerStats): string {
    const b: EagerStats = since || { finds: 0, walks: 0, cacheHits: 0, cacheMisses: 0, initialised: 0, failed: 0, unforced: 0, tested: 0, ms: 0, initMs: 0 };
    const finds = stats.finds - b.finds;
    const walks = stats.walks - b.walks;
    const inits = stats.initialised - b.initialised;
    return finds + (finds === 1 ? " find, " : " finds, ") + (stats.cacheHits - b.cacheHits) + " from the cache, " +
      walks + (walks === 1 ? " full search, " : " full searches, ") +
      inits + (inits === 1 ? " module" : " modules") + " initialised, " + round(msExact - b.ms) + " ms" +
      (inits ? " (" + round(initMsExact - b.initMs) + " ms of it initialising)" : "") +
      (stats.failed - b.failed ? ", " + (stats.failed - b.failed) + " failed to load early" : "");
  }

  function timed<T>(t0: number, value: T): T {
    msExact += clock() - t0;
    return value;
  }

  // ---- finders
  function find(filter: VdFilter): any {
    if (typeof filter !== "function") throw new TypeError("find needs a filter function");
    const t0 = clock();
    stats.finds++;
    noteWork();
    const force = forcing();
    const key = typeof filter.vdKey === "string" ? filter.vdKey : undefined;
    const ids = order();
    if (key && hasOwn(cache.keys, key)) {
      used.add(key);
      const c: any = cache.keys[key];
      if (typeof c.none === "number") {
        if (ids.length <= c.none && !lateMatch(filter, null)) {
          stats.cacheHits++;
          noteMiss(key, filter, "remembered from an earlier start");
          return timed(t0, undefined);
        }
      } else if (isId(c.id)) {
        // Only an id Metro was given: a damaged cache never makes us require an unknown module.
        const i = position.get(c.id);
        if (i !== undefined && prepare(i, force)) {
          const hit = testAt(filter, i);
          if (hit !== NOTHING) {
            stats.cacheHits++;
            return timed(t0, hit);
          }
        }
      }
      stats.cacheMisses++;
    }
    stats.walks++;
    let found: any = NOTHING;
    let at = -1;
    const hit = function (i: number, value: any): boolean {
      found = value;
      at = i;
      return true;
    };
    // First the modules Discord already loaded: what it uses now, found
    // without loading anything. Only on a miss are the others loaded early.
    walk(filter, false, hit);
    let inits = 0;
    if (found === NOTHING && force) {
      const before = stats.initialised;
      walk(filter, true, hit, true);
      inits = stats.initialised - before;
    }
    if (found !== NOTHING) {
      if (force) remember(key, { id: ids[at] as CacheId });
      return timed(t0, found);
    }
    if (force) remember(key, { none: ids.length });
    noteMiss(key, filter, force ? "searched all " + ids.length + " modules, " + inits + " loaded early for it" : "searched the " + loadedCount() + " modules Discord has loaded");
    return timed(t0, undefined);
  }

  // ---- modules that failed to load early: not loaded again in later starts
  /**
   * True when one of them matches after all: Discord loaded it since, which a
   * remembered miss or list (without `known`'s ids) can't know.
   */
  function lateMatch(filter: VdFilter, known: CacheId[] | null): boolean {
    const list = (cache.broken || []).concat(passedOver);
    for (let k = 0; k < list.length; k++) {
      const i = position.get(list[k]);
      if (i === undefined || !defined.initialised(list[k]) || (known && known.indexOf(list[k]) !== -1)) continue;
      if (prepare(i, false) && testAt(filter, i) !== NOTHING) return true;
    }
    return false;
  }
  function noteBroken(id: unknown): void {
    if (!isId(id)) return;
    const list = cache.broken || (cache.broken = []);
    if (list.length >= CACHE_MAX_BROKEN || list.indexOf(id) !== -1) return;
    list.push(id);
    dirty = true;
  }
  function adoptBroken(raw: unknown): number {
    if (!Array.isArray(raw)) return 0;
    const out: CacheId[] = [];
    for (let i = 0; i < raw.length && out.length < CACHE_MAX_BROKEN; i++) {
      const id = raw[i];
      if (!isId(id) || out.indexOf(id) !== -1) continue;
      const at = position.get(id);
      if (at === undefined) continue; // an id Metro wasn't given: never trusted
      out.push(id);
      failedIds.add(id);
      if (state[at] === UNSEEN) state[at] = BROKEN;
    }
    const mine = cache.broken || [];
    for (let i = 0; i < mine.length; i++) if (out.indexOf(mine[i]) === -1) out.push(mine[i]);
    cache.broken = out.length ? out : undefined;
    return out.length;
  }

  // ---- misses: a plugin that fails on "undefined" is explained by the line before it
  const missLogged = new Set<string>();
  function noteMiss(key: string | undefined, filter: VdFilter, how: string): void {
    const k = key || "(a filter without a name: " + shortSource(filter) + ")";
    if (missLogged.has(k) || missLogged.size >= MAX_MISS_LOGS) return;
    missLogged.add(k);
    log.info("vendetta: no module matches " + k + " (" + how + ")");
  }
  function loadedCount(): number {
    let c = 0;
    for (let i = 0; i < state.length; i++) if (state[i] === SEEN) c++;
    return c;
  }

  function findAll(filter: VdFilter): any[] {
    if (typeof filter !== "function") throw new TypeError("findAll needs a filter function");
    const t0 = clock();
    stats.finds++;
    noteWork();
    const force = forcing();
    const key = typeof filter.vdKey === "string" ? "all|" + filter.vdKey : undefined;
    const ids = order();
    if (key && hasOwn(cache.keys, key)) {
      used.add(key);
      const c: any = cache.keys[key];
      if (Array.isArray(c.ids) && c.count === ids.length) {
        const out: any[] = [];
        let stale = false;
        for (let k = 0; k < c.ids.length; k++) {
          const i = position.get(c.ids[k]);
          const hit = i !== undefined && prepare(i, force) ? testAt(filter, i) : NOTHING;
          if (hit === NOTHING) {
            stale = true;
            break;
          }
          out.push(hit);
        }
        if (!stale && !lateMatch(filter, c.ids)) {
          stats.cacheHits++;
          return timed(t0, out);
        }
      }
      stats.cacheMisses++;
    }
    stats.walks++;
    const out: any[] = [];
    const matched: CacheId[] = [];
    walk(filter, force, function (i, value) {
      out.push(value);
      matched.push(ids[i] as CacheId);
      return false;
    });
    if (force) remember(key, { ids: matched, count: ids.length });
    return timed(t0, out);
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
    const callable = callableTarget();
    const fixed = callable.fixed;
    const proxy: any = new Proxy(callable.target, {
      get: function (_t, p) { return Reflect.get(need(), p); },
      set: function (_t, p, v) { return Reflect.set(need(), p, v); },
      has: function (_t, p) { return Reflect.has(need(), p) || fixed.indexOf(p) !== -1; },
      deleteProperty: function (_t, p) { return Reflect.deleteProperty(need(), p); },
      ownKeys: function () { return withFixed(Reflect.ownKeys(need()), fixed); },
      getOwnPropertyDescriptor: function (t, p) {
        if (fixed.indexOf(p) !== -1) return Reflect.getOwnPropertyDescriptor(t, p);
        const d = Reflect.getOwnPropertyDescriptor(need(), p);
        if (d) d.configurable = true;
        return d;
      },
      defineProperty: function (_t, p, d) { return Reflect.defineProperty(need(), p, d); },
      getPrototypeOf: function () { return Reflect.getPrototypeOf(need()); },
      apply: function (_t, self, args) { return Reflect.apply(need(), self, args); },
      construct: function (_t, args, newTarget) { return Reflect.construct(need(), args, newTarget === proxy ? need() : newTarget); },
    });
    lazyTargets.set(proxy, target);
    return proxy;
  }

  // ---- asset modules (compat/ui.ts): loaded one by one until a name shows up
  const registryDeps = new Map<unknown, boolean>(); // dependency id -> "is an asset registry"
  let assetsWalkedFor = -1; // module count at which every asset module was loaded
  // Only a dependency Discord already loaded is looked at (its asset registry is loaded as soon as
  // it shows any icon): one it hasn't loaded is never loaded just to see what it is.
  function isRegistryDep(dep: unknown): boolean {
    const known = registryDeps.get(dep);
    if (known !== undefined) return known;
    if (!defined.initialised(dep)) return false; // not decided: looked at again next time
    let yes = false;
    try {
      const e = defined.exportsOf(dep);
      yes = e != null && typeof e.registerAsset === "function";
    } catch (_) {
      yes = false;
    }
    registryDeps.set(dep, yes);
    return yes;
  }

  function loadAsset(name: string, found: () => boolean): boolean {
    const singles = defined.singleDeps ? defined.singleDeps() : null;
    if (!singles || !singles.size) return false;
    const t0 = clock();
    stats.finds++;
    noteWork();
    const force = forcing();
    const ids = order();
    const key = "asset:" + name;
    if (hasOwn(cache.keys, key)) {
      used.add(key);
      const c: any = cache.keys[key];
      if (typeof c.none === "number") {
        if (ids.length <= c.none) {
          stats.cacheHits++;
          return timed(t0, false);
        }
      } else if (isId(c.id)) {
        const i = position.get(c.id);
        if (i !== undefined && singles.has(c.id) && prepare(i, force) && found()) {
          stats.cacheHits++;
          return timed(t0, true);
        }
      }
      stats.cacheMisses++;
    }
    if (!force) return timed(t0, false);
    if (assetsWalkedFor === ids.length) {
      // Every asset module is loaded already: the name isn't there.
      remember(key, { none: ids.length });
      return timed(t0, false);
    }
    stats.walks++;
    let hitId: unknown = undefined;
    singles.forEach(function (dep, id) {
      if (hitId !== undefined) return;
      const i = position.get(id);
      if (i === undefined || state[i] === SEEN || state[i] === BROKEN) return;
      if (defined.initialised(id)) {
        classify(i, defined.exportsOf(id));
        return;
      }
      if (!isRegistryDep(dep)) return;
      if (!prepare(i, true)) return;
      let ok = false;
      try {
        ok = found();
      } catch (_) {
        ok = false;
      }
      if (ok) hitId = id;
    });
    if (hitId !== undefined) {
      remember(key, { id: hitId as CacheId });
      return timed(t0, true);
    }
    // A miss is remembered only once an asset registry was seen: without one nothing was searched.
    let sawRegistry = false;
    registryDeps.forEach(function (yes) { if (yes) sawRegistry = true; });
    if (sawRegistry) {
      assetsWalkedFor = ids.length;
      remember(key, { none: ids.length });
    }
    return timed(t0, false);
  }

  // ---- the read-only module table: key text -> id, built once per module count
  let names: string[] = [];
  let byText = new Map<string, unknown>();
  let namesFor = -1;
  function nameTable(): Map<string, unknown> {
    const ids = defined.ids();
    if (ids.length !== namesFor) {
      namesFor = ids.length;
      byText = new Map();
      names = [];
      for (let i = 0; i < ids.length; i++) {
        const s = String(ids[i]);
        if (!byText.has(s)) {
          byText.set(s, ids[i]);
          names.push(s);
        }
      }
    }
    return byText;
  }

  function moduleEntry(p: string): any {
    const table = nameTable();
    if (!table.has(p)) return undefined;
    const id = table.get(p);
    const init = defined.initialised(id);
    return { isInitialized: init, publicModule: { exports: init ? defined.exportsOf(id) : undefined } };
  }

  const modules: any = typeof Proxy === "function" ? new Proxy(Object.create(null), {
    get: function (_t, p) {
      if (typeof p !== "string") return undefined;
      return moduleEntry(p);
    },
    has: function (_t, p) {
      return typeof p === "string" && nameTable().has(p);
    },
    ownKeys: function () {
      nameTable();
      return names.slice();
    },
    getOwnPropertyDescriptor: function (_t, p) {
      if (typeof p !== "string" || !nameTable().has(p)) return undefined;
      return { configurable: true, enumerable: true, writable: false, value: moduleEntry(p) };
    },
    set: function () { return false; },
    defineProperty: function () { return false; },
    deleteProperty: function () { return false; },
  }) : Object.create(null);

  // ---- reading the cache file
  function startNew(count: number, why: string | null): void {
    cache.modules = count;
    if (why) {
      dirty = true; // replace the file
      log.info("vendetta: " + why + "; starting a new one");
    }
  }

  function adopt(raw: any): void {
    const count = order().length;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch (_) {
        startNew(count, "the module cache file is damaged");
        return;
      }
    }
    if (raw == null) {
      startNew(count, null);
      return;
    }
    if (typeof raw !== "object" || raw.v !== CACHE_FORMAT || raw.discord !== discordVersion || !raw.keys || typeof raw.keys !== "object") {
      startNew(count, "module cache is for another Discord version or format");
      return;
    }
    // An over-the-air update changes Discord's JavaScript without changing its
    // version. With no key this start (an older loader, or the loader couldn't
    // tell), the file is used as it is.
    if (bundle !== undefined && raw.bundle !== bundle) {
      startNew(count, typeof raw.bundle === "string"
        ? "module cache is for another Discord JavaScript bundle (" + raw.bundle + ", now " + bundle + "; an over-the-air update)"
        : "module cache has no Discord bundle key (made by an older Fushicho)");
      return;
    }
    if (typeof raw.modules === "number" && raw.modules !== count) {
      startNew(count, "module cache was made for " + raw.modules + " modules and Discord now has " + count);
      return;
    }
    const keys = Object.create(null);
    let dropped = 0;
    const rawKeys = Object.keys(raw.keys);
    for (let i = 0; i < rawKeys.length; i++) {
      const e = cleanEntry(raw.keys[rawKeys[i]]);
      if (e) keys[rawKeys[i]] = e;
      else dropped++;
    }
    // Anything found before the file was read is newer: it wins.
    const mine = Object.keys(cache.keys);
    for (let i = 0; i < mine.length; i++) keys[mine[i]] = cache.keys[mine[i]];
    const mineBroken = cache.broken;
    // Without a key this start, the file's own key is kept, so saving doesn't drop it.
    const keptBundle = bundle !== undefined ? bundle : typeof raw.bundle === "string" ? raw.bundle : undefined;
    cache = { v: CACHE_FORMAT, discord: discordVersion, bundle: keptBundle, modules: count, keys: keys, broken: mineBroken };
    const broken = adoptBroken(raw.broken);
    if (dropped || mine.length || (mineBroken && mineBroken.length) || typeof raw.modules !== "number") dirty = true;
    else lastText = JSON.stringify(cache);
    log.info("vendetta: module cache loaded (" + Object.keys(keys).length + " entries" + (dropped ? ", " + dropped + " damaged ones dropped" : "") +
      (broken ? "; " + broken + (broken === 1 ? " module" : " modules") + " that failed to load early are skipped" : "") + ")");
  }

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
      let reading: Promise<unknown>;
      try {
        reading = Promise.resolve(s.load());
      } catch (e) {
        reading = Promise.reject(e);
      }
      reading.then(function (raw: any) {
        try {
          adopt(raw);
        } catch (e) {
          log.warn("vendetta: the module cache could not be used:", e);
        }
        finish();
      }, function (e: unknown) {
        log.warn("vendetta: reading the module cache failed:", e);
        finish();
      });
    });
    return loading;
  }

  function snapshot(): EagerStats {
    return {
      finds: stats.finds, walks: stats.walks, cacheHits: stats.cacheHits, cacheMisses: stats.cacheMisses,
      initialised: stats.initialised, failed: stats.failed, unforced: stats.unforced, tested: stats.tested,
      ms: round(msExact), initMs: round(initMsExact),
    };
  }

  const looseLogged: Record<string, true> = Object.create(null);
  function findStore(name: string): any {
    const strict = find(vdFilters.byStoreName(name));
    if (strict !== undefined) return strict;
    const loose = find(looseStoreFilter(name));
    if (loose !== undefined && !looseLogged[name]) {
      looseLogged[name] = true;
      log.warn("vendetta: no Flux store (with _dispatchToken) is named " + JSON.stringify(name) +
        "; using a module whose getName() gives that name (Discord's store shape may have changed)");
    }
    return loose;
  }

  return {
    filters: vdFilters,
    find: find,
    findStore: findStore,
    findAll: findAll,
    lazy: lazy,
    modules: modules,
    ready: ready,
    stats: snapshot,
    describe: describe,
    flushCache: flush,
    loading: function () { return loadingNow > 0; },
    loadAsset: loadAsset,
  };
}
