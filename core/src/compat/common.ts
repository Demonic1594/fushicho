import type { Logger } from "../logger";
import type { Metro } from "../metro";
import { keyed, type Eager, type VdFilter } from "./eager";
import { createLinks } from "./links";
import { createToastAdapter } from "./toasts";

/**
 * `vendetta.metro.common`: Discord's commonly used modules, each looked up by
 * shape the first time it is read (through the eager finders, so the result
 * lands in the module cache). Where a module may be gone from newer Discord
 * builds there is a fallback of Fushicho's own: `i18n` (Discord moved to a
 * new intl system: `Messages.KEY` is looked up there, see i18n below), `url`
 * (links.ts: Discord links open inside Discord, others through React
 * Native's Linking) and the `stylesheet` helper, which Discord removed long
 * ago. `toasts` is Discord's module with an `open` that takes both of the
 * forms plugins use (toasts.ts).
 */

function keyedFilter(key: string, fn: (m: any) => boolean): VdFilter {
  return keyed(function (m: any) { return fn(m); }, key);
}

function fnProp(m: any, key: string): boolean {
  try {
    return m != null && typeof m[key] === "function";
  } catch (_) {
    return false;
  }
}

export interface CommonDeps {
  eager: Eager;
  metro: Metro;
  log: Logger;
  /** What plugins get for a module (typography.ts); identity when left out. */
  guard?: <T>(value: T) => T;
  /** What plugins get as NavigationNative (pages.ts: pushes of VendettaCustomPage); identity when left out. */
  wrapNavigationNative?: (mod: any) => any;
}

