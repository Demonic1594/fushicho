// Builds the source of a fake Discord bundle with the same shape as a Metro
// production bundle: prelude vars, the Metro runtime, `__d(...)` module
// definitions, then the boot calls `__r(InitializeCore)` and `__r(main)`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const runtimeSource = readFileSync(join(here, "..", "fixtures", "metro-runtime.js"), "utf8");

export const IDS = {
  main: 0,
  initializeCore: 1,
  reactNative: 2,
  toastAndroid: 3,
  nativeModules: 4,
  xhr: 5,
  react: 6,
  rendererConfig: 7,
  overview: 8,
  navigation: 9,
  userStore: 10,
  throwing: 11,
  primitive: 12,
  nullExports: 13,
  hostileProxy: 14,
  globalExport: 15,
  lazy: 16,
  alert: 17,
  accessibility: 18,
  esmComponent: 19,
  fakeStore: 20,
  design: 21,
  tokens: 22,
  themeStore: 23,
  navigationNative: 24,
  assets: 25,
  svg: 26,
  fireIcon: 27,
  formSwitch: 28,
  segmentModule: 100,
};

const MODULES = {
  [IDS.initializeCore]: `
    global.__fbGenNativeModule = function genModule() { return null; };
    __test.installTimers();
    Object.defineProperty(global, "XMLHttpRequest", {
      configurable: true, enumerable: true,
      get: function () {
        var v = require(${IDS.xhr}).default;
        Object.defineProperty(global, "XMLHttpRequest", { value: v, writable: true, configurable: true, enumerable: true });
        return v;
      },
      set: function (v) { Object.defineProperty(global, "XMLHttpRequest", { value: v, writable: true, configurable: true, enumerable: true }); }
    });
    global.fetch = __test.makeFetch();
    __test.initializeCoreRan = true;`,
  [IDS.reactNative]: `
    module.exports = {
      get ToastAndroid() { return require(${IDS.toastAndroid}); },
      get NativeModules() { return require(${IDS.nativeModules}); },
      get Alert() { return require(${IDS.alert}); },
      get AccessibilityInfo() { return require(${IDS.accessibility}).default; },
      View: "View", Text: "Text", ScrollView: "ScrollView", Switch: "Switch", Pressable: "Pressable",
      Image: "Image", TextInput: "TextInput", Platform: { OS: "android" },
      Linking: { openURL: function (url) { (__test.opened || (__test.opened = [])).push(url); return Promise.resolve(true); } },
      AppState: {
        currentState: "active",
        addEventListener: function (ev, fn) {
          var list = __test.appStateHandlers || (__test.appStateHandlers = []);
          list.push([ev, fn]);
          return { remove: function () { for (var i = 0; i < list.length; i++) if (list[i][1] === fn) { list.splice(i, 1); return; } } };
        },
      },
      BackHandler: {
        addEventListener: function (ev, fn) {
          var list = __test.backHandlers || (__test.backHandlers = []);
          list.push(fn);
          return { remove: function () { var i = list.indexOf(fn); if (i !== -1) list.splice(i, 1); } };
        },
      },
      get Share() {
        if (__test.options.noShare) return undefined;
        return { share: function (o) { (__test.shared || (__test.shared = [])).push(o); return Promise.resolve({ action: "sharedAction" }); } };
      },
    };
    // Like the real one: lets the Vendetta React Native lookup hit without walking modules.
    if (__test.options.appRegistry) module.exports.AppRegistry = { registerComponent: function () {} };`,
  [IDS.toastAndroid]: `
    module.exports = { SHORT: 0, LONG: 1, show: function (msg, d) { __test.toasts.push(String(msg)); } };`,
  [IDS.nativeModules]: `
    module.exports = {
      get FileReaderModule() {
        var loc = __test.options.nativeModuleLocation || "rn";
        return loc === "rn" ? __test.fileReaderModule : undefined;
      },
    };`,
  [IDS.xhr]: `
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.default = __test.XMLHttpRequest;`,
  [IDS.react]: `module.exports = __test.React;`,
  [IDS.rendererConfig]: `
    exports.SETTING_RENDERER_CONFIG = { ACCOUNT: { type: "route", title: function () { return "Account"; } } };`,
  [IDS.overview]: `
    Object.defineProperty(exports, "__esModule", { value: true });
    var React = require(${IDS.react});
    var node = { sections: [{ label: "User Settings", settings: ["ACCOUNT", "PRIVACY"] }, { label: "App", settings: ["APPEARANCE"] }] };
    __test.overviewNode = node;
    exports.default = function SettingsOverviewScreen() {
      return React.createElement("Wrapper", null, React.createElement("SettingsList", { node: node }));
    };`,
  [IDS.navigation]: `
    module.exports = { getRootNavigationRef: function () {
      return { isReady: function () { return true; }, navigate: function (r) { __test.navigations.push(r); } };
    } };`,
  [IDS.userStore]: `
    function Store() { this._dispatchToken = "ID_1"; }
    Store.prototype.getName = function () { return "UserStore"; };
    Store.prototype.addChangeListener = function () {};
    Store.prototype.getCurrentUser = function () { return { id: "1" }; };
    module.exports = new Store();`,
  [IDS.throwing]: `throw new Error("module 11 is broken");`,
  [IDS.primitive]: `module.exports = 42;`,
  [IDS.nullExports]: `module.exports = null;`,
  [IDS.hostileProxy]: `
    module.exports = new Proxy({}, {
      has: function () { throw new Error("has trap"); },
      get: function () { throw new Error("get trap"); },
      ownKeys: function () { throw new Error("ownKeys trap"); },
    });`,
  [IDS.globalExport]: `module.exports = global;`,
  [IDS.lazy]: `module.exports = { lazyThing: true };`,
  [IDS.alert]: `
    module.exports = { alert: function (title, message, buttons, options) { __test.alerts.push({ title: title, message: message, buttons: buttons, options: options }); } };`,
  [IDS.accessibility]: `
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.default = { isReduceMotionEnabled: function () { return Promise.resolve(false); }, addEventListener: function () {} };`,
  [IDS.esmComponent]: `
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.default = function UserProfile() { return null; };
    exports.helper = 1;`,
  [IDS.fakeStore]: `
    module.exports = { getName: function () { throw new Error("not a store"); } };`,
  // Discord's design system barrel (design/native.tsx): components that render
  // host elements named after them, so tests can find them in the tree.
  [IDS.design]: `
    var React = require(${IDS.react});
    function host(name) { var c = function (props) { return React.createElement(name, props); }; c.displayName = name; return c; }
    if (__test.options.noDesign) { module.exports = { unrelated: 1 }; } else {
      var TableRow = host("TableRow");
      TableRow.Icon = host("TableRowIcon");
      module.exports = {
        TableRow: TableRow, TableRowGroup: host("TableRowGroup"), TableSwitchRow: host("TableSwitchRow"),
        TableRadioGroup: host("TableRadioGroup"), TableRadioRow: host("TableRadioRow"), Stack: host("Stack"),
        Text: host("DText"), TextInput: host("DTextInput"), Button: host("Button"),
      };
    }`,
  [IDS.formSwitch]: `
    var React = require(${IDS.react});
    module.exports = __test.options.noDesign ? {} : { FormSwitch: function (p) { return React.createElement("FormSwitch", p); } };`,
  [IDS.tokens]: `
    function tok(n) { return { token: n }; }
    module.exports = __test.options.noTokens ? {} : {
      colors: { TEXT_DEFAULT: tok("TEXT_DEFAULT"), TEXT_MUTED: tok("TEXT_MUTED"), INTERACTIVE_ICON_DEFAULT: tok("INTERACTIVE_ICON_DEFAULT"),
        TEXT_FEEDBACK_CRITICAL: tok("TEXT_FEEDBACK_CRITICAL"), BACKGROUND_BASE_LOWER: tok("BACKGROUND_BASE_LOWER"), CARD_BACKGROUND_DEFAULT: tok("CARD_BACKGROUND_DEFAULT") },
      unsafe_rawColors: {},
      internal: { resolveSemanticColor: function (theme, t) { return theme + ":" + t.token; } },
    };`,
  [IDS.themeStore]: `
    function ThemeStore() { this.theme = "dark"; this._dispatchToken = "ID_2"; }
    ThemeStore.prototype.getName = function () { return "ThemeStore"; };
    module.exports = new ThemeStore();`,
  [IDS.navigationNative]: `
    __test.navigation = {
      pushes: [], options: [],
      push: function (route, params) { if (__test.options.pushThrows) throw new Error("no such route"); this.pushes.push({ route: route, params: params }); },
      setOptions: function (o) { this.options.push(o); },
    };
    if (__test.options.routeNames) __test.navigation.getState = function () { return { routeNames: __test.options.routeNames, routes: [] }; };
    module.exports = __test.options.noNavigation ? {} : {
      NavigationContainer: {},
      useNavigation: function () { if (__test.options.navThrows) throw new Error("not in a navigator"); return __test.navigation; },
      useRoute: function () { return { params: {} }; },
    };`,
  [IDS.assets]: `
    var list = [];
    module.exports = {
      registerAsset: function (a) { list.push(a); return list.length; },
      getAssetByID: function (id) { return list[id - 1]; },
    };
    ["PuzzlePieceIcon", "ShieldIcon", "WrenchIcon", "FileIcon", "CircleInformationIcon", "RetryIcon", "TrashIcon", "CircleErrorIcon", "LinkIcon"].forEach(function (n) {
      module.exports.registerAsset({ name: n, type: "png" });
      module.exports.registerAsset({ name: n, type: "svg" });
    });
    if (__test.options.fireAsset) module.exports.registerAsset({ name: "FireIcon", type: "svg" });`,
  [IDS.svg]: `
    var React = require(${IDS.react});
    function host(name) { return function (props) { return React.createElement(name, props); }; }
    var Svg = host("Svg");
    module.exports = __test.options.noSvg ? {} : { Svg: Svg, Path: host("Path"), Circle: host("Circle"), G: host("G"), default: Svg };`,
  [IDS.fireIcon]: `
    var React = require(${IDS.react});
    module.exports = __test.options.fireComponent ? { FireIcon: function FireIcon(p) { return React.createElement("DiscordFireIcon", p); } } : {};`,
};

