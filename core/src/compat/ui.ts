import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import { errorMessage } from "../util";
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
  function registry(): any {
    return eager.find(eager.filters.byProps("registerAsset", "getAssetByID"));
  }
  const byName: Record<string, Record<string, number>> = Object.create(null);
  let scanned = 0;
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
      if (typeof a.name === "string") {
        const types = byName[a.name] || (byName[a.name] = Object.create(null));
        const type = typeof a.type === "string" ? a.type : "?";
        if (types[type] === undefined) types[type] = id;
      }
    }
  }
  function getAssetIDByName(name: string): number | undefined {
    if (typeof name !== "string") return undefined;
    if (!byName[name]) scan();
    const types = byName[name];
    if (!types) return undefined;
    const RN = deps.ReactNative();
    const ios = RN && RN.Platform && RN.Platform.OS === "ios";
    const order = ios ? ["png", "svg"] : ["svg", "png"];
    for (let i = 0; i < order.length; i++) if (types[order[i]] !== undefined) return types[order[i]];
    const keys = Object.keys(types);
    return keys.length ? types[keys[0]] : undefined;
  }
  function getAssetByID(id: number): any {
    const r = registry();
    try {
      return r && typeof r.getAssetByID === "function" ? r.getAssetByID(id) : undefined;
    } catch (_) {
      return undefined;
    }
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
