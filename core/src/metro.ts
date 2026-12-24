import { G } from "./env";
import type { Logger } from "./logger";
import { noop, type Cancel } from "./util";

/**
 * Watches Metro, the module system inside Discord's bundle.
 *
 * Metro's runtime (metro-runtime/src/polyfills/require.js) publishes its
 * functions as globals before any module is defined:
 *   global[`${__METRO_GLOBAL_PREFIX__}__d`] = define      (all versions)
 *   global.__r = metroRequire                             (metro <= 0.87)
 *   global[`${__METRO_GLOBAL_PREFIX__}__r`] = metroRequire (metro >= 0.88)
 * The bundle's prelude sets `var __METRO_GLOBAL_PREFIX__ = ''` first.
 *
 * We run before the bundle, so we turn those globals into accessors: every
 * `define` gets a wrapped factory that reports the module's exports once it
 * initialised. Modules in lazily loaded segments (`__registerSegment`,
 * `nativeRequire`) are defined through the same global `__d`, so they are
 * covered too. We never change what Metro does with a module.
 */

/**
 * A search for a module. `filterKey` lets a found module be remembered. The
 * hints are for speed only: a value of another type than `only`, or without
 * the property `needs`, is skipped without calling the filter (which would
 * have said no), and every module Discord loads is offered to every wait.
 */
export type Filter = ((exports: any) => boolean) & { filterKey?: string; needs?: string; only?: "function" | "object" };

/** Adds the hints of [Filter] to a filter. */
export function hinted(hints: { needs?: string; only?: "function" | "object" }, filter: (exports: any) => boolean): Filter {
  const f = filter as Filter;
  if (hints.needs !== undefined) f.needs = hints.needs;
  if (hints.only !== undefined) f.only = hints.only;
  return f;
}

interface ModuleObject {
  exports: any;
  id?: unknown;
}

interface Match {
  value: any;
  parent: any;
}

interface Waiter {
  filter: Filter;
  // The filter's hints, checked in notify's loop without a call.
  needs: string | undefined;
  only: string | undefined;
  callback: (value: any) => void;
  once: boolean;
  done: boolean;
}

const MARK = "__fushichoWrapped";

/** A millisecond clock with sub-millisecond resolution when the host has one. */
export function clock(): number {
  try {
    if (typeof G.nativePerformanceNow === "function") return G.nativePerformanceNow();
    const p = G.performance;
    if (p && typeof p.now === "function") return p.now();
  } catch (_) {
    /* fall back to Date */
  }
  return Date.now();
}

function markOurs(fn: any): any {
  try {
    Object.defineProperty(fn, MARK, { value: true });
  } catch (_) {
    /* a frozen function can't be marked; harmless */
  }
  return fn;
}

function isOurs(fn: any): boolean {
  try {
    return !!(fn && fn[MARK]);
  } catch (_) {
    return false;
  }
}

/** True when a filter's hints rule `value` out. Throws when reading the property does. */
function skips(needs: string | undefined, only: string | undefined, value: any): boolean {
  return (only !== undefined && typeof value !== only) || (needs !== undefined && value[needs] === undefined);
}

// How many filter calls ran (startupTimings reports it).
let filterCalls = 0;

function safeTest(filter: Filter, value: any): boolean {
  try {
    if (skips(filter.needs, filter.only, value)) return false;
    filterCalls++;
    return !!filter(value);
  } catch (_) {
    return false;
  }
}

const NO_SUCH_EXPORT = "__fushicho_no_such_export__";
// The catch-all objects met so far (Discord has a few). Only those are remembered: remembering
// every module's exports cost more at start than checking them.
const MAX_CATCH_ALLS = 32;
const catchAlls: object[] = [];

/**
 * True for objects that claim to have any property, such as React Native's
 * bridgeless NativeModules proxy: they would match every byProps filter, and
 * writing to them throws ("Tried to insert a NativeModule into the bridge's
 * NativeModule proxy"). Such an object is asked only once, since asking it can
 * be slow or have side effects.
 */
export function isCatchAll(value: any): boolean {
  if (value == null || (typeof value !== "object" && typeof value !== "function")) return false;
  if (catchAlls.length && catchAlls.indexOf(value) !== -1) return true;
  let result: boolean;
  try {
    result = NO_SUCH_EXPORT in value || value[NO_SUCH_EXPORT] !== undefined;
  } catch (_) {
    result = true;
  }
  if (result && catchAlls.length < MAX_CATCH_ALLS) catchAlls.push(value);
  return result;
}

