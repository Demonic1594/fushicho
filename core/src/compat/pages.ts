import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import { errorMessage } from "../util";

/**
 * Pages that Vendetta-format plugins open themselves:
 *
 *   navigation.push("VendettaCustomPage", { title, render: Component, headerRight })
 *
 * (`navigation.navigate` with the same route too). Written for Fushicho from
 * how the Vendetta family behaves (ideas only, no code taken):
 *
 *  - Settings > Fushicho registers a hidden route of that name next to its
 *    own (ui/settings.ts; no row shows it). Its screen renders
 *    `params.render` inside Fushicho's error boundary and hands the other
 *    params (title, headerRight, ...) to `navigation.setOptions`.
 *    `noErrorBoundary` is accepted and ignored: the page always gets the
 *    boundary, so a broken page can't close Discord.
 *  - When the route isn't there (this Discord's settings route table wasn't
 *    found, or the navigator doesn't list the route), a push made from a
 *    Vendetta plugin's settings page opens the page inside that settings page
 *    instead, with a Back row and the back button. For that, the
 *    `NavigationNative` plugins get from `vendetta.metro.common` hands out a
 *    navigation object whose push/navigate notice the route; everything else
 *    goes to Discord's navigation unchanged.
 *
 * UNVERIFIED ON A DEVICE: that Discord 357's settings navigator takes routes
 * from SETTING_RENDERER_CONFIG the way it does for Fushicho's own pages.
 */

export const CUSTOM_PAGE_ROUTE = "VendettaCustomPage";

// The params of a page pushed without any: one object, so the header effect
// (whose setOptions re-renders the screen) doesn't run again on every render.
const NO_PARAMS = Object.freeze({});

export interface PagesDeps {
  log: Logger;
  React(): any;
  getKit(): Kit | null;
  /** True when Settings registered the route (ui/settings.ts). */
  routeAdded(): boolean;
}

interface Host {
  open(params: any): void;
}

/** What a page's params give `setOptions`: everything but the component and the boundary switch. */
export function optionsOf(params: any): any {
  const out: any = {};
  if (params == null || typeof params !== "object") return out;
  Object.keys(params).forEach(function (k) {
    if (k !== "render" && k !== "noErrorBoundary") out[k] = params[k];
  });
  return out;
}

export function isComponent(c: unknown): boolean {
  // A function, or React's memo/lazy/forwardRef objects.
  return typeof c === "function" || (c != null && typeof c === "object" && (c as any).$$typeof !== undefined);
}

function routeNameOf(args: any[]): string | undefined {
  const a = args[0];
  if (typeof a === "string") return a;
  if (a != null && typeof a === "object" && typeof a.name === "string") return a.name;
  return undefined;
}

function paramsOf(args: any[]): any {
  const a = args[0];
  if (a != null && typeof a === "object" && typeof a.name === "string") return a.params;
  return args[1];
}

