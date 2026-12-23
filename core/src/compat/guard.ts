import type { Logger } from "../logger";
import type { Patcher } from "../patcher";
import { G } from "../env";
import { clock } from "../metro";
import { errorMessage, later } from "../util";

/**
 * Containment for Vendetta-format plugins (docs/plugins.md "When a Vendetta
 * plugin fails"). One `PluginRun` per start of a plugin:
 *
 *  - callback failures: a patch callback, timer or command of the plugin that
 *    throws is logged once per place, counted, and Discord carries on as if it
 *    were not there (patcher.ts). A patch whose callback keeps failing is
 *    undone on its own and the plugin keeps running; several distinct patches
 *    failing, or its timers, Flux handlers and commands failing too often,
 *    stop the plugin and turn it off (`trip`).
 *  - leaks: Flux subscriptions and interceptors it added, timers it started
 *    through the timer functions its wrapper file hands it, and globals it
 *    replaced while its code first ran are undone when it stops, also when it
 *    stops because it failed. Timers it asks for after that are not started.
 *    Globals it added are left: other plugins may use them.
 *  - health: how long its start took, how many patches it holds, its errors.
 *
 * Attribution: while the plugin's own code runs (its top level, onLoad, its
 * patch callbacks, its timers and commands) it is the "current" plugin. A
 * Flux subscription made then is the plugin's, except while one of Discord's
 * modules is being initialised (a finder can do that) and while Discord's own
 * function runs inside the plugin's `instead` callback.
 */

/**
 * How many failures within FAILURE_WINDOW_MS count as repeated: for one
 * patch, it is undone; for the plugin's timers, Flux handlers and commands
 * together, the plugin is stopped.
 */
export const FAILURE_LIMIT = 5;
export const FAILURE_WINDOW_MS = 60000;
/**
 * How many distinct patches failing stop the whole plugin: that many patches
 * undone this run, or that many patches failing within FAILURE_WINDOW_MS with
 * FAILURE_LIMIT failures or more among them.
 */
export const FAILED_PATCH_LIMIT = 3;

/** What patcher.ts hands the guard for a failing patch, so the guard can undo just that one. */
export interface PatchRef {
  unpatch: (() => boolean) | null;
}

export interface RunHealth {
  id: string;
  name: string;
  /** "starting", "running", "stopped" or "failed". */
  state: string;
  /** Milliseconds from its code starting to run until onLoad finished (null while starting). */
  startMs: number | null;
  /** Patches it made through vendetta.patcher that are still in place. */
  patches: number;
  /** Times its callbacks threw this run. */
  errors: number;
  /** The first message of the last failure, if any. */
  lastError: string | null;
  /** Patches Fushicho undid this run because their callback kept failing ("before callback on add"). */
  undone: string[];
  /** What Fushicho cleaned up after it at its last stop. */
  cleaned: { patches: number; flux: number; timers: number; globals: number } | null;
}

export interface GuardHost {
  log: Logger;
  /** True while a Discord module's factory is running (metro.ts). */
  initialising(): boolean;
  /** How many Discord modules have been initialised so far. */
  moduleCount(): number;
  /** Discord's FluxDispatcher among the modules Discord started, or null. */
  flux(): any;
  /** Calls back once Discord's FluxDispatcher starts (when flux() found none). */
  onFlux?(callback: (flux: any) => void): void;
  /** Fushicho's patcher for the guard's own patches (never undone). */
  patcher: Patcher;
  /** Stops the plugin, turns it off and shows `message` on its page. */
  trip(id: string, message: string): void;
  /** One callback failure, for the plugin's row in the Plugins list. */
  noteError?(id: string, error: unknown): void;
}

/** What patcher.ts needs from a run (also used for the shared patcher, which has no plugin). */
export interface CallbackGuard {
  readonly label: string;
  /** False once the plugin was stopped by the guard: its callbacks are passed over. */
  live(): boolean;
  /** Makes this plugin the current one; returns what to give back to leave(). */
  enter(): any;
  leave(previous: any): void;
  /** While Discord's own code runs inside a callback: no plugin is current. */
  suspend(): any;
  /**
   * A callback threw; `first` is true the first time for that place. `patch`
   * is given for a patch callback: repeated failures undo only that patch.
   */
  failed(error: unknown, where: string, first: boolean, patch?: PatchRef): void;
  /** A patch was made (+1) or undone by the plugin (-1). */
  count(delta: number): void;
}

