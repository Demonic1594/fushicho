import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import { errorMessage } from "../util";
import type { Eager } from "./eager";

/**
 * `vendetta.ui`: toasts, assets, alerts and components, written for Fushicho.
 *
 * Discord's own modules are used when this build has them; otherwise
 * Fushicho's own small parts stand in. In particular `components.Forms` is
 * Discord's legacy Forms module when it is still there, and otherwise a set
 * of Fushicho components with the same names drawn with the settings kit
 * (Discord's TableRow family, or plain views), so plugin settings pages keep
 * working when Discord drops Forms.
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
  toastsModule(): any;
  getKit(): Kit | null;
  /** Fushicho's Android toast. */
  androidToast(text: string): unknown;
}

function children(c: any): any[] {
  if (c === undefined || c === null) return [];
  return Array.isArray(c) ? c : [c];
}

export function createUi(deps: UiDeps) {
  const log = deps.log;
  const eager = deps.eager;
  let toastCount = 0;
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
  const iconComponents: Record<number, any> = {};
  function iconComponent(asset: any): any {
    if (typeof asset !== "number") return asset;
    if (iconComponents[asset]) return iconComponents[asset];
    const C = function FushichoToastIcon(props: any) {
      const React = deps.React();
      const RN = deps.ReactNative();
      if (!React || !RN || !RN.Image) return null;
      return React.createElement(RN.Image, { source: asset, style: [{ width: 18, height: 18, tintColor: props && props.color }, props && props.style] });
    };
    iconComponents[asset] = C;
    return C;
  }
  function showToast(content: any, asset?: number): void {
    const text = content == null ? "" : String(content);
    const t = deps.toastsModule();
    if (t && typeof t.open === "function") {
      const key = "fushicho-vd-toast-" + (++toastCount);
      try {
        // Newer Discord: open(key, { text, icon }); older: open({ key, content, source, icon }).
        if (t.open.length >= 2) t.open(key, { text: text, icon: iconComponent(asset) });
        else t.open({ key: key, content: text, source: asset, icon: asset });
        if (toastRouteLogged !== "discord") log.info("vendetta: toasts use Discord's toast (" + (t.open.length >= 2 ? "key, options" : "options") + ")");
        toastRouteLogged = "discord";
        return;
      } catch (e) {
        log.warn("vendetta: Discord's toast failed, using Android's:", errorMessage(e));
      }
    }
    if (toastRouteLogged !== "android") log.info("vendetta: toasts use Android's toast");
    toastRouteLogged = "android";
    deps.androidToast(text);
  }

  // ------------------------------------------------------------ alerts
  function alertsModule(): any {
    return eager.find(eager.filters.byProps("openLazy", "close"));
  }
  function plainText(content: any): string {
    if (content == null) return "";
    if (typeof content === "string" || typeof content === "number") return String(content);
    if (Array.isArray(content)) return content.filter(function (c) { return typeof c === "string" || typeof c === "number"; }).join("");
    return "";
  }
  function showConfirmationAlert(options: any): any {
    const o = options || {};
    const A = alertsModule();
    if (A && typeof A.show === "function") {
      const shown: any = {};
      Object.keys(o).forEach(function (k) { if (k !== "content") shown[k] = o[k]; });
      shown.body = o.content;
      if (shown.isDismissable === undefined) shown.isDismissable = true;
      return A.show(shown);
    }
    const RN = deps.ReactNative();
    const Alert = RN && RN.Alert;
    if (!Alert || typeof Alert.alert !== "function") throw new Error("no way to show an alert in this Discord version");
    const buttons: any[] = [{ text: o.cancelText || "Cancel", style: "cancel", onPress: typeof o.onCancel === "function" ? o.onCancel : undefined }];
    if (o.secondaryConfirmText) buttons.push({ text: o.secondaryConfirmText, onPress: o.onConfirmSecondary });
    buttons.push({ text: o.confirmText || "Confirm", onPress: o.onConfirm });
    return Alert.alert(o.title || "", plainText(o.content), buttons, { cancelable: o.isDismissable !== false });
  }
  function showCustomAlert(Component: any, props: any): any {
    const A = alertsModule();
    const React = deps.React();
    if (!A || typeof A.openLazy !== "function" || !React) throw new Error("showCustomAlert: Discord's alert module was not found in this version");
    return A.openLazy({
      importer: function () {
        return Promise.resolve(function FushichoCustomAlert() { return React.createElement(Component, props); });
      },
    });
  }
  function showInputAlert(): any {
    throw new Error("showInputAlert is not supported by Fushicho yet");
  }

  // ------------------------------------------------------------ components
  let comps: any = null;
  function makeComponents(): any {
    const React = deps.React();
    const RN = deps.ReactNative();
    if (!React || !RN) return null;
    const h = React.createElement;
    function kit(): Kit | null {
      return deps.getKit();
    }
    function col(name: any, fallback: string): string {
      const k = kit();
      try {
        return k ? k.color(name) : fallback;
      } catch (_) {
        return fallback;
      }
    }

    function ErrorBoundary(this: any, props: any) {
      React.Component.call(this, props);
      this.state = { error: null };
    }
    ErrorBoundary.prototype = Object.create(React.Component.prototype);
    ErrorBoundary.prototype.constructor = ErrorBoundary;
    (ErrorBoundary as any).getDerivedStateFromError = function (error: unknown) { return { error: error }; };
    ErrorBoundary.prototype.componentDidCatch = function (error: unknown) {
      log.error("vendetta: a plugin component failed to render:", error);
    };
    ErrorBoundary.prototype.render = function () {
      if (!this.state || !this.state.error) return this.props.children === undefined ? null : this.props.children;
      const self = this;
      return h(RN.View, { style: { padding: 12 } },
        h(RN.Text, { style: { color: col("danger", "#f23f43") } }, "This part of the plugin failed: " + errorMessage(this.state.error)),
        h(RN.Pressable || RN.TouchableOpacity || RN.View, {
          accessibilityRole: "button",
          onPress: function () { if (typeof self.setState === "function") self.setState({ error: null }); },
          style: { paddingVertical: 8 },
        }, h(RN.Text, { style: { color: col("accent", "#5865f2"), fontWeight: "bold" } }, "Retry")));
    };

    function Codeblock(props: any) {
      const p = props || {};
      return h(RN.View, { style: [{ backgroundColor: col("card", "#2b2d31"), borderRadius: 6, padding: 8 }, p.style] },
        h(RN.Text, { selectable: p.selectable !== false, style: { fontFamily: "monospace", fontSize: 12, color: col("text", "#f2f3f5") } }, p.children));
    }

    function Search(props: any) {
      const p = props || {};
      const st = React.useState("");
      return h(RN.TextInput, {
        value: st[0],
        placeholder: p.placeholder || "Search",
        placeholderTextColor: col("muted", "#b5bac1"),
        autoCapitalize: "none",
        autoCorrect: false,
        onChangeText: function (v: string) {
          st[1](v);
          if (typeof p.onChangeText === "function") p.onChangeText(v);
        },
        style: [{ color: col("text", "#f2f3f5"), backgroundColor: col("card", "#2b2d31"), borderRadius: p.isRound ? 20 : 8, paddingHorizontal: 12, paddingVertical: 8, margin: 8 }, p.style],
      });
    }

    function Summary(props: any) {
      const p = props || {};
      const st = React.useState(false);
      const k = kit();
      const head = k
        ? k.row({ label: p.label, icon: typeof p.icon === "string" ? k.icon(p.icon) : p.icon, onPress: function () { st[1](!st[0]); }, trailing: h(RN.Text, { style: { color: col("muted", "#b5bac1") } }, st[0] ? "▾" : "▸") })
        : h(RN.Text, { onPress: function () { st[1](!st[0]); } }, String(p.label));
      return h(RN.View, null, head, st[0] ? h(RN.View, { style: p.noPadding ? null : { paddingHorizontal: 16 } }, p.children) : null);
    }

    function Button(props: any) {
      const p = props || {};
      const Touch = RN.Pressable || RN.TouchableOpacity || RN.View;
      return h(Touch, {
        accessibilityRole: "button", disabled: !!p.disabled, onPress: p.disabled ? undefined : p.onPress,
        style: [{ backgroundColor: col("accent", "#5865f2"), borderRadius: 8, paddingVertical: 10, paddingHorizontal: 16, alignItems: "center", opacity: p.disabled ? 0.5 : 1 }, p.style],
      }, h(RN.Text, { style: { color: "#ffffff", fontWeight: "bold" } }, p.text !== undefined ? p.text : p.children));
    }

    function HelpMessage(props: any) {
      const p = props || {};
      return h(RN.View, { style: { borderWidth: 1, borderColor: col("border", "#3f4147"), borderRadius: 8, padding: 10 } },
        h(RN.Text, { style: { color: col("muted", "#b5bac1") } }, p.children));
    }

    function AlertBox(props: any) {
      const p = props || {};
      return h(RN.View, { style: { padding: 16 } },
        p.title ? h(RN.Text, { style: { color: col("text", "#f2f3f5"), fontWeight: "bold", fontSize: 18 } }, p.title) : null,
        p.body ? h(RN.Text, { style: { color: col("muted", "#b5bac1") } }, p.body) : null,
        p.children);
    }

    const safeArea = eager.find(eager.filters.byProps("SafeAreaView", "useSafeAreaInsets"));
    const SafeAreaView = (safeArea && safeArea.SafeAreaView) || RN.View;

    // ---------------------------------------------------- Forms
    function ImageIcon(props: any) {
      const p = props || {};
      if (p.source == null) return null;
      return h(RN.Image, { source: p.source, style: [{ width: 20, height: 20, tintColor: p.color || col("icon", "#b5bac1") }, p.style] });
    }
    function Arrow() {
      return h(RN.Text, { style: { color: col("muted", "#b5bac1"), fontSize: 20 } }, "›");
    }
    function FormRow(props: any) {
      const p = props || {};
      const k = kit();
      if (!k) return null;
      return k.row({ label: p.label, subLabel: p.subLabel, icon: p.leading, trailing: p.trailing, onPress: p.onPress, disabled: !!p.disabled, arrow: !!p.arrow });
    }
    (FormRow as any).Icon = ImageIcon;
    (FormRow as any).Arrow = Arrow;
    function FormSwitch(props: any) {
      const p = props || {};
      const k = kit();
      if (!k) return h(RN.Switch, { value: !!p.value, onValueChange: p.onValueChange, disabled: !!p.disabled });
      return k.switch_(!!p.value, function (v) { if (typeof p.onValueChange === "function") p.onValueChange(v); }, !!p.disabled);
    }
    function FormSwitchRow(props: any) {
      const p = props || {};
      const k = kit();
      if (!k) return null;
      return k.switchRow({
        label: p.label, subLabel: p.subLabel, icon: p.leading, value: !!p.value, disabled: !!p.disabled,
        onValueChange: function (v) { if (typeof p.onValueChange === "function") p.onValueChange(v); },
      });
    }
    function FormSection(props: any) {
      const p = props || {};
      const k = kit();
      if (!k) return h(RN.View, null, p.children);
      return k.group("section", p.title, children(p.children));
    }
    function FormInput(props: any) {
      const p = props || {};
      const k = kit();
      const value = p.value == null ? "" : String(p.value);
      const onChange = function (v: string) {
        if (typeof p.onChange === "function") p.onChange(v);
        if (typeof p.onChangeText === "function") p.onChangeText(v);
      };
      if (!k) return h(RN.TextInput, { value: value, onChangeText: onChange, placeholder: p.placeholder });
      return k.field({ label: p.title, value: value, placeholder: p.placeholder, onChange: onChange, secure: !!p.secureTextEntry, multiline: !!p.multiline, numeric: p.keyboardType === "numeric", disabled: p.editable === false });
    }
    function FormDivider() {
      return h(RN.View, { style: { height: 1, marginHorizontal: 16, backgroundColor: col("border", "#3f4147") } });
    }
    function FormText(props: any) {
      const p = props || {};
      return h(RN.Text, { style: [{ color: col("text", "#f2f3f5"), fontSize: 15 }, p.style] }, p.children);
    }
    function FormLabel(props: any) {
      const p = props || {};
      return h(RN.Text, { style: [{ color: col("text", "#f2f3f5"), fontSize: 16 }, p.style] }, p.text !== undefined ? p.text : p.children);
    }
    function FormHint(props: any) {
      const p = props || {};
      return h(RN.Text, { style: [{ color: col("muted", "#b5bac1"), fontSize: 13, padding: 8 }, p.style] }, p.children);
    }
    function FormTitle(props: any) {
      const p = props || {};
      return h(RN.Text, { style: [{ color: col("muted", "#b5bac1"), fontSize: 12, fontWeight: "bold" }, p.style] }, p.title !== undefined ? p.title : p.children);
    }
    function markRow(mark: (on: boolean) => string) {
      return function (props: any) {
        const p = props || {};
        const k = kit();
        if (!k) return null;
        return k.row({
          label: p.label, subLabel: p.subLabel, icon: p.leading, disabled: !!p.disabled, onPress: p.onPress,
          trailing: h(RN.Text, { style: { color: col(p.selected ? "accent" : "muted", "#b5bac1"), fontSize: 18 } }, mark(!!p.selected)),
        });
      };
    }
    const FormCheckboxRow = markRow(function (on) { return on ? "☑" : "☐"; });
    const FormRadioRow = markRow(function (on) { return on ? "◉" : "○"; });

    let realForms: any;
    try {
      realForms = eager.find(eager.filters.byProps("Form", "FormSection"));
    } catch (_) {
      realForms = undefined;
    }
    const polyfill = {
      Form: function (props: any) { return h(RN.View, null, props && props.children); },
      FormRow: FormRow, FormIcon: ImageIcon, FormArrow: Arrow, FormSwitchRow: FormSwitchRow, FormSwitch: FormSwitch,
      FormSection: FormSection, FormInput: FormInput, FormDivider: FormDivider, FormText: FormText, FormLabel: FormLabel,
      FormHint: FormHint, FormTitle: FormTitle, FormCheckboxRow: FormCheckboxRow, FormRadioRow: FormRadioRow,
      fushichoPolyfill: true,
    };
    log.info("vendetta: Forms " + (realForms ? "are Discord's" : "are Fushicho's stand-ins (Discord's legacy Forms were not found)"));

    return {
      Forms: realForms || polyfill,
      General: RN,
      Alert: AlertBox,
      Button: Button,
      HelpMessage: HelpMessage,
      SafeAreaView: SafeAreaView,
      Summary: Summary,
      ErrorBoundary: ErrorBoundary,
      Codeblock: Codeblock,
      Search: Search,
    };
  }
  function components(): any {
    if (!comps) comps = makeComponents();
    return comps;
  }
  const componentsProxy: any = {};
  ["Forms", "General", "Alert", "Button", "HelpMessage", "SafeAreaView", "Summary", "ErrorBoundary", "Codeblock", "Search"].forEach(function (name) {
    Object.defineProperty(componentsProxy, name, {
      enumerable: true,
      get: function () {
        const c = components();
        return c ? c[name] : undefined;
      },
    });
  });

  const ui: any = {
    components: componentsProxy,
    toasts: { showToast: showToast },
    alerts: { showConfirmationAlert: showConfirmationAlert, showCustomAlert: showCustomAlert, showInputAlert: showInputAlert },
    assets: assets,
  };
  Object.defineProperty(ui, "semanticColors", {
    enumerable: true,
    get: function () {
      const t = deps.tokens();
      return (t && (t.colors || (t.default && t.default.colors))) || {};
    },
  });
  Object.defineProperty(ui, "rawColors", {
    enumerable: true,
    get: function () {
      const t = deps.tokens();
      return (t && (t.unsafe_rawColors || (t.default && t.default.unsafe_rawColors))) || {};
    },
  });

  return { ui: ui, components: components, showToast: showToast };
}
