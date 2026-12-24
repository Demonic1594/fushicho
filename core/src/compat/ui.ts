import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import { errorMessage, later } from "../util";
import { createAlerts } from "./alerts";
import { createColors } from "./colors";
import { createComponents } from "./components";
import type { Eager } from "./eager";
import type { createToastAdapter } from "./toasts";

/**
 * `vendetta.ui`: toasts, assets, alerts, components and colours, written for
 * Fushicho. Discord's own modules are used when this build has them;
 * otherwise Fushicho's own parts stand in. Components: components.ts;
 * alerts: alerts.ts; colours: colors.ts; Discord's two toast forms:
 * toasts.ts. Assets are here.
 *
 * UNVERIFIED ON A DEVICE: Discord's toast and alert call shapes are taken
 * from how the maintained Vendetta-family mods call them (ideas only).
 */

/** How long after the last failed icon lookup the one summary line is written. */
const MISSING_LOG_DELAY = 8000;

export interface UiDeps {
  eager: Eager;
  log: Logger;
  React(): any;
  ReactNative(): any;
  tokens(): any;
  /** Discord's toast module itself. */
  toastsModule(): any;
  toasts: ReturnType<typeof createToastAdapter>;
  /** Discord's constants module (colour tables on older builds). */
  constants(): any;
  getKit(): Kit | null;
  /** Fushicho's Android toast. */
  androidToast(text: string): unknown;
}