export interface TimerApi {
  setTimeout: (fn: any, ms?: number, ...rest: any[]) => any;
  setInterval: (fn: any, ms?: number, ...rest: any[]) => any;
  clearTimeout: (id: any) => void;
  clearInterval: (id: any) => void;
}

export interface PluginRun extends CallbackGuard {
  readonly id: string;
  /** Runs fn as the plugin's own code: `current` is set, a throw propagates. */
  call<T>(fn: () => T): T;
  /** Timer functions for the plugin's wrapper file (tracked, failures contained). */
  timers: TimerApi;
  /** Remembers the globals before the plugin's code runs the first time. */
  snapshotGlobals(): void;
  /** Compares the globals after its first run; what it replaced is put back at stop. */
  diffGlobals(): void;
  /** The plugin's start finished (onLoad settled or its time ran out). */
  started(ms: number): void;
  /** Undoes what it left behind; returns what was cleaned. */
  cleanup(): { patches: number; flux: number; timers: number; globals: number };
  /** The plugin failed to start or stop: the message for its health line. */
  setFailed(message: string): void;
  health(): RunHealth;
}

const NO_PLUGIN = {};
/** What a stopped plugin's setTimeout and setInterval give back: no timer has it, so clearing it does nothing. */
const NO_TIMER = 0;
let current: any = null;

/** The run whose code is running now, or null. */
export function currentRun(): PluginRun | null {
  return current && current !== NO_PLUGIN ? current : null;
}

function isThenable(v: unknown): boolean {
  return v !== null && (typeof v === "object" || typeof v === "function") && typeof (v as any).then === "function";
}

/** A thrown promise is React's Suspense signal, not a failure. */
export function isSuspense(e: unknown): boolean {
  try {
    return isThenable(e);
  } catch (_) {
    return false;
  }
}

/** For the shared `vendetta.patcher` (console, no plugin): failures are contained and logged, nothing is stopped. */
export function sharedGuard(log: Logger): CallbackGuard {
  return {
    label: "vendetta (no plugin)",
    live: function () { return true; },
    enter: function () { const p = current; current = NO_PLUGIN; return p; },
    leave: function (p) { current = p; },
    suspend: function () { const p = current; current = null; return p; },
    failed: function (e, where, first, _patch) {
      if (first) log.error("a patch made through the shared vendetta.patcher failed in its " + where + "; Discord's own code ran instead:", e);
    },
    count: function () {},
  };
}

interface FluxEntry { type: unknown; handler: unknown; wrapped: unknown }