const MAIN_REQUIRES = [
  IDS.reactNative, IDS.xhr, IDS.react, IDS.rendererConfig, IDS.overview, IDS.navigation, IDS.userStore,
  IDS.primitive, IDS.nullExports, IDS.hostileProxy, IDS.globalExport, IDS.alert, IDS.accessibility,
  IDS.esmComponent, IDS.fakeStore, IDS.design, IDS.formSwitch, IDS.tokens, IDS.themeStore, IDS.navigationNative,
  IDS.assets, IDS.svg, IDS.fireIcon,
];

/**
 * @param {object} o
 * @param {string} [o.prefix] value of __METRO_GLOBAL_PREFIX__
 * @param {boolean} [o.modern] metro >= 0.88 (prefixed __r)
 * @param {boolean} [o.guard] production Metro's guarded require (errors go to ErrorUtils, not thrown)
 * @param {boolean} [o.hermesVars] emulate Hermes' handling of the prelude's `var`
 * @param {string} [o.mainExtra] extra code at the end of the main module
 * @param {Array<{id:number, code:string, deps?:number[]}>} [o.extraModules] `deps` is the module's dependency map (default [])
 */
export function makeBundle(o = {}) {
  const P = o.prefix || "";
  const R = o.modern ? P : "";
  const parts = [];
  if (o.hermesVars) {
    // What Hermes does with a later script's top-level `var` when the global
    // already has an accessor: it replaces it with a plain, non-configurable
    // property and never calls the setter (seen with the Hermes 0.12 shell).
    parts.push(`Object.defineProperty(globalThis, "__METRO_GLOBAL_PREFIX__", { value: ${JSON.stringify(P)}, writable: true, enumerable: true, configurable: false });`);
    parts.push(`var __BUNDLE_START_TIME__=Date.now(),__DEV__=false,process=globalThis.process||{};`);
  } else {
    parts.push(`var __BUNDLE_START_TIME__=Date.now(),__DEV__=false,process=globalThis.process||{},__METRO_GLOBAL_PREFIX__=${JSON.stringify(P)};`);
  }
  parts.push(`globalThis.__METRO_TEST_MODERN__=${o.modern ? "true" : "false"};`);
  parts.push(`globalThis.__METRO_TEST_GUARD__=${o.guard ? "true" : "false"};`);
  parts.push(runtimeSource);
  const define = (id, body, deps) =>
    `${P}__d(function (global, require, _importDefault, _importAll, module, exports, _dependencyMap) {${body}\n}, ${id}, ${JSON.stringify(deps || [])});`;
  const all = { ...MODULES };
  const depsOf = {};
  for (const m of o.extraModules || []) {
    all[m.id] = m.code;
    if (m.deps) depsOf[m.id] = m.deps;
  }
  for (const id of Object.keys(all)) parts.push(define(Number(id), all[id], depsOf[id]));
  const main = MAIN_REQUIRES.map((id) => `require(${id});`).join("") +
    `try { require(${IDS.throwing}); } catch (e) { __test.throwingModuleError = e.message; }` +
    `__test.mainRan = true;` + (o.mainExtra || "");
  parts.push(define(IDS.main, main));
  // A lazily loaded segment, defined through the global define on demand.
  parts.push(`${R}__registerSegment(1, function (id) { if (id === ${IDS.segmentModule}) ${P}__d(function (g, r, a, b, module) { module.exports = { fromSegment: true }; }, ${IDS.segmentModule}, []); }, [${IDS.segmentModule}]);`);
  parts.push(`${R}__r(${IDS.initializeCore});`);
  parts.push(`${R}__r(${IDS.main});`);
  return parts.join("\n");
}