/** False for exports no filter is asked about: nothing, or an object that would match almost every filter. */
function isSearchable(value: any): boolean {
  return value != null && value !== G && !isCatchAll(value);
}

/** The default export of an ES module, or undefined when there is none to search. */
function searchableDefault(exports: any): any {
  let def: any;
  try {
    def = (typeof exports === "object" || typeof exports === "function") && exports.__esModule ? exports.default : undefined;
  } catch (_) {
    def = undefined;
  }
  return isSearchable(def) ? def : undefined;
}

/** The export that matched: the module's exports, or its ES-module default. */
function matchExports(filter: Filter, exports: any): Match | undefined {
  if (exports == null || exports === G) return undefined;
  // Most modules fail the filter, so whether the exports may be searched at all is asked last.
  if (safeTest(filter, exports) && !isCatchAll(exports)) return { value: exports, parent: exports };
  let def: any;
  try {
    def = (typeof exports === "object" || typeof exports === "function") && exports.__esModule ? exports.default : undefined;
  } catch (_) {
    return undefined;
  }
  if (def == null || def === G || !safeTest(filter, def) || isCatchAll(def) || isCatchAll(exports)) return undefined;
  return { value: def, parent: exports };
}

function readExports(mod: ModuleObject): any {
  try {
    return mod.exports;
  } catch (_) {
    return undefined;
  }
}

export interface Metro {
  filters: {
    byProps(...props: string[]): Filter;
    byName(name: string): Filter;
    byStoreName(name: string): Filter;
  };
  find(filter: Filter): any;
  findAll(filter: Filter): any[];
  findModule(filter: Filter): any;
  findByProps(...props: string[]): any;
  findByName(name: string): any;
  findByStoreName(name: string): any;
  waitFor(filter: Filter, callback: (value: any) => void): Cancel;
  onEach(filter: Filter, callback: (value: any) => void): Cancel;
  /**
   * Discord's modules call `fileFinishedImporting("modules/.../File.tsx")` with
   * their source path when they finish loading. These find a module by that
   * path, which survives minification and renamed functions.
   */
  findByPath(path: string): any;
  waitForPath(path: string, callback: (exports: any) => void): Cancel;
  /** Source paths reported so far (modules that finished loading) for which `test` is true. */
  pathsMatching(test: (path: string) => boolean): string[];
  readonly moduleCount: number;
  /** How many modules reported their source path. */
  readonly pathCount: number;
}

/** What startupTimings reads: Fushicho's own cost and when Discord's bundle started. */
export interface MetroStats {
  /** Modules whose init Fushicho saw. */
  modules: number;
  /** Milliseconds spent in Fushicho's work after each module's init: callbacks as measured, the rest estimated from a sample. */
  ms: number;
  filterCalls: number;
  /** Date.now() of the first `__d` (the bundle began defining modules), or null. */
  firstDefineAt: number | null;
  /** Date.now() when the first global `__r` returned (the bundle's main module ran), or null. */
  firstRequireDoneAt: number | null;
}

/**
 * What the Vendetta compatibility layer (compat/eager.ts) needs: every module
 * id Metro was given (also ones not initialised yet) and a way to initialise
 * one on demand. Fushicho's own API never initialises modules itself.
 */
export interface MetroDefined {
  /** Ids passed to `__d`, in the order they were defined (first definition only). */
  ids(): unknown[];
  /** True once the module's factory ran (and returned) under Fushicho's eyes. */
  initialised(id: unknown): boolean;
  /** The exports of an initialised module, else undefined. */
  exportsOf(id: unknown): any;
  /**
   * Initialises a module through Metro's own require, with React Native's
   * global error handler muted for the call. `ok` is false when the factory
   * threw (Metro keeps that error; the module is never run again), when
   * Metro's guarded require swallowed the error, when the module's factory
   * was never seen by Fushicho, or when Metro's require was never seen.
   */
  load(id: unknown): { ok: boolean; exports: any };
  /** True while a module's factory is running (a module is being initialised). */
  busy?(): boolean;
  /**
   * Modules whose dependency list has exactly one entry, with that entry:
   * React Native's asset modules look like this (they only call the asset
   * registry). Kept only for such modules, so it stays small.
   */
  singleDeps?(): Map<unknown, unknown>;
}