export function createGuard(host: GuardHost) {
  const log = host.log;
  // Flux tracking: patched on the real dispatcher once, so patches other
  // plugins make on its methods still reach Discord's own object.
  let fluxState: "unknown" | "on" | "missing" = "unknown";
  let fluxMissingLogged = false;
  let fluxObj: any = null;
  const fluxOwners = new Set<Run>();

  function installFlux(given?: any): void {
    if (fluxState !== "unknown") return;
    let flux: any = given;
    if (!flux) {
      try {
        flux = host.flux();
      } catch (_) {
        flux = null;
      }
    }
    if (!flux || typeof flux.subscribe !== "function" || typeof flux.unsubscribe !== "function") {
      // Discord may not have started it yet: follow it from the moment it does (a plugin's finder may start it).
      if (!fluxMissingLogged) {
        log.info("vendetta: FluxDispatcher not started yet; Flux subscriptions are followed once it is");
        if (host.onFlux) {
          try {
            host.onFlux(function (f: any) { installFlux(f); });
          } catch (_) {
            /* looked for again at the next start */
          }
        }
      }
      fluxMissingLogged = true;
      return;
    }
    fluxObj = flux;
    try {
      // A subscription made by a plugin's code gets a handler that contains
      // its errors; unsubscribe with the plugin's own function still finds it.
      host.patcher.before(flux, "subscribe", function (args: any[]) {
        const run = currentRun() as Run | null;
        if (!run || typeof args[1] !== "function" || host.initialising()) return undefined;
        const entry = run.addFlux(args[0], args[1]);
        fluxOwners.add(run);
        const out = args.slice();
        out[1] = entry.wrapped;
        return out;
      });
      host.patcher.before(flux, "unsubscribe", function (args: any[]) {
        if (!fluxOwners.size) return undefined;
        let wrapped: unknown;
        fluxOwners.forEach(function (run) {
          const w = run.dropFlux(args[0], args[1]);
          if (w) wrapped = w;
        });
        if (!wrapped) return undefined;
        const out = args.slice();
        out[1] = wrapped;
        return out;
      });
      if (typeof flux.addInterceptor === "function") {
        host.patcher.after(flux, "addInterceptor", function (args: any[]) {
          const run = currentRun() as Run | null;
          if (!run || host.initialising()) return undefined;
          run.interceptors.push(args[0]);
          return undefined;
        });
      }
      fluxState = "on";
    } catch (e) {
      fluxState = "missing";
      log.warn("vendetta: can't follow Flux subscriptions:", errorMessage(e));
    }
  }

  interface Run extends PluginRun {
    flux: FluxEntry[];
    interceptors: unknown[];
    addFlux(type: unknown, handler: any): FluxEntry;
    /** Forgets a subscription; returns the handler Discord holds for it, or undefined. */
    dropFlux(type: unknown, handler: unknown): unknown;
  }

  function createRun(id: string, name: string): PluginRun {
    let alive = true;
    let tripped = false;
    let state = "starting";
    let startMs: number | null = null;
    let patches = 0;
    let errors = 0;
    let lastError: string | null = null;
    let cleaned: RunHealth["cleaned"] = null;
    const recent: number[] = [];
    // Patch failures: times per patch, and (time, patch) for the plugin-wide check.
    const patchTimes = new Map<PatchRef, number[]>();
    const patchRecent: Array<{ at: number; patch: PatchRef }> = [];
    const undone: string[] = [];
    const timeouts = new Set<unknown>();
    const intervals = new Set<unknown>();
    let globalsBefore: Map<string, unknown> | null = null;
    let modulesBefore = 0;
    const changedGlobals: Array<{ key: string; before: unknown; value: unknown }> = [];

    // React Native's own timer functions, read when used.
    function real(which: "setTimeout" | "setInterval" | "clearTimeout" | "clearInterval"): any {
      return G[which];
    }

    function trip(why: string): void {
      if (tripped) return;
      tripped = true;
      alive = false;
      const message = "Turned off: " + why + " (last: " + (lastError || "unknown error") +
        "). Fushicho undid its patches; turn it on to try again.";
      log.error("vendetta plugin " + name + ": " + message);
      // Not from inside Discord's call that just failed.
      later(function () { host.trip(id, message); }, 0);
    }

    // One patch's callback failed: undo that patch after repeated failures;
    // stop the plugin only when several distinct patches fail.
    function patchFailed(patch: PatchRef, where: string, now: number): void {
      let times = patchTimes.get(patch);
      if (!times) {
        times = [];
        patchTimes.set(patch, times);
      }
      times.push(now);
      while (times.length && now - times[0] > FAILURE_WINDOW_MS) times.shift();
      patchRecent.push({ at: now, patch: patch });
      while (patchRecent.length && now - patchRecent[0].at > FAILURE_WINDOW_MS) patchRecent.shift();
      if (times.length >= FAILURE_LIMIT) {
        patchTimes.delete(patch);
        undone.push(where);
        let ok = false;
        try {
          if (patch.unpatch) {
            patch.unpatch();
            ok = true;
          }
        } catch (err) {
          log.warn("vendetta plugin " + name + ": undoing its " + where + " failed:", errorMessage(err));
        }
        log.error("vendetta plugin " + name + ": its " + where + " failed " + FAILURE_LIMIT + " times within " + (FAILURE_WINDOW_MS / 1000) + " s; " +
          (ok ? "Fushicho undid that patch (Discord's own code runs there now)" : "that patch couldn't be undone") +
          "; the plugin keeps running (" + undone.length + " of " + FAILED_PATCH_LIMIT + " patches undone before it is turned off)");
      }
      if (undone.length >= FAILED_PATCH_LIMIT) {
        trip(undone.length + " of its patches kept failing and were undone");
        return;
      }
      const distinct = new Set<PatchRef>();
      for (let i = 0; i < patchRecent.length; i++) distinct.add(patchRecent[i].patch);
      if (distinct.size >= FAILED_PATCH_LIMIT && patchRecent.length >= FAILURE_LIMIT) {
        trip(distinct.size + " of its patches failed " + patchRecent.length + " times within " + (FAILURE_WINDOW_MS / 1000) + " s");
      }
    }

    const run: Run = {
      id: id,
      label: "vendetta plugin " + name,
      flux: [],
      interceptors: [],
      live: function () { return alive; },
      enter: function () { const p = current; current = run; return p; },
      leave: function (p) { current = p; },
      suspend: function () { const p = current; current = null; return p; },
      failed: function (e, where, first, patch) {
        errors++;
        lastError = errorMessage(e);
        if (first) log.error("vendetta plugin " + name + ": its " + where + " failed; Discord's own code ran instead (logged once per place):", e);
        if (host.noteError) {
          try {
            host.noteError(id, e);
          } catch (_) {
            /* counting never breaks the call */
          }
        }
        if (!alive) return;
        const now = clock();
        if (patch) {
          patchFailed(patch, where, now);
          return;
        }
        recent.push(now);
        while (recent.length && now - recent[0] > FAILURE_WINDOW_MS) recent.shift();
        if (recent.length >= FAILURE_LIMIT) trip("its code failed " + FAILURE_LIMIT + " times within " + (FAILURE_WINDOW_MS / 1000) + " s");
      },
      count: function (delta) {
        patches += delta;
        if (patches < 0) patches = 0;
      },
      call: function (fn) {
        const p = current;
        current = run;
        try {
          return fn();
        } finally {
          current = p;
        }
      },
      timers: null as any,
      addFlux: function (type, handler) {
        // Discord's dispatcher keeps a set of handlers per type: subscribing
        // the same one again changes nothing there, so it gets the same wrapper.
        for (let i = 0; i < run.flux.length; i++) {
          if (run.flux[i].type === type && run.flux[i].handler === handler) return run.flux[i];
        }
        const where = "Flux handler for " + String(type);
        let logged = false;
        const entry: FluxEntry = {
          type: type,
          handler: handler,
          wrapped: function (this: any) {
            if (!alive) return undefined;
            const p = current;
            current = run;
            try {
              return handler.apply(this, arguments);
            } catch (e) {
              if (!isSuspense(e)) run.failed(e, where, !logged);
              logged = true;
              return undefined;
            } finally {
              current = p;
            }
          },
        };
        run.flux.push(entry);
        return entry;
      },
      dropFlux: function (type, handler) {
        let wrapped: unknown;
        for (let i = run.flux.length - 1; i >= 0; i--) {
          const f = run.flux[i];
          if (f.type === type && (f.handler === handler || f.wrapped === handler)) {
            wrapped = f.wrapped;
            run.flux.splice(i, 1);
            break;
          }
        }
        if (!run.flux.length) fluxOwners.delete(run);
        return wrapped;
      },
      snapshotGlobals: function () {
        installFlux();
        modulesBefore = host.moduleCount();
        globalsBefore = new Map();
        let keys: string[];
        try {
          keys = Object.getOwnPropertyNames(G);
        } catch (_) {
          globalsBefore = null;
          return;
        }
        for (let i = 0; i < keys.length; i++) {
          const d = safeDescriptor(keys[i]);
          if (d && "value" in d) globalsBefore.set(keys[i], d.value);
          else globalsBefore.set(keys[i], ACCESSOR);
        }
      },
      diffGlobals: function () {
        const before = globalsBefore;
        globalsBefore = null;
        if (!before) return;
        // A Discord module that ran meanwhile (a finder loads them) may have set
        // globals of its own: then nothing is put back, to be safe.
        if (host.moduleCount() !== modulesBefore) {
          log.debug("vendetta plugin " + name + ": Discord modules loaded during its start; its globals aren't tracked this run");
          return;
        }
        let keys: string[];
        try {
          keys = Object.getOwnPropertyNames(G);
        } catch (_) {
          return;
        }
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (!before.has(k)) continue; // new globals are left alone: other plugins may use them
          const d = safeDescriptor(k);
          if (!d || !("value" in d) || (!d.configurable && !d.writable)) continue;
          const was = before.get(k);
          if (was !== ACCESSOR && was !== d.value) changedGlobals.push({ key: k, before: was, value: d.value });
        }
        if (changedGlobals.length) {
          log.info("vendetta plugin " + name + " replaced the globals " + changedGlobals.map(function (g) { return g.key; }).join(", ") +
            "; they are put back when it stops");
        }
      },
      started: function (ms) {
        startMs = ms;
        if (state === "starting") state = "running";
      },
      setFailed: function (message) {
        state = "failed";
        lastError = message;
      },
      cleanup: function () {
        const out = { patches: patches, flux: 0, timers: 0, globals: 0 };
        alive = false;
        if (state !== "failed") state = "stopped";
        patches = 0;
        patchTimes.clear();
        patchRecent.length = 0;
        // Flux subscriptions and interceptors.
        if (run.flux.length && fluxObj) {
          const list = run.flux.splice(0);
          fluxOwners.delete(run);
          for (let i = 0; i < list.length; i++) {
            try {
              fluxObj.unsubscribe(list[i].type, list[i].wrapped);
              out.flux++;
            } catch (e) {
              log.warn("vendetta plugin " + name + ": removing its Flux subscription to " + String(list[i].type) + " failed:", errorMessage(e));
            }
          }
        }
        if (run.interceptors.length && fluxObj) {
          const arr = fluxObj._interceptors;
          const list = run.interceptors.splice(0);
          if (Array.isArray(arr)) {
            for (let i = 0; i < list.length; i++) {
              const at = arr.indexOf(list[i]);
              if (at !== -1) {
                arr.splice(at, 1);
                out.flux++;
              }
            }
          }
        }
        // Timers.
        const clearT = real("clearTimeout");
        const clearI = real("clearInterval");
        timeouts.forEach(function (t) {
          try {
            if (typeof clearT === "function") clearT(t);
            out.timers++;
          } catch (_) {
            /* gone already */
          }
        });
        intervals.forEach(function (t) {
          try {
            if (typeof clearI === "function") clearI(t);
            out.timers++;
          } catch (_) {
            /* gone already */
          }
        });
        timeouts.clear();
        intervals.clear();
        // Globals: only what still holds the plugin's value.
        for (let i = changedGlobals.length - 1; i >= 0; i--) {
          const g = changedGlobals[i];
          try {
            if (G[g.key] === g.value) {
              G[g.key] = g.before;
              out.globals++;
            }
          } catch (_) {
            /* leave it */
          }
        }
        changedGlobals.length = 0;
        cleaned = out;
        return out;
      },
      health: function () {
        return {
          id: id, name: name, state: state, startMs: startMs, patches: patches, errors: errors, lastError: lastError, undone: undone.slice(),
          cleaned: cleaned ? { patches: cleaned.patches, flux: cleaned.flux, timers: cleaned.timers, globals: cleaned.globals } : null,
        };
      },
    };

    // Timers handed to the plugin's code (its wrapper file's parameters).
    // Discord's modules initialised meanwhile keep the real ones untracked.
    // Once the plugin stopped, its code starts no more of them: a loop that
    // was waiting on a request at the stop would otherwise run on for good.
    function wrapCallback(fn: any, kind: string, done: () => void): any {
      return function (this: any) {
        done();
        if (!alive) return undefined;
        const self = this;
        const args = arguments;
        const p = current;
        current = run;
        try {
          return fn.apply(self, args);
        } catch (e) {
          if (!isSuspense(e)) run.failed(e, kind, true);
          return undefined;
        } finally {
          current = p;
        }
      };
    }
    run.timers = {
      setTimeout: function (fn: any, ms?: number) {
        const st = real("setTimeout");
        const rest = Array.prototype.slice.call(arguments, 2);
        if (typeof fn !== "function" || host.initialising()) return st.apply(G, arguments as any);
        if (!alive) return NO_TIMER;
        let handle: any;
        const wrapped = wrapCallback(fn, "timer", function () { timeouts.delete(handle); });
        handle = st.apply(G, [wrapped, ms].concat(rest));
        timeouts.add(handle);
        return handle;
      },
      setInterval: function (fn: any, ms?: number) {
        const si = real("setInterval");
        const rest = Array.prototype.slice.call(arguments, 2);
        if (typeof fn !== "function" || host.initialising()) return si.apply(G, arguments as any);
        if (!alive) return NO_TIMER;
        const handle = si.apply(G, [wrapCallback(fn, "interval", function () {}), ms].concat(rest));
        intervals.add(handle);
        return handle;
      },
      clearTimeout: function (handle: any) {
        timeouts.delete(handle);
        return real("clearTimeout").call(G, handle);
      },
      clearInterval: function (handle: any) {
        intervals.delete(handle);
        return real("clearInterval").call(G, handle);
      },
    };
    Object.freeze(run.timers);
    return run;
  }

  return { createRun: createRun, installFlux: installFlux };
}

const ACCESSOR = {};

function safeDescriptor(key: string): PropertyDescriptor | undefined {
  try {
    return Object.getOwnPropertyDescriptor(G, key);
  } catch (_) {
    return undefined;
  }
}