export function createCustomPages(deps: PagesDeps) {
  const log = deps.log;
  let Context: any = null;
  let contextFor: any = null;
  let fallbackLogged = false;

  function context(React: any): any {
    if (!React || typeof React.createContext !== "function") return null;
    if (contextFor !== React) {
      contextFor = React;
      Context = React.createContext(null);
    }
    return Context;
  }

  /** The page itself: the plugin's component in Fushicho's boundary (and Suspense, for React.lazy pages). */
  function body(k: Kit, params: any): any {
    const h = k.h;
    const title = params && typeof params.title === "string" ? params.title : "";
    const what = title ? "The " + title + " page" : "A Vendetta plugin's page";
    const C = params ? params.render : undefined;
    let inner: any;
    if (isComponent(C)) {
      inner = h(C, null);
      const S = k.React.Suspense;
      if (S) inner = h(S, { fallback: null }, inner);
    } else {
      inner = k.text("This page has nothing to show (the plugin gave no render component).", "muted", "empty");
    }
    return h(k.Boundary, { what: what }, inner);
  }

  function setOptions(navigation: any, params: any): void {
    if (!navigation || typeof navigation.setOptions !== "function") return;
    try {
      navigation.setOptions(optionsOf(params));
    } catch (e) {
      log.warn("vendetta: setting a page's header failed:", errorMessage(e));
    }
  }

  // ------------------------------------------------------------ the route's screen
  let Screen: any = null;
  function screen(): any {
    if (Screen) return Screen;
    const kit = deps.getKit();
    if (!kit) return null;
    const k: Kit = kit;
    const N = k.NavigationNative;
    const useNavigation = N && typeof N.useNavigation === "function" ? N.useNavigation : null;
    const useRoute = N && typeof N.useRoute === "function" ? N.useRoute : null;
    Screen = function VendettaCustomPage(props: any) {
      // React Navigation passes navigation and route; the hooks are the fallback.
      // Called on every render when they exist, so the hook order stays the same.
      let hooked: any = null;
      let route: any = props && props.route;
      if (useNavigation) {
        try {
          hooked = useNavigation();
        } catch (_) {
          hooked = null;
        }
      }
      if (useRoute) {
        try {
          const r = useRoute();
          if (!route) route = r;
        } catch (_) {
          /* not in a navigator */
        }
      }
      const navigation = (props && props.navigation) || hooked;
      const params = (route && route.params) || NO_PARAMS;
      k.React.useEffect(function () { setOptions(navigation, params); }, [navigation, params]);
      return body(k, params);
    };
    return Screen;
  }

  // ------------------------------------------------------------ the fallback: inside the plugin's settings page
  /** False when a push of the route would do nothing (React Navigation only logs an unhandled action). */
  function routeUsable(navigation: any): boolean {
    if (!deps.routeAdded()) return false;
    let names: unknown;
    try {
      const state = typeof navigation.getState === "function" ? navigation.getState() : null;
      names = state && state.routeNames;
    } catch (_) {
      names = undefined;
    }
    return !Array.isArray(names) || names.indexOf(CUSTOM_PAGE_ROUTE) !== -1;
  }

  // One wrapper per navigation object and host, so a component's effects don't run again for nothing.
  const wrappers = new WeakMap<object, { host: Host; nav: any }>();
  function wrapNavigation(navigation: any, host: Host | null): any {
    if (!host || navigation == null || typeof navigation !== "object") return navigation;
    const known = wrappers.get(navigation);
    if (known && known.host === host) return known.nav;
    const nav = Object.create(navigation);
    const intercept = function (method: string) {
      return function () {
        const args = Array.prototype.slice.call(arguments);
        if (routeNameOf(args) === CUSTOM_PAGE_ROUTE && !routeUsable(navigation)) {
          if (!fallbackLogged) {
            fallbackLogged = true;
            log.info("vendetta: " + CUSTOM_PAGE_ROUTE + " isn't a route in this Discord's settings; plugin pages open inside the plugin's settings page");
          }
          host.open(paramsOf(args));
          return undefined;
        }
        const fn = navigation[method];
        return typeof fn === "function" ? fn.apply(navigation, args) : undefined;
      };
    };
    nav.push = intercept("push");
    nav.navigate = intercept("navigate");
    wrappers.set(navigation, { host: host, nav: nav });
    return nav;
  }

  /** `vendetta.metro.common.NavigationNative`: Discord's module, with a useNavigation that knows the fallback. */
  let wrappedFor: any = null;
  let wrappedModule: any = null;
  function wrapNavigationNative(mod: any): any {
    if (mod == null || typeof mod !== "object" || typeof mod.useNavigation !== "function") return mod;
    if (wrappedFor === mod) return wrappedModule;
    const out: any = {};
    let names: string[] = [];
    try {
      names = Object.getOwnPropertyNames(mod);
    } catch (_) {
      return mod;
    }
    names.forEach(function (name) {
      if (name === "useNavigation") return;
      Object.defineProperty(out, name, { enumerable: true, configurable: true, get: function () { return mod[name]; } });
    });
    out.useNavigation = function useNavigation(this: unknown) {
      const navigation = mod.useNavigation.apply(this, arguments);
      const Ctx = context(deps.React());
      const host = Ctx ? deps.React().useContext(Ctx) : null;
      return wrapNavigation(navigation, host);
    };
    wrappedFor = mod;
    wrappedModule = out;
    return out;
  }

  /**
   * Wraps a Vendetta plugin's settings component: pages it opens while the
   * route is missing show here, one over the other, until Back.
   */
  function host(k: Kit, title: string, children: any): any {
    const Ctx = context(k.React);
    if (!Ctx) return children;
    return k.h(PageHost, { k: k, title: title, Ctx: Ctx }, children);
  }

  function PageHost(props: any) {
    const k: Kit = props.k;
    const React = k.React;
    const h = k.h;
    const st = React.useState([]);
    const stack: any[] = st[0];
    const setStack = st[1];
    // The value plugins' useNavigation reads: made once per host.
    const ref = React.useState(function () {
      return {
        open: function (params: any) {
          setStack(function (s: any[]) { return s.concat([params == null ? {} : params]); });
        },
      };
    });
    const value: Host = ref[0];
    const N = k.NavigationNative;
    let navigation: any = null;
    if (N && typeof N.useNavigation === "function") {
      try {
        navigation = N.useNavigation();
      } catch (_) {
        navigation = null;
      }
    }
    const top = stack.length ? stack[stack.length - 1] : null;
    const back = function () { setStack(function (s: any[]) { return s.slice(0, -1); }); };
    // The header follows the open page; back on the settings page it gets the plugin's name again.
    const mem = React.useState(function () { return { shown: false }; })[0];
    React.useEffect(function () {
      if (top) {
        mem.shown = true;
        setOptions(navigation, top);
      } else if (mem.shown) {
        mem.shown = false;
        setOptions(navigation, { title: props.title });
      }
    }, [navigation, top]);
    const depth = stack.length;
    React.useEffect(function () {
      const BH = k.BackHandler;
      if (!depth || !BH || typeof BH.addEventListener !== "function") return undefined;
      let sub: any;
      const onBack = function () { back(); return true; };
      try {
        sub = BH.addEventListener("hardwareBackPress", onBack);
      } catch (_) {
        return undefined;
      }
      return function () {
        try {
          if (sub && typeof sub.remove === "function") sub.remove();
        } catch (_) {
          /* ignore */
        }
      };
    }, [depth]);
    if (!top) return h(props.Ctx.Provider, { value: value }, props.children);
    const backTo = stack.length > 1 && typeof stack[stack.length - 2].title === "string" ? stack[stack.length - 2].title : props.title;
    return h(props.Ctx.Provider, { value: value },
      k.group("vd-page-back", undefined, [k.row({ key: "vd-page-back", label: "Back", subLabel: "To " + backTo, icon: k.icon("ArrowLargeLeftIcon"), onPress: back })]),
      h(React.Fragment || "View", { key: "vd-page:" + depth }, body(k, top)));
  }

  return {
    route: CUSTOM_PAGE_ROUTE,
    /** The route's screen component (null until the UI kit exists). */
    screen: screen,
    wrapNavigationNative: wrapNavigationNative,
    host: host,
  };
}