export function createCommon(deps: CommonDeps) {
  const eager = deps.eager;
  const f = eager.filters;
  const found: Record<string, any> = Object.create(null);

  function first(name: string, finders: Array<() => any>): any {
    if (found[name] !== undefined) return found[name];
    for (let i = 0; i < finders.length; i++) {
      let v: any;
      try {
        v = finders[i]();
      } catch (e) {
        deps.log.warn("vendetta: looking up common." + name + " failed:", e);
        v = undefined;
      }
      if (v != null) {
        found[name] = v;
        return v;
      }
    }
    return undefined;
  }

  const props = function (...p: string[]) { return function () { return eager.find(f.byProps.apply(null, p)); }; };

  function React(): any { return first("React", [props("createElement", "useState")]); }
  function ReactNative(): any { return first("ReactNative", [props("AppRegistry", "View"), props("View", "Text", "ScrollView")]); }

  function tokens(): any { return first("tokens", [props("colors", "unsafe_rawColors"), props("SemanticColor")]); }
  function ThemeStore(): any { return first("ThemeStore", [function () { return eager.findStore("ThemeStore"); }]); }

  function colorResolver(): any {
    const t = tokens();
    return t && (t.internal || t.meta || (t.default && (t.default.internal || t.default.meta)));
  }

  function resolveColor(value: any): any {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    const resolver = colorResolver();
    if (!resolver || typeof resolver.resolveSemanticColor !== "function") return value;
    if (typeof resolver.isSemanticColor === "function") {
      try {
        if (!resolver.isSemanticColor(value)) return value;
      } catch (_) {
        /* resolve it anyway */
      }
    }
    let theme = "dark";
    try {
      const ts = ThemeStore();
      if (ts && typeof ts.theme === "string") theme = ts.theme;
    } catch (_) {
      /* dark */
    }
    try {
      const c = resolver.resolveSemanticColor(theme, value);
      return typeof c === "string" && c ? c : value;
    } catch (_) {
      return value;
    }
  }

  /**
   * Fushicho's own createThemedStyleSheet: a style sheet whose colour values
   * may be Discord's semantic colour tokens; reading a style resolves them for
   * the current theme.
   */
  function createThemedStyleSheet(sheet: any): any {
    const out: any = {};
    if (sheet == null || typeof sheet !== "object") return out;
    Object.keys(sheet).forEach(function (name) {
      Object.defineProperty(out, name, {
        enumerable: true,
        configurable: true,
        get: function () {
          let style = sheet[name];
          if (Array.isArray(style)) {
            // A list of styles: merged first, as React Native's StyleSheet.flatten does.
            const RN = ReactNative();
            const flatten = RN && RN.StyleSheet && RN.StyleSheet.flatten;
            style = typeof flatten === "function" ? flatten(style) : style.reduce(function (acc: any, s: any) {
              if (s && typeof s === "object") Object.keys(s).forEach(function (k) { acc[k] = s[k]; });
              return acc;
            }, {});
          }
          if (style == null || typeof style !== "object") return style;
          const resolved: any = {};
          Object.keys(style).forEach(function (k) { resolved[k] = resolveColor(style[k]); });
          return resolved;
        },
      });
    });
    return out;
  }

  /**
   * `i18n`: Discord's old i18n module (`Messages` and `getLocale`) when this
   * build still has one.
   * Otherwise Fushicho's stand-in over Discord's intl system: `Messages.KEY`
   * is the message's text in the user's language, found by the key's hash
   * (`runtimeHashMessageKey`) in Discord's message table (`t`) and read with
   * `intl.string` (or `formatToPlainString`). A key that can't be resolved
   * reads as the key itself, so plugins never get undefined or an exception
   * for a label. Texts are kept per key until Discord's language changes.
   *
   * UNVERIFIED ON A DEVICE: the intl module shapes (a module with `intl` and
   * `t`, one with `runtimeHashMessageKey`) follow what maintained plugins read
   * on current Discord (ideas only).
   */
  let i18nStub: any = null;
  let intlState: { intl: any; t: any; hash: (k: string) => string } | null | undefined;
  let intlLogged = false;
  let textsFor: unknown; // the language the kept texts are in
  function intlParts(): { intl: any; t: any; hash: (k: string) => string } | null {
    if (intlState) return intlState;
    let m: any;
    let h: any;
    try {
      m = eager.find(f.byProps("intl", "t"));
      h = eager.find(f.byProps("runtimeHashMessageKey"));
    } catch (_) {
      m = undefined;
    }
    const intl = m && m.intl;
    const hash = h && h.runtimeHashMessageKey;
    if (intl && (typeof intl.string === "function" || typeof intl.formatToPlainString === "function") && m.t && typeof hash === "function") {
      intlState = { intl: intl, t: m.t, hash: hash };
      if (!intlLogged) deps.log.info("vendetta: common.i18n reads Discord's intl messages");
      intlLogged = true;
      return intlState;
    }
    if (!intlLogged) {
      intlLogged = true;
      deps.log.warn("vendetta: common.i18n: neither Discord's old i18n nor its intl messages were found (" +
        (intl ? "intl found" : "no intl") + ", " + (typeof hash === "function" ? "hash found" : "no runtimeHashMessageKey") +
        "); Messages.KEY reads as the key until they load");
    }
    return null; // looked up again next time: the modules may load later
  }
  function message(key: string, cache: Record<string, string>): string {
    const parts = intlParts();
    if (!parts) return key;
    const locale = parts.intl.currentLocale;
    if (locale !== textsFor) {
      textsFor = locale;
      Object.keys(cache).forEach(function (k) { delete cache[k]; });
    }
    if (cache[key] !== undefined) return cache[key];
    let text: any;
    try {
      const msg = parts.t[parts.hash(key)];
      if (msg != null) {
        text = typeof parts.intl.string === "function" ? parts.intl.string(msg) : undefined;
        if (typeof text !== "string" && typeof parts.intl.formatToPlainString === "function") text = parts.intl.formatToPlainString(msg, {});
      }
    } catch (_) {
      text = undefined;
    }
    if (typeof text !== "string") return key; // not kept: Discord may load the message later
    cache[key] = text;
    return text;
  }
  function i18n(): any {
    // Discord's old i18n module has Messages and getLocale; another module
    // with a `Messages` object (a plugin's, a library's) isn't taken for it.
    const real = first("i18n", [function () {
      const m = eager.find(f.byProps("Messages", "getLocale"));
      return m && m.Messages && typeof m.Messages === "object" && typeof m.getLocale === "function" ? m : undefined;
    }]);
    if (real) return real;
    if (!i18nStub) {
      const cache: Record<string, string> = Object.create(null);
      const messages = new Proxy({}, {
        get: function (_t, p) { return typeof p === "string" ? message(p, cache) : undefined; },
        has: function (_t, p) { return typeof p === "string"; },
      });
      i18nStub = {
        Messages: messages,
        getLocale: function () {
          const parts = intlParts();
          const l = parts && parts.intl && parts.intl.currentLocale;
          return typeof l === "string" && l ? l : "en-US";
        },
        get intl() { const parts = intlParts(); return parts ? parts.intl : undefined; },
        fushichoStub: true,
      };
    }
    return i18nStub;
  }

  const links = createLinks({ eager: eager, metro: deps.metro, log: deps.log, ReactNative: ReactNative });
  function url(): any {
    return links.url();
  }

  const toastAdapter = createToastAdapter({ log: deps.log, React: React, ReactNative: ReactNative });
  function discordToasts(): any {
    return first("toasts", [
      function () {
        const m = deps.metro.findByPath("modules/toast/native/ToastActionCreators.tsx");
        return fnProp(m, "open") && fnProp(m, "close") ? m : undefined;
      },
      function () {
        return eager.find(keyedFilter("common:toasts", function (m: any) {
          if (!fnProp(m, "open") || !fnProp(m, "close")) return false;
          try {
            return Object.keys(m).length <= 4;
          } catch (_) {
            return false;
          }
        }));
      },
    ]);
  }

  const common: any = {};
  const getters: Record<string, () => any> = {
    React: React,
    ReactNative: ReactNative,
    FluxDispatcher: function () { return first("FluxDispatcher", [props("_interceptors", "dispatch"), props("_currentDispatchActionType"), props("dispatch", "subscribe", "unsubscribe", "register")]); },
    Flux: function () { return first("Flux", [props("connectStores")]); },
    constants: function () { const c = first("constants", [props("Fonts", "Permissions")]); return deps.guard ? deps.guard(c) : c; },
    channels: function () { return first("channels", [props("getVoiceChannelId")]); },
    i18n: i18n,
    url: url,
    toasts: function () { return toastAdapter.adapt(discordToasts()); },
    clipboard: function () { return first("clipboard", [props("setString", "getString"), props("setString")]); },
    assets: function () { return first("assets", [props("registerAsset", "getAssetByID")]); },
    invites: function () { return first("invites", [props("acceptInviteAndTransitionToInviteChannel")]); },
    commands: function () { return first("commands", [props("getBuiltInCommands")]); },
    navigation: function () { return first("navigation", [props("pushLazy")]); },
    navigationStack: function () { return first("navigationStack", [props("createStackNavigator")]); },
    NavigationNative: function () {
      const m = first("NavigationNative", [props("NavigationContainer", "useNavigation"), props("useNavigation", "useRoute")]);
      return deps.wrapNavigationNative ? deps.wrapNavigationNative(m) : m;
    },
    moment: function () { return first("moment", [props("isMoment")]); },
    chroma: function () { return first("chroma", [props("brewer")]); },
    lodash: function () { return first("lodash", [props("debounce", "throttle", "cloneDeep")]); },
    util: function () { return first("util", [props("inspect", "inherits", "format")]); },
  };
  Object.keys(getters).forEach(function (name) {
    Object.defineProperty(common, name, { enumerable: true, configurable: false, get: getters[name] });
  });
  Object.defineProperty(common, "stylesheet", { enumerable: true, value: Object.freeze({ createThemedStyleSheet: createThemedStyleSheet }) });
  Object.freeze(common);

  return {
    common: common,
    React: React,
    ReactNative: ReactNative,
    tokens: tokens,
    resolveColor: resolveColor,
    /** Discord's toast module itself (not the plugin view), and the toast helpers. */
    discordToasts: discordToasts,
    toastAdapter: toastAdapter,
  };
}
