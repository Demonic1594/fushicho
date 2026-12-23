import type { Logger } from "../logger";
import type { Unpatch } from "../patcher";
import { keyed, type Eager, type VdFilter } from "./eager";
import type { VdPatcher } from "./patcher";

/**
 * The global `bunny`: newer Vendetta-format plugins use it next to `vendetta`
 * (Bunny, Revenge and Kettu set it to their own library). This is not that
 * library: it is the members published plugins read, mapped onto the parts
 * Fushicho already has, so its patches belong to the plugin and are undone
 * with it. Names and shapes follow Revenge's (BSD-3-Clause; no code copied).
 *
 * A member that isn't here reads as undefined and is named in the log once.
 */

export interface BunnyDeps {
  eager: Eager;
  log: Logger;
  /** The exports of a started module by the source path it reported (metro.ts). */
  byPath(path: string): any;
}

type FilterCheck = (args: any[], m: any, id: unknown, defaultCheck: boolean) => boolean;

export function createBunny(deps: BunnyDeps) {
  const eager = deps.eager;

  // ------------------------------------------------------------ the same for every plugin
  /** Matches the module itself: its exports are those the path belongs to once it has run. */
  function byFilePath(path: string): VdFilter {
    return keyed(function (m: any) { return m != null && deps.byPath(path) === m; }, "path:" + path);
  }
  function findByFilePath(path: string, defaultExp?: boolean): any {
    const m = eager.find(byFilePath(path));
    return m && defaultExp === true ? m.default : m;
  }

  /** A filter maker: `make(...args)` tests an export, `make.byRaw(...args)` a default export and gives its module. */
  function createFilterDefinition(check: FilterCheck, nameOf: (args: any[]) => string): any {
    const make: any = function (...args: any[]) {
      return keyed(function (m: any) { return check(args, m, undefined, false); }, "bunny:" + nameOf(args));
    };
    make.byRaw = function (...args: any[]) {
      return keyed(function (m: any) {
        return m != null && !!m.__esModule && m.default != null && check(args, m.default, undefined, true);
      }, "bunny:raw:" + nameOf(args));
    };
    make.uniqMaker = nameOf;
    return make;
  }

  function proxyLazy(factory: () => any): any {
    return eager.lazy(factory, "What a plugin looks up lazily");
  }
  /** An object whose every property is looked up when it is first used. */
  function lazyDestructure(factory: () => any): any {
    const whole = proxyLazy(factory);
    return new Proxy({}, {
      get: function (_t, p) { return typeof p === "symbol" ? undefined : proxyLazy(function () { return whole[p]; }); },
    });
  }
  const lazy = Object.freeze({ proxyLazy: proxyLazy, lazyDestructure: lazyDestructure });

  // ------------------------------------------------------------ one plugin's (its patches)
  type PatchName = "before" | "after" | "instead";
  function patchFunction(patcher: VdPatcher, kind: PatchName): any {
    const patch: any = function (name: PropertyKey, parent: any, callback: any, once?: boolean) {
      return patcher[kind](name, parent, callback, once);
    };
    /** `parent` is a promise: patched when it arrives, unless undone before. */
    patch.await = function (name: PropertyKey, parent: any, callback: any, once?: boolean): Unpatch {
      if (!parent || typeof parent.then !== "function") throw new TypeError("patcher: " + kind + ".await needs a promise");
      let undone = false;
      let unpatch: Unpatch | null = null;
      parent.then(function (target: any) {
        if (!undone) unpatch = patcher[kind](name, target, callback, once);
      }).then(undefined, function (e: unknown) { deps.log.warn("vendetta: bunny's " + kind + ".await(" + String(name) + ") failed:", e); });
      return function () {
        if (undone) return false;
        undone = true;
        return unpatch ? unpatch() : true;
      };
    };
    return patch;
  }

  /** Callbacks for the elements of a component by its name. React's jsx is patched only while there are any. */
  function jsxHooks(patcher: VdPatcher): any {
    const byName = new Map<string, Function[]>();
    let unpatch: Unpatch[] = [];
    function created(args: any[], element: any): any {
      const type = args[0];
      const name = typeof type === "function" ? type.name
        : type != null && typeof type === "object" ? (type.type && type.type.name) || (type.render && type.render.name) : undefined;
      const callbacks = name ? byName.get(name) : undefined;
      if (!callbacks) return undefined;
      let result = element;
      callbacks.forEach(function (callback) {
        const changed = callback(type, result);
        if (changed !== undefined) result = changed;
      });
      return result;
    }
    return Object.freeze({
      onJsxCreate: function (name: string, callback: Function) {
        // A new array, so adding or removing one while an element is made doesn't disturb that call.
        byName.set(name, (byName.get(name) || []).concat([callback]));
        if (unpatch.length) return;
        const runtime = eager.find(eager.filters.byProps("jsx", "jsxs"));
        if (!runtime) throw new Error("React's jsx was not found in this Discord version");
        unpatch = [patcher.after("jsx", runtime, created), patcher.after("jsxs", runtime, created)];
      },
      deleteJsxCreate: function (name: string, callback: Function) {
        const callbacks = byName.get(name);
        const i = callbacks ? callbacks.indexOf(callback) : -1;
        if (!callbacks || i === -1) return;
        const rest = callbacks.filter(function (_c, k) { return k !== i; });
        if (rest.length) byName.set(name, rest);
        else byName.delete(name);
        if (byName.size) return;
        unpatch.forEach(function (undo) { undo(); });
        unpatch = [];
      },
    });
  }

  const namedMissing: Record<string, true> = Object.create(null);
  /** `members`, read-only, with one log line for each member plugins ask for that isn't there. */
  function part(path: string, members: any): any {
    return new Proxy(members, {
      get: function (t, p) {
        if (typeof p === "string" && !(p in t) && p !== "then" && !namedMissing[path + "." + p]) {
          namedMissing[path + "." + p] = true;
          deps.log.info("vendetta: a plugin asked for " + path + "." + p + ", which Fushicho doesn't have");
        }
        return t[p];
      },
      set: function () { return false; },
    });
  }

  /** The `bunny` that goes with this `vendetta` object. */
  return function bunnyFor(vendetta: any): any {
    const vdMetro = vendetta.metro;
    const metro = Object.assign({}, vdMetro, {
      // common.* is read when asked for: many of Discord's modules aren't loaded at once.
      common: new Proxy(vdMetro.common, {
        get: function (t, p) { return p === "components" ? vendetta.ui.components : t[p]; },
        has: function (t, p) { return p === "components" || p in t; },
      }),
      findByFilePath: findByFilePath,
      findByFilePathLazy: function (path: string, defaultExp?: boolean) {
        return eager.lazy(function () { return findByFilePath(path, defaultExp); }, "The module " + path);
      },
      factories: Object.freeze({
        createFilterDefinition: createFilterDefinition,
        createSimpleFilter: function (filter: (m: any) => boolean, name: string) {
          return createFilterDefinition(function (_args, m) { return filter(m); }, function () { return "dynamic:" + name; })();
        },
      }),
      lazy: Object.freeze({ createLazyModule: vdMetro.findLazy }),
    });
    const patcher: VdPatcher = vendetta.patcher;
    const assets = vendetta.ui.assets;
    return part("bunny", {
      metro: part("bunny.metro", metro),
      api: part("bunny.api", {
        patcher: Object.freeze({ before: patchFunction(patcher, "before"), after: patchFunction(patcher, "after"), instead: patchFunction(patcher, "instead") }),
        react: Object.freeze({ jsx: jsxHooks(patcher) }),
        commands: vendetta.commands,
        assets: part("bunny.api.assets", { findAssetId: assets.getAssetIDByName, findAsset: assets.getAssetByName }),
      }),
      ui: vendetta.ui,
      utils: Object.freeze(Object.assign({ lazy: lazy }, vendetta.utils)),
      fonts: Object.freeze({ fonts: Object.freeze({}) }),
      themes: Object.freeze(Object.assign({}, vendetta.themes, {
        getThemeFromLoader: function () { return null; },
        // Not a promise here, unlike Vendetta's.
        selectTheme: function (theme: any) { if (theme != null) throw new Error("Themes aren't supported by Fushicho."); },
      })),
    });
  };
}