export interface MetroInternals {
  api: Metro;
  defined: MetroDefined;
  stats(): MetroStats;
  /**
   * Calls fn(id, error, forced) when a module's factory throws during init.
   * `forced` is true when Fushicho loaded the module early (a Vendetta
   * plugin's finder), not Discord. The error keeps propagating to Metro
   * unchanged. Returns a function that stops it.
   */
  onModuleError(fn: (id: unknown, error: unknown, forced: boolean) => void): Cancel;
  /** True if Metro's globals existed before the core loaded. */
  bundleRanBefore: boolean;
  /** Called after the first call of the global `__r` returned (or threw). */
  setGlobalRequireListener(fn: () => void): void;
  /**
   * Looks for Metro's globals as they are now, for when the `__r` call was
   * not seen (Hermes + a non-empty `__METRO_GLOBAL_PREFIX__` + metro >= 0.88).
   * Hooks a prefix it finds (later defines and global requires are seen) and
   * returns true when Metro's runtime is there, i.e. Discord's bundle ran.
   */
  probe(): boolean;
  /**
   * True when `value` is the exports (or the default export) of a module that
   * has been initialised. Built the first time it is asked (one pass over the
   * initialised modules), then kept up to date; costs nothing before that.
   */
  isModuleExports(value: unknown): boolean;
}

