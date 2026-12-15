import type { Logger } from "../logger";
import type { Metro } from "../metro";
import type { Eager, VdFilter } from "./eager";

/**
 * `vendetta.metro.common`: Discord's commonly used modules, each looked up by
 * shape the first time it is read (through the eager finders, so the result
 * lands in the module cache). Where a module may be gone from newer Discord
 * builds there is a fallback of Fushicho's own: `i18n` (Discord moved to a
 * new intl system), `url` (React Native's Linking) and the `stylesheet`
 * helper, which Discord removed long ago.
 */

function keyedFilter(key: string, fn: (m: any) => boolean): VdFilter {
  const f: VdFilter = function (m: any) { return fn(m); };
  f.vdKey = key;
  return f;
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
  function ThemeStore(): any { return first("ThemeStore", [function () { return eager.find(f.byStoreName("ThemeStore")); }]); }

  function resolveColor(value: any): any {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    const t = tokens();
    const resolver = t && (t.internal || t.meta || (t.default && (t.default.internal || t.default.meta)));
    if (!resolver || typeof resolver.resolveSemanticColor !== "function") return value;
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
          const style = sheet[name];
          if (style == null || typeof style !== "object" || Array.isArray(style)) return style;
          const resolved: any = {};
          Object.keys(style).forEach(function (k) { resolved[k] = resolveColor(style[k]); });
          return resolved;
        },
      });
    });
    return out;
  }

  // Discord's old i18n module, or a stand-in whose Messages are their own keys.
  let i18nStub: any = null;
  function i18n(): any {
    const real = first("i18n", [function () {
      const m = eager.find(f.byProps("Messages"));
      return m && m.Messages && typeof m.Messages === "object" ? m : undefined;
    }]);
    if (real) return real;
    if (!i18nStub) {
      const messages = typeof Proxy === "function"
        ? new Proxy({}, { get: function (_t, p) { return typeof p === "string" ? p : undefined; } })
        : {};
      i18nStub = { Messages: messages, getLocale: function () { return "en-US"; }, fushichoStub: true };
    }
    return i18nStub;
  }

  function url(): any {
    const real = first("url", [props("openURL", "openDeeplink")]);
    if (real) return real;
    const RN = ReactNative();
    const Linking = RN && RN.Linking;
    if (!Linking || typeof Linking.openURL !== "function") return undefined;
    return {
      openURL: function (u: string) { return Linking.openURL(u); },
      openDeeplink: function (u: string) { return Linking.openURL(u); },
      fushichoFallback: true,
    };
  }

  function toasts(): any {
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
    constants: function () { return first("constants", [props("Fonts", "Permissions")]); },
    channels: function () { return first("channels", [props("getVoiceChannelId")]); },
    i18n: i18n,
    url: url,
    toasts: toasts,
    clipboard: function () { return first("clipboard", [props("setString", "getString")]); },
    assets: function () { return first("assets", [props("registerAsset", "getAssetByID")]); },
    invites: function () { return first("invites", [props("acceptInviteAndTransitionToInviteChannel")]); },
    commands: function () { return first("commands", [props("getBuiltInCommands")]); },
    navigation: function () { return first("navigation", [props("pushLazy")]); },
    navigationStack: function () { return first("navigationStack", [props("createStackNavigator")]); },
    NavigationNative: function () { return first("NavigationNative", [props("NavigationContainer", "useNavigation"), props("useNavigation", "useRoute")]); },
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
  };
}