export function createUi(deps: UiDeps) {
  const log = deps.log;
  const eager = deps.eager;
  let toastRouteLogged = "";

  // ------------------------------------------------------------ assets
  // Names are looked up among the assets registered so far (read by id from
  // the registry, and recorded as they are registered once registerAsset is
  // hooked). A name that isn't there yet may belong to an asset module
  // Discord hasn't loaded: eager.loadAsset loads those one by one and caches
  // which module registered the name, so later starts load just that one.
  const byName: Record<string, Record<string, number>> = Object.create(null);
  let scanned = 0;
  let hooked: any = null;
  function registry(): any {
    const r = eager.find(eager.filters.byProps("registerAsset", "getAssetByID"));
    if (r && r !== hooked) hookRegistry(r);
    return r;
  }
  function record(name: unknown, type: unknown, id: unknown): void {
    if (typeof name !== "string" || typeof id !== "number") return;
    const types = byName[name] || (byName[name] = Object.create(null));
    const t = typeof type === "string" ? type : "?";
    if (types[t] === undefined) types[t] = id;
  }
  // Assets registered from now on are known at once, without reading the registry by id.
  function hookRegistry(r: any): void {
    hooked = r;
    const original = r.registerAsset;
    if (typeof original !== "function" || original.fushichoAssetHook) return;
    const wrapped: any = function (this: unknown, asset: any) {
      const id = original.apply(this, arguments);
      try {
        if (asset && typeof asset === "object") record(asset.name, asset.type, id);
      } catch (_) {
        /* never changes what Discord gets */
      }
      return id;
    };
    wrapped.fushichoAssetHook = true;
    try {
      r.registerAsset = wrapped;
    } catch (_) {
      /* read-only: reading by id still works */
    }
    if (r.registerAsset !== wrapped) log.info("vendetta: the asset registry can't be hooked; new assets are read from it by id");
  }
  function scan(): void {
    const r = registry();
    if (!r || typeof r.getAssetByID !== "function") return;
    for (let i = 0; i < 50000; i++) {
      const id = scanned + 1;
      let a: any;
      try {
        a = r.getAssetByID(id);
      } catch (_) {
        a = undefined;
      }
      if (!a) return;
      scanned = id;
      if (typeof a.name === "string") record(a.name, a.type, id);
    }
  }
  // Names no asset was found for, logged in one line per start.
  const missing: string[] = [];
  let missLog: (() => void) | null = null;
  let missLogged = false;
  function noteMissing(name: string): void {
    if (missLogged || missing.indexOf(name) !== -1) return;
    missing.push(name);
    if (missLog) missLog();
    missLog = later(function () {
      missLogged = true;
      const shown = missing.slice(0, 20);
      log.info("vendetta: " + missing.length + (missing.length === 1 ? " icon name" : " icon names") + " not found in this Discord (plugins get undefined): " +
        shown.join(", ") + (missing.length > shown.length ? ", ..." : ""));
    }, MISSING_LOG_DELAY);
  }
  // Names already looked for in vain this start: plugins often ask again on every render.
  const absent = new Set<string>();
  function lookUp(name: string): Record<string, number> | undefined {
    if (!byName[name]) scan();
    if (byName[name]) return byName[name];
    if (absent.has(name)) return undefined;
    let ok = false;
    try {
      ok = eager.loadAsset(name, function () {
        if (!byName[name]) scan();
        return !!byName[name];
      });
    } catch (e) {
      log.warn("vendetta: looking for asset " + name + " in modules not loaded yet failed:", errorMessage(e));
    }
    if (ok && byName[name]) return byName[name];
    absent.add(name);
    noteMissing(name);
    return undefined;
  }
  function getAssetIDByName(name: string): number | undefined {
    if (typeof name !== "string") return undefined;
    const types = lookUp(name);
    if (!types) return undefined;
    const RN = deps.ReactNative();
    const ios = RN && RN.Platform && RN.Platform.OS === "ios";
    const order = ios ? ["png", "svg"] : ["svg", "png"];
    for (let i = 0; i < order.length; i++) if (types[order[i]] !== undefined) return types[order[i]];
    const keys = Object.keys(types);
    return keys.length ? types[keys[0]] : undefined;
  }
  // What plugins get for a registered asset: a copy with its id, which the
  // family's assets carry and Discord's don't; the same copy each time.
  const withIds = new WeakMap<object, any>();
  function getAssetByID(id: number): any {
    const r = registry();
    let a: any;
    try {
      a = r && typeof r.getAssetByID === "function" ? r.getAssetByID(id) : undefined;
    } catch (_) {
      a = undefined;
    }
    if (a == null || typeof a !== "object") return a;
    let copy = withIds.get(a);
    if (!copy) {
      copy = Object.assign({}, a, { id: id });
      withIds.set(a, copy);
    }
    return copy;
  }
  function getAssetByName(name: string): any {
    const id = getAssetIDByName(name);
    return id === undefined ? undefined : getAssetByID(id);
  }
  function findAsset(filter: (a: any) => any): any {
    scan();
    for (let id = 1; id <= scanned; id++) {
      const a = getAssetByID(id);
      try {
        if (a && filter(a)) return a;
      } catch (_) {
        /* no match */
      }
    }
    return undefined;
  }
  const assets = {
    getAssetIDByName: getAssetIDByName,
    getAssetByName: getAssetByName,
    getAssetByID: getAssetByID,
    find: findAsset,
    get all() {
      scan();
      const out: any = {};
      Object.keys(byName).forEach(function (n) {
        const id = getAssetIDByName(n);
        if (id !== undefined) out[n] = getAssetByID(id);
      });
      return out;
    },
  };

  // ------------------------------------------------------------ toasts
  const toastsApi: any = {
    showToast: function showToast(content: any, asset?: number): void {
      const text = content == null ? "" : String(content);
      const t = deps.toastsModule();
      if (t) {
        try {
          if (deps.toasts.show(t, text, asset)) {
            routeOnce("Discord's toast");
            return;
          }
        } catch (e) {
          log.warn("vendetta: Discord's toast failed, using Android's:", errorMessage(e));
        }
      }
      routeOnce("Android's toast");
      deps.androidToast(text);
    },
  };
  /** Bunny's shortcut: a "copied" toast with the link icon. */
  toastsApi.showToast.showCopyToClipboard = function (message?: string) {
    const icon = getAssetIDByName("LinkIcon");
    toastsApi.showToast(message || "Copied to clipboard", icon !== undefined ? icon : getAssetIDByName("toast_copy_link"));
  };
  function routeOnce(r: string): void {
    if (toastRouteLogged === r) return;
    toastRouteLogged = r;
    log.info("vendetta: toasts use " + r);
  }

  // ------------------------------------------------------------ components, alerts, colours
  const comps = createComponents({ eager: eager, log: log, React: deps.React, ReactNative: deps.ReactNative, getKit: deps.getKit });
  const alerts = createAlerts({ eager: eager, log: log, React: deps.React, ReactNative: deps.ReactNative, design: comps.design, color: comps.color });
  const colors = createColors({ log: log, tokens: deps.tokens, constants: deps.constants });

  const ui: any = {
    components: comps.proxy,
    toasts: toastsApi,
    alerts: {
      showConfirmationAlert: alerts.showConfirmationAlert,
      showCustomAlert: alerts.showCustomAlert,
      showInputAlert: alerts.showInputAlert,
    },
    assets: assets,
    semanticColors: colors.semanticColors,
    rawColors: colors.rawColors,
  };

  return { ui: ui, components: comps.components, showToast: toastsApi.showToast };
}