export function createMetro(log: Logger): MetroInternals {
  const modules = new Map<unknown, ModuleObject>(); // id -> module object, in init order
  let waiters: Waiter[] = [];
  const cache = new Map<string, unknown>(); // filterKey -> module id
  // filterKey -> when it was last searched for in vain, and how many modules there were. A plugin
  // may search for something Discord no longer has on every render, and each search passes over
  // every module. Forgotten after MISS_MS, since an export can get its value after its module ran.
  const MISS_MS = 1000;
  const MAX_MISSES = 200;
  const misses = new Map<string, { at: number; modules: number; run: number }>();
  // Counts runs of code that searched in vain (each ends with the promise jobs after it). A wait asks
  // once, so it only trusts a miss of its own run: many plugins wait for the same module at start.
  let run = 0;
  let runEnds = false;
  function endRun(): void {
    run++;
    runEnds = false;
  }
  let globalRequireListener: (() => void) | null = null;
  // Source paths, from Discord's fileFinishedImporting(path) calls.
  let initialising: unknown[] = []; // ids of the module factories running now, innermost last
  const pendingPath = new Map<unknown, string>(); // id -> path, until the factory returns
  const pathIds = new Map<string, unknown>(); // path -> id
  let pathWaiters: { path: string; callback: (exports: any) => void; done: boolean }[] = [];
  let importTrackerHooked = false;
  // startupTimings: Fushicho's own cost per module and the bundle's first calls.
  // Reading the clock is a call into native code, so only every COST_SAMPLE-th
  // module is timed; callbacks (few, and some do real work) are always timed.
  const COST_SAMPLE = 8;
  let sampledMs = 0;
  let callbackMs = 0;
  let initsSeen = 0;
  let firstDefineAt: number | null = null;
  let firstRequireDoneAt: number | null = null;
  let moduleErrorListeners: Array<(id: unknown, error: unknown, forced: boolean) => void> = [];
  let forcedDepth = 0; // > 0 while loadModule forces a module (and its dependencies)
  // Every defined module id (compat/eager.ts), and Metro's own require.
  const definedSeen = new Set<unknown>(); // in the order they were defined
  let definedIds: unknown[] = []; // the same as an array, made when asked
  const singleDeps = new Map<unknown, unknown>(); // id -> its one dependency (asset modules, compat/ui.ts)
  let rawRequire: Function | null = null;

  function notify(mod: ModuleObject): void {
    // This runs for every module Discord loads (thousands at start), so what
    // doesn't depend on the filter is done once, outside the loop.
    const list = waiters; // never changed in place: adding and removing make a new array
    const count = list.length;
    if (!count) return;
    const exports = readExports(mod);
    if (!isSearchable(exports)) return;
    const def = searchableDefault(exports);
    const kind = typeof exports;
    const defKind = typeof def;
    for (let i = 0; i < count; i++) {
      const w = list[i];
      if (w.done) continue;
      const needs = w.needs;
      const only = w.only;
      // The same as skips(), written out: this line runs waits x modules times.
      let maybe: boolean;
      let maybeDef: boolean;
      try {
        maybe = (only === undefined || kind === only) && (needs === undefined || exports[needs] !== undefined);
      } catch (_) {
        maybe = false;
      }
      try {
        maybeDef = def !== undefined && (only === undefined || defKind === only) && (needs === undefined || def[needs] !== undefined);
      } catch (_) {
        maybeDef = false;
      }
      if (!maybe && !maybeDef) continue;
      let value: any;
      if (maybe && safeTest(w.filter, exports)) value = exports;
      else if (maybeDef && safeTest(w.filter, def)) value = def;
      else continue;
      if (w.once) {
        w.done = true;
        waiters = waiters.filter(function (x) { return x !== w; });
      }
      const started = clock();
      try {
        w.callback(value);
      } catch (e) {
        log.error("a module callback failed:", e);
      }
      callbackMs += clock() - started;
    }
  }

  // Module exports (and default exports), for isModuleExports. Asked rarely
  // (when something is patched), so modules only queue up until the next ask.
  const exportSet = new WeakSet<object>();
  let notRemembered: ModuleObject[] = [];
  function rememberExports(mod: ModuleObject): void {
    const set = exportSet;
    try {
      const e = readExports(mod);
      if (e == null || (typeof e !== "object" && typeof e !== "function")) return;
      set.add(e);
      const d = e.default;
      if (d != null && (typeof d === "object" || typeof d === "function")) set.add(d);
    } catch (_) {
      /* a module with odd exports is simply not remembered */
    }
  }
  function isModuleExports(value: unknown): boolean {
    if (value == null || (typeof value !== "object" && typeof value !== "function")) return false;
    if (notRemembered.length) {
      const queue = notRemembered;
      notRemembered = [];
      queue.forEach(rememberExports);
    }
    return exportSet.has(value as object);
  }

  function onModuleInitialised(id: unknown, mod: ModuleObject): void {
    if (!mod || typeof mod !== "object") return;
    const key = id === undefined ? mod.id : id;
    modules.set(key, mod);
    notRemembered.push(mod);
    if (!importTrackerHooked) hookImportTracker(mod);
    const path = pendingPath.get(key);
    if (path !== undefined) {
      pendingPath.delete(key);
      pathIds.set(path, key);
      notifyPath(path, mod);
    }
    notify(mod);
  }

  function notifyPath(path: string, mod: ModuleObject): void {
    if (!pathWaiters.length) return;
    const exports = readExports(mod);
    if (exports == null) return;
    const hits = pathWaiters.filter(function (w) { return !w.done && w.path === path; });
    if (!hits.length) return;
    pathWaiters = pathWaiters.filter(function (w) { return hits.indexOf(w) === -1; });
    for (let i = 0; i < hits.length; i++) {
      if (hits[i].done) continue; // cancelled by a callback before it
      hits[i].done = true;
      const started = clock();
      try {
        hits[i].callback(exports);
      } catch (e) {
        log.error("a module callback failed:", e);
      }
      callbackMs += clock() - started;
    }
  }

  // Discord's import tracker: a module exporting fileFinishedImporting(path),
  // which every Discord module calls with its own source path as it finishes.
  function hookImportTracker(mod: ModuleObject): void {
    const exports = readExports(mod);
    if (exports == null || typeof exports !== "object") return;
    let original: any;
    try {
      // Exports can be a Proxy whose get trap throws (Discord has such modules): not the tracker.
      original = exports.fileFinishedImporting;
    } catch (_) {
      return;
    }
    if (typeof original !== "function" || isOurs(original)) return;
    const wrapped = markOurs(function fushichoFileFinishedImporting(this: unknown, path: unknown) {
      if (typeof path === "string" && initialising.length) pendingPath.set(initialising[initialising.length - 1], path);
      return original.apply(this, arguments);
    });
    try {
      exports.fileFinishedImporting = wrapped;
      if (exports.fileFinishedImporting !== wrapped) {
        Object.defineProperty(exports, "fileFinishedImporting", { value: wrapped, configurable: true, writable: true, enumerable: true });
      }
    } catch (e) {
      log.warn("could not follow Discord's module paths:", e);
      return;
    }
    importTrackerHooked = exports.fileFinishedImporting === wrapped;
    if (importTrackerHooked) log.info("following Discord's module paths");
  }

  function wrapFactory(factory: Function, id: unknown): Function {
    // Metro calls: factory(global, require, importDefault, importAll, module, exports, dependencyMap)
    // Named parameters: collecting `arguments` for thousands of calls is what costs here.
    return function fushichoFactory(this: unknown, g: unknown, req: unknown, importDefault: unknown, importAll: unknown, mod: any, exports: unknown, deps: unknown) {
      initialising.push(id);
      let result: unknown;
      try {
        result = arguments.length > 7 ? factory.apply(this, arguments)
          : factory.call(this, g, req, importDefault, importAll, mod, exports, deps);
      } catch (e) {
        // A module that throws keeps Metro's own error handling and is not
        // tracked; listeners (crashLog) only hear about it.
        reportModuleError(id, e);
        throw e;
      } finally {
        initialising.pop();
      }
      const timed = initsSeen++ % COST_SAMPLE === 0;
      const callbacksBefore = callbackMs;
      const started = timed ? clock() : 0;
      try {
        onModuleInitialised(id, mod);
      } catch (e) {
        log.error("module tracking failed for", String(id), e);
      }
      if (timed) sampledMs += clock() - started - (callbackMs - callbacksBefore);
      return result;
    };
  }

  function reportModuleError(id: unknown, error: unknown): void {
    const list = moduleErrorListeners;
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](id, error, forcedDepth > 0);
      } catch (_) {
        /* a listener never changes what Metro sees */
      }
    }
  }

  function wrapDefine(define: unknown): unknown {
    if (typeof define !== "function" || isOurs(define)) return define;
    const original = define;
    return markOurs(function fushichoDefine(this: unknown, factory: unknown, id: unknown, deps: any) {
      if (firstDefineAt === null) firstDefineAt = Date.now();
      const count = arguments.length;
      const wrapped = typeof factory === "function" ? wrapFactory(factory, id) : factory;
      if (count > 1) {
        const before = definedSeen.size;
        definedSeen.add(id);
        if (definedSeen.size !== before) {
          try {
            if (deps != null && deps.length === 1) singleDeps.set(id, deps[0]);
          } catch (_) {
            /* an odd dependency map: not an asset module */
          }
        }
      }
      if (count === 3) return original.call(this, wrapped, id, deps);
      const args = Array.prototype.slice.call(arguments);
      if (count) args[0] = wrapped;
      return original.apply(this, args);
    });
  }

  // Hermes turns the bundle's `var __METRO_GLOBAL_PREFIX__ = ...` into a
  // plain property, replacing our accessor without calling its setter, so a
  // non-empty prefix is only noticed late. Watch it from then on (later
  // segments and global requires are seen).
  function adoptPrefix(prefix: unknown): void {
    if (typeof prefix !== "string" || !prefix || trapped[prefix + "__d"]) return;
    watchPrefix(prefix);
    if (modules.size === 0) {
      log.error("Discord uses Metro global prefix '" + prefix + "'; modules defined before now could not be seen");
    }
  }

  function readGlobal(key: string): unknown {
    try {
      return G[key];
    } catch (_) {
      return undefined;
    }
  }

  // Metro's runtime publishes define, require and clear together: with the
  // prefix (metro >= 0.88), or require/clear unprefixed (metro <= 0.87).
  function isMetroPrefix(prefix: string): boolean {
    if (typeof readGlobal(prefix + "__d") !== "function") return false;
    if (typeof readGlobal(prefix + "__r") === "function" && typeof readGlobal(prefix + "__c") === "function") return true;
    return typeof readGlobal("__r") === "function" && typeof readGlobal("__c") === "function";
  }

  function probe(): boolean {
    const candidates: string[] = [];
    const declared = readGlobal("__METRO_GLOBAL_PREFIX__");
    if (typeof declared === "string") candidates.push(declared);
    let names: string[] = [];
    try {
      names = Object.getOwnPropertyNames(G);
    } catch (_) {
      names = [];
    }
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (name.length >= 3 && name.slice(-3) === "__d") {
        const prefix = name.slice(0, -3);
        if (candidates.indexOf(prefix) === -1) candidates.push(prefix);
      }
    }
    let found = false;
    for (let i = 0; i < candidates.length; i++) {
      if (!isMetroPrefix(candidates[i])) continue;
      found = true;
      adoptPrefix(candidates[i]);
    }
    return found;
  }

  let requireReported = false;
  function reportGlobalRequire(): void {
    if (requireReported) return;
    requireReported = true;
    firstRequireDoneAt = Date.now();
    adoptPrefix(readGlobal("__METRO_GLOBAL_PREFIX__"));
    const fn = globalRequireListener;
    if (fn) {
      try {
        fn();
      } catch (e) {
        log.error("ready scheduling failed:", e);
      }
    }
  }

  function wrapRequire(req: unknown): unknown {
    if (typeof req !== "function" || isOurs(req)) return req;
    rawRequire = req as Function;
    // The global `__r` is only called by the bundle's last statements (boot
    // modules, then the main module); modules require each other through the
    // `require` argument Metro passes to their factory. A Proxy keeps every
    // property Metro adds to the function later (importDefault, importAll...).
    if (typeof Proxy === "function") {
      return markOurs(
        new Proxy(req, {
          apply: function (target, thisArg, args) {
            try {
              return Reflect.apply(target as Function, thisArg, args);
            } finally {
              reportGlobalRequire();
            }
          },
        }),
      );
    }
    const target = req as Function;
    const wrapper = function (this: unknown) {
      try {
        return target.apply(this, arguments);
      } finally {
        reportGlobalRequire();
      }
    };
    try {
      Object.setPrototypeOf(wrapper, target); // later properties resolve through the original
    } catch (_) {
      /* ignore */
    }
    return markOurs(wrapper);
  }

  const trapped: Record<string, boolean> = {};

  // Turns a global into an accessor so we see whatever gets assigned to it.
  function trapGlobal(key: string, transform: (v: unknown) => unknown): void {
    if (trapped[key]) return;
    trapped[key] = true;
    let desc: PropertyDescriptor | undefined;
    try {
      desc = Object.getOwnPropertyDescriptor(G, key);
    } catch (_) {
      desc = undefined;
    }
    if (desc && !desc.configurable) {
      // Can't intercept future assignments; wrap the current value if we can.
      if ("value" in desc && desc.writable) {
        try {
          G[key] = transform(desc.value);
        } catch (_) {
          /* ignore */
        }
      }
      log.warn("cannot watch global", key, "(not configurable)");
      return;
    }
    const prevGet = desc && desc.get;
    const prevSet = desc && desc.set;
    let value = desc && "value" in desc ? transform(desc.value) : undefined;
    if (prevGet && !prevSet) {
      // Someone else's read-only accessor: leave it alone.
      log.warn("cannot watch global", key, "(read-only accessor)");
      return;
    }
    Object.defineProperty(G, key, {
      configurable: true,
      enumerable: desc ? !!desc.enumerable : false,
      get: function () {
        return prevGet ? prevGet.call(G) : value;
      },
      set: function (next) {
        const wrapped = transform(next);
        if (prevSet) prevSet.call(G, wrapped);
        else value = wrapped;
      },
    });
  }

  function watchPrefix(prefix: unknown): void {
    if (typeof prefix !== "string" || !prefix) return;
    try {
      trapGlobal(prefix + "__d", wrapDefine);
      trapGlobal(prefix + "__r", wrapRequire);
    } catch (e) {
      log.error("could not watch Metro globals for prefix", prefix, e);
    }
  }

  let bundleRanBefore = false;
  try {
    bundleRanBefore = typeof G.__r === "function" || typeof G.__d === "function";
    const existingPrefix = G.__METRO_GLOBAL_PREFIX__;
    if (typeof existingPrefix === "string" && existingPrefix) {
      bundleRanBefore = bundleRanBefore || typeof G[existingPrefix + "__d"] === "function";
    }
  } catch (_) {
    /* ignore */
  }
  if (bundleRanBefore) {
    log.warn("Discord's bundle ran before the core: modules it already loaded can't be seen");
  }

  try {
    trapGlobal("__d", wrapDefine);
    trapGlobal("__r", wrapRequire);
    trapGlobal("__METRO_GLOBAL_PREFIX__", function (prefix) {
      watchPrefix(prefix);
      return prefix;
    });
  } catch (e) {
    log.error("could not watch Metro's globals; module finding will not work", e);
  }

  // ---------------------------------------------------------------- finding
  function findMatch(filter: Filter, forWait?: boolean): Match | undefined {
    if (typeof filter !== "function") throw new TypeError("metro: filter must be a function");
    const key = filter.filterKey;
    if (key !== undefined && cache.has(key)) {
      const mod = modules.get(cache.get(key));
      const hit = mod && matchExports(filter, readExports(mod));
      if (hit) return hit;
      cache.delete(key);
    }
    const now = key === undefined ? 0 : Date.now();
    if (key !== undefined) {
      const miss = misses.get(key);
      if (miss && miss.modules === modules.size && now >= miss.at && now - miss.at < MISS_MS && (!forWait || miss.run === run)) return undefined;
    }
    let result: Match | undefined;
    modules.forEach(function (mod, id) {
      if (result) return;
      const hit = matchExports(filter, readExports(mod));
      if (hit) {
        result = hit;
        if (key !== undefined) cache.set(key, id);
      }
    });
    if (key !== undefined) {
      if (result) misses.delete(key);
      else {
        if (misses.size >= MAX_MISSES) misses.clear();
        misses.set(key, { at: now, modules: modules.size, run: run });
        if (!runEnds && typeof Promise === "function") {
          runEnds = true;
          Promise.resolve().then(endRun);
        }
      }
    }
    return result;
  }

  function findAll(filter: Filter): any[] {
    if (typeof filter !== "function") throw new TypeError("metro: filter must be a function");
    const out: any[] = [];
    modules.forEach(function (mod) {
      const hit = matchExports(filter, readExports(mod));
      if (hit) out.push(hit.value);
    });
    return out;
  }

  function find(filter: Filter): any {
    const hit = findMatch(filter);
    return hit ? hit.value : undefined;
  }

  function addWaiter(filter: Filter, callback: (value: any) => void, once: boolean): Cancel {
    if (typeof filter !== "function") throw new TypeError("metro: filter must be a function");
    if (typeof callback !== "function") throw new TypeError("metro: callback must be a function");
    const w: Waiter = { filter: filter, needs: filter.needs, only: filter.only, callback: callback, once: once, done: false };
    const cancel = function () {
      w.done = true;
      waiters = waiters.filter(function (x) { return x !== w; });
    };
    if (once) {
      const hit = findMatch(filter, true);
      if (hit) {
        w.done = true;
        try {
          callback(hit.value);
        } catch (e) {
          log.error("a module callback failed:", e);
        }
        return noop;
      }
    } else {
      const existing = findAll(filter);
      // Watched from here on, so a module that loads while the callbacks below run is seen too.
      waiters = waiters.concat([w]);
      for (let i = 0; i < existing.length && !w.done; i++) {
        try {
          callback(existing[i]);
        } catch (e) {
          log.error("a module callback failed:", e);
        }
      }
      return cancel;
    }
    waiters = waiters.concat([w]);
    return cancel;
  }

  function keyed(filter: Filter, key: string): Filter {
    filter.filterKey = key;
    return filter;
  }

  const filters = {
    byProps: function (...props: string[]): Filter {
      return keyed(hinted({ needs: props[0] }, function (e: any) {
        if (!props.length || e == null || (typeof e !== "object" && typeof e !== "function")) return false;
        for (let i = 0; i < props.length; i++) if (!(props[i] in e) || e[props[i]] === undefined) return false;
        return true;
      }), "props:" + props.join(","));
    },
    byName: function (name: string): Filter {
      return keyed(function (e: any) {
        if (e == null) return false;
        if (typeof e === "function") return e.displayName === name || e.name === name;
        if (typeof e === "object") {
          // React.memo / forwardRef wrappers
          if (e.displayName === name) return true;
          const inner = typeof e.type === "function" ? e.type : typeof e.render === "function" ? e.render : null;
          return !!inner && (inner.displayName === name || inner.name === name);
        }
        return false;
      }, "name:" + name);
    },
    // Discord's Flux stores expose getName() (returns the store's display name).
    byStoreName: function (name: string): Filter {
      return keyed(hinted({ only: "object", needs: "getName" }, function (e: any) {
        return e != null && typeof e === "object" && typeof e.getName === "function" && e.getName.length === 0 && e.getName() === name;
      }), "store:" + name);
    },
  };

  const api: Metro = {
    filters: filters,
    find: find,
    findAll: findAll,
    findModule: function (filter: Filter) {
      const hit = findMatch(filter);
      return hit ? hit.parent : undefined;
    },
    findByProps: function (...props: string[]) { return find(filters.byProps.apply(null, props)); },
    findByName: function (name: string) { return find(filters.byName(name)); },
    findByStoreName: function (name: string) { return find(filters.byStoreName(name)); },
    waitFor: function (filter, callback) { return addWaiter(filter, callback, true); },
    onEach: function (filter, callback) { return addWaiter(filter, callback, false); },
    findByPath: function (path: string) {
      const id = pathIds.get(path);
      const mod = id === undefined ? undefined : modules.get(id);
      return mod ? readExports(mod) : undefined;
    },
    waitForPath: function (path: string, callback: (exports: any) => void): Cancel {
      if (typeof path !== "string" || !path) throw new TypeError("metro: path must be a non-empty string");
      if (typeof callback !== "function") throw new TypeError("metro: callback must be a function");
      const id = pathIds.get(path);
      const mod = id === undefined ? undefined : modules.get(id);
      const exports = mod ? readExports(mod) : undefined;
      if (exports != null) {
        try {
          callback(exports);
        } catch (e) {
          log.error("a module callback failed:", e);
        }
        return noop;
      }
      const w = { path: path, callback: callback, done: false };
      pathWaiters.push(w);
      return function () {
        w.done = true;
        pathWaiters = pathWaiters.filter(function (x) { return x !== w; });
      };
    },
    pathsMatching: function (test: (path: string) => boolean): string[] {
      const out: string[] = [];
      pathIds.forEach(function (_id, path) {
        let ok = false;
        try {
          ok = !!test(path);
        } catch (_) {
          ok = false;
        }
        if (ok) out.push(path);
      });
      return out;
    },
    get moduleCount() { return modules.size; },
    get pathCount() { return pathIds.size; },
  };

  function loadModule(id: unknown): { ok: boolean; exports: any } {
    const known = modules.get(id);
    if (known) return { ok: true, exports: readExports(known) };
    if (!rawRequire) return { ok: false, exports: undefined };
    // A module that throws while being forced must not reach React Native's
    // fatal error handler (it would close Discord): mute it for this call.
    let EU: any;
    let previous: any;
    let muted = false;
    try {
      EU = G.ErrorUtils;
      if (EU && typeof EU.getGlobalHandler === "function" && typeof EU.setGlobalHandler === "function") {
        previous = EU.getGlobalHandler();
        EU.setGlobalHandler(function () {});
        muted = true;
      }
    } catch (_) {
      muted = false;
    }
    let out: { ok: boolean; exports: any };
    forcedDepth++;
    try {
      rawRequire(id);
      // Production Metro's outermost require is guarded: a factory that throws
      // is reported to the (muted) handler and require returns undefined
      // instead of throwing. Only a module whose factory returned under
      // Fushicho's eyes counts as loaded; anything else is a failure.
      const mod = modules.get(id);
      out = mod ? { ok: true, exports: readExports(mod) } : { ok: false, exports: undefined };
    } catch (_) {
      out = { ok: false, exports: undefined };
    } finally {
      forcedDepth--;
      if (muted) {
        try {
          EU.setGlobalHandler(previous);
        } catch (_) {
          /* ignore */
        }
      }
    }
    return out;
  }

  return {
    api: api,
    defined: {
      ids: function () {
        if (definedIds.length !== definedSeen.size) definedIds = Array.from(definedSeen);
        return definedIds;
      },
      initialised: function (id) { return modules.has(id); },
      exportsOf: function (id) {
        const mod = modules.get(id);
        return mod ? readExports(mod) : undefined;
      },
      load: loadModule,
      busy: function () { return initialising.length > 0; },
      singleDeps: function () { return singleDeps; },
    },
    stats: function () {
      return {
        modules: initsSeen, ms: Math.round((sampledMs * COST_SAMPLE + callbackMs) * 10) / 10, filterCalls: filterCalls,
        firstDefineAt: firstDefineAt, firstRequireDoneAt: firstRequireDoneAt,
      };
    },
    onModuleError: function (fn) {
      moduleErrorListeners = moduleErrorListeners.concat([fn]);
      return function () {
        moduleErrorListeners = moduleErrorListeners.filter(function (x) { return x !== fn; });
      };
    },
    bundleRanBefore: bundleRanBefore,
    setGlobalRequireListener: function (fn) { globalRequireListener = fn; },
    probe: probe,
    isModuleExports: isModuleExports,
  };
}
