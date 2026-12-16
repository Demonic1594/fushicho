import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import { errorMessage } from "../util";
import type { Eager } from "./eager";

/**
 * `vendetta.ui.components`, written for Fushicho.
 *
 *  - Discord's own components are used when this build has them: the legacy
 *    `Forms` module, the legacy `Button` (with `Looks`, `Colors`, `Sizes`),
 *    the legacy `Alert`, `HelpMessage`, `SafeAreaView`.
 *  - Otherwise Fushicho's stand-ins with the same names and props are used.
 *    The Forms stand-ins draw with the settings kit (Discord's TableRow
 *    family when found, plain views otherwise), so a plugin's settings page
 *    keeps working after Discord drops Forms. When Discord's Forms module is
 *    there but lacks some members, plugins get Discord's members and the
 *    stand-ins for the rest.
 *  - `Summary`, `ErrorBoundary`, `Codeblock` and `Search` are the Vendetta
 *    family's own components; these are Fushicho's versions.
 *  - Discord's design-system components that newer plugins use (TableRow,
 *    Stack, ActionSheet, AlertModal, ...) are there too, read lazily; each is
 *    undefined when this build lacks it.
 */

export interface ComponentDeps {
  eager: Eager;
  log: Logger;
  React(): any;
  ReactNative(): any;
  getKit(): Kit | null;
}

/** Discord design-system components offered as `ui.components.<name>` when found. */
export const DESIGN_NAMES = [
  "ActionSheet", "ActionSheetRow", "BottomSheetTitleHeader", "AlertModal", "AlertActionButton", "AlertActions",
  "TableRow", "TableRowGroup", "TableRowIcon", "TableSwitchRow", "TableRadioGroup", "TableRadioRow", "TableCheckboxRow",
  "Stack", "Card", "Text", "TextInput", "TextArea", "IconButton", "RowButton", "TwinButtons", "SegmentedControl",
  "FloatingActionButton", "ContextMenu", "PressableScale", "Slider", "FlashList",
];

/** Members of Discord's legacy Forms module that plugins use. */
export const FORM_NAMES = [
  "Form", "FormRow", "FormIcon", "FormArrow", "FormSwitchRow", "FormSwitch", "FormSection", "FormCardSection", "FormInput",
  "FormDivider", "FormText", "FormLabel", "FormSubLabel", "FormHint", "FormTitle", "FormCheckboxRow", "FormCheckbox",
  "FormCheckmark", "FormRadioRow", "FormRadio", "FormRadioGroup", "FormSelect", "FormSliderRow", "FormCTA", "FormCTAButton",
  "FormTernaryCheckBox",
];

/** The legacy Button's statics (Fushicho's values, read only by Fushicho's Button). */
const SIZES = { EXTRA_SMALL: "xs", SMALL: "small", MEDIUM: "medium", LARGE: "large", XLARGE: "xlarge", MIN: "min", MAX: "max", ICON: "icon", NONE: "none" };
const COLORS = {
  BRAND: "brand", BRAND_NEW: "brand", RED: "red", GREEN: "green", PRIMARY: "primary", LINK: "link", WHITE: "white", BLACK: "black",
  TRANSPARENT: "transparent", GREY: "grey", LIGHTGREY: "lightgrey", YELLOW: "yellow", CUSTOM: "custom",
};
const LOOKS = { FILLED: "filled", INVERTED: "inverted", OUTLINED: "outlined", LINK: "link", BLANK: "blank" };

function children(c: any): any[] {
  if (c === undefined || c === null) return [];
  return Array.isArray(c) ? c : [c];
}

function own(m: any, name: string): any {
  try {
    const v = m != null ? m[name] : undefined;
    return v != null && (typeof v === "function" || typeof v === "object") ? v : undefined;
  } catch (_) {
    return undefined;
  }
}

export function createComponents(deps: ComponentDeps) {
  const eager = deps.eager;
  const log = deps.log;
  const f = eager.filters;

  function kit(): Kit | null {
    try {
      return deps.getKit();
    } catch (_) {
      return null;
    }
  }
  function col(name: any, fallback: string): string {
    const k = kit();
    try {
      return k ? k.color(name) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  // ---------------------------------------------------------------- Discord's design components
  const designCache: Record<string, any> = Object.create(null);
  let barrel: any;
  function design(name: string): any {
    if (designCache[name] !== undefined) return designCache[name];
    if (barrel === undefined) {
      try {
        barrel = eager.find(f.byProps("TableRow", "TableRowGroup")) || null;
      } catch (_) {
        barrel = null;
      }
    }
    let v = own(barrel, name);
    if (!v) {
      try {
        v = own(eager.find(f.byProps(name)), name);
      } catch (_) {
        v = undefined;
      }
    }
    if (v) designCache[name] = v; // a miss is looked up again: the module may load later
    return v;
  }

  // ---------------------------------------------------------------- Vendetta's own components
  let built: any = null;
  function build(): any {
    const React = deps.React();
    const RN = deps.ReactNative();
    if (!React || !RN) return null;
    const h = React.createElement;
    const Touch = RN.Pressable || RN.TouchableOpacity || RN.View;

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
        h(Touch, {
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
      const toggle = function () { st[1](!st[0]); };
      const mark = h(RN.Text, { style: { color: col("muted", "#b5bac1") } }, st[0] ? "▾" : "▸");
      const head = k
        ? k.row({ label: p.label, icon: typeof p.icon === "string" ? k.icon(p.icon) : p.icon, onPress: toggle, trailing: mark })
        : h(Touch, { accessibilityRole: "button", onPress: toggle, style: { flexDirection: "row", justifyContent: "space-between", padding: 12 } },
          h(RN.Text, { style: { color: col("text", "#f2f3f5") } }, p.label), mark);
      return h(RN.View, null, head, st[0] ? h(RN.View, { style: p.noPadding ? null : { paddingHorizontal: 16 } }, p.children) : null);
    }

    // ---------------------------------------------------- Button (legacy shape)
    function buttonColor(c: any): string {
      switch (c) {
        case COLORS.RED: return col("danger", "#f23f43");
        case COLORS.GREEN: return col("positive", "#23a55a");
        case COLORS.PRIMARY: case COLORS.GREY: case COLORS.LIGHTGREY: return col("card", "#4e5058");
        case COLORS.TRANSPARENT: case COLORS.LINK: return "transparent";
        case COLORS.WHITE: return "#ffffff";
        case COLORS.BLACK: return "#000000";
        case COLORS.YELLOW: return "#f0b232";
        default: return col("accent", "#5865f2");
      }
    }
    function OwnButton(props: any) {
      const p = props || {};
      const look = p.look;
      const bg = buttonColor(p.color);
      const filled = look !== LOOKS.OUTLINED && look !== LOOKS.LINK && look !== LOOKS.BLANK && bg !== "transparent";
      const small = p.size === SIZES.SMALL || p.size === SIZES.EXTRA_SMALL || p.size === SIZES.MIN;
      const textColor = filled ? (p.color === COLORS.WHITE ? "#000000" : "#ffffff") : p.color === COLORS.TRANSPARENT || p.color === COLORS.LINK || !p.color ? col("text", "#f2f3f5") : bg;
      const icon = typeof p.renderIcon === "function" ? p.renderIcon() : null;
      return h(Touch, {
        accessibilityRole: "button", disabled: !!p.disabled, onPress: p.disabled ? undefined : p.onPress, onLongPress: p.onLongPress,
        style: [{
          backgroundColor: filled ? bg : "transparent", borderWidth: look === LOOKS.OUTLINED ? 1 : 0, borderColor: bg,
          borderRadius: 8, paddingVertical: small ? 6 : 10, paddingHorizontal: small ? 10 : 16, alignItems: "center",
          flexDirection: "row", justifyContent: "center", gap: 6, opacity: p.disabled ? 0.5 : 1,
        }, p.style],
      }, icon, h(RN.Text, { style: [{ color: textColor, fontWeight: "bold", fontSize: small ? 13 : 15 }, p.textStyle] }, p.text !== undefined ? p.text : p.children));
    }
    (OwnButton as any).Sizes = SIZES;
    (OwnButton as any).Colors = COLORS;
    (OwnButton as any).Looks = LOOKS;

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

    // ---------------------------------------------------- Forms
    function ImageIcon(props: any) {
      const p = props || {};
      if (p.source == null) return null;
      if (typeof p.source === "function") return h(p.source, { color: p.color, size: p.size });
      return h(RN.Image, { source: p.source, style: [{ width: 20, height: 20, tintColor: p.disableColor ? undefined : p.color || col("icon", "#b5bac1") }, p.style] });
    }
    function Arrow() {
      return h(RN.Text, { style: { color: col("muted", "#b5bac1"), fontSize: 20 } }, "›");
    }
    function mark(symbol: (state: any) => string) {
      return function (props: any) {
        const p = props || {};
        const on = p.selected !== undefined ? p.selected : p.value !== undefined ? p.value : p.checked;
        return h(RN.Text, { style: { color: col(on ? "accent" : "muted", "#b5bac1"), fontSize: 18 } }, symbol(on));
      };
    }
    const RadioMark = mark(function (on) { return on ? "◉" : "○"; });
    const CheckMark = mark(function (on) { return on ? "☑" : "☐"; });
    const Checkmark = mark(function (on) { return on ? "✓" : " "; });
    const TernaryMark = mark(function (on) { return on === true ? "☑" : on === false ? "☒" : "☐"; });

    /** A row without the kit: label, sub label, leading and trailing parts. */
    function plainRow(p: any): any {
      return h(Touch, {
        accessibilityRole: p.onPress ? "button" : undefined, disabled: !!p.disabled, onPress: p.disabled ? undefined : p.onPress,
        style: { flexDirection: "row", alignItems: "center", paddingVertical: 12, paddingHorizontal: 16, gap: 12, opacity: p.disabled ? 0.5 : 1 },
      },
      p.leading || null,
      h(RN.View, { style: { flex: 1 } },
        h(RN.Text, { style: { color: col("text", "#f2f3f5"), fontSize: 16 } }, p.label),
        p.subLabel ? h(RN.Text, { style: { color: col("muted", "#b5bac1"), fontSize: 13 } }, p.subLabel) : null),
      p.trailing || null);
    }
    function row(p: any): any {
      const k = kit();
      const trailing = p.trailing !== undefined && p.trailing !== null && typeof p.trailing === "function" ? h(p.trailing, null) : p.trailing;
      if (!k) return plainRow({ label: p.label, subLabel: p.subLabel, leading: p.leading, trailing: trailing || (p.arrow ? h(Arrow, null) : null), onPress: p.onPress, disabled: p.disabled });
      return k.row({ label: p.label, subLabel: p.subLabel, icon: p.leading, trailing: trailing, onPress: p.onPress, disabled: !!p.disabled, arrow: !!p.arrow });
    }

    function FormRow(props: any) {
      return row(props || {});
    }
    (FormRow as any).Icon = ImageIcon;
    (FormRow as any).Arrow = Arrow;
    (FormRow as any).Radio = RadioMark;
    (FormRow as any).Checkbox = CheckMark;
    (FormRow as any).TrailingText = function (props: any) {
      return h(RN.Text, { style: { color: col("muted", "#b5bac1") } }, props && props.text);
    };
    function FormSwitch(props: any) {
      const p = props || {};
      const k = kit();
      if (!k) return h(RN.Switch, { value: !!p.value, onValueChange: p.onValueChange, disabled: !!p.disabled });
      return k.switch_(!!p.value, function (v) { if (typeof p.onValueChange === "function") p.onValueChange(v); }, !!p.disabled);
    }
    function FormSwitchRow(props: any) {
      const p = props || {};
      const k = kit();
      const onChange = function (v: boolean) { if (typeof p.onValueChange === "function") p.onValueChange(v); };
      if (!k) return plainRow({ label: p.label, subLabel: p.subLabel, leading: p.leading, disabled: p.disabled, trailing: h(RN.Switch, { value: !!p.value, onValueChange: onChange, disabled: !!p.disabled }) });
      return k.switchRow({ label: p.label, subLabel: p.subLabel, icon: p.leading, value: !!p.value, disabled: !!p.disabled, onValueChange: onChange });
    }
    function section(card: boolean) {
      return function (props: any) {
        const p = props || {};
        const k = kit();
        const title = p.title !== undefined ? p.title : p.label;
        if (!k) {
          return h(RN.View, { style: card ? { backgroundColor: col("card", "#2b2d31"), borderRadius: 12, margin: 8, overflow: "hidden" } : { marginVertical: 8 } },
            title ? h(RN.Text, { style: { color: col("muted", "#b5bac1"), fontSize: 12, fontWeight: "bold", padding: 8 } }, title) : null,
            p.children);
        }
        return k.group("section", title, children(p.children));
      };
    }
    const FormSection = section(false);
    const FormCardSection = section(true);
    function FormInput(props: any) {
      const p = props || {};
      const k = kit();
      const value = p.value == null ? "" : String(p.value);
      const onChange = function (v: string) {
        if (typeof p.onChange === "function") p.onChange(v);
        if (typeof p.onChangeText === "function") p.onChangeText(v);
      };
      if (!k) return h(RN.TextInput, { value: value, onChangeText: onChange, placeholder: p.placeholder, secureTextEntry: !!p.secureTextEntry, multiline: !!p.multiline, editable: p.editable });
      return k.field({ label: p.title, value: value, placeholder: p.placeholder, onChange: onChange, secure: !!p.secureTextEntry, multiline: !!p.multiline, numeric: p.keyboardType === "numeric", disabled: p.editable === false });
    }
    function FormDivider() {
      return h(RN.View, { style: { height: 1, marginHorizontal: 16, backgroundColor: col("border", "#3f4147") } });
    }
    function textOf(fallbackSize: number, colorName: string, colorFallback: string, bold?: boolean) {
      return function (props: any) {
        const p = props || {};
        const content = p.text !== undefined ? p.text : p.title !== undefined && p.children === undefined ? p.title : p.children;
        return h(RN.Text, { style: [{ color: col(colorName, colorFallback), fontSize: fallbackSize, fontWeight: bold ? "bold" : undefined }, p.style] }, content);
      };
    }
    const FormText = textOf(15, "text", "#f2f3f5");
    const FormLabel = textOf(16, "text", "#f2f3f5");
    const FormSubLabel = textOf(13, "muted", "#b5bac1");
    const FormTitle = textOf(12, "muted", "#b5bac1", true);
    function FormHint(props: any) {
      const p = props || {};
      return h(RN.Text, { style: [{ color: col("muted", "#b5bac1"), fontSize: 13, padding: 8 }, p.style] }, p.children);
    }
    function markRow(Mark: any) {
      return function (props: any) {
        const p = props || {};
        return row({ label: p.label, subLabel: p.subLabel, leading: p.leading, disabled: !!p.disabled, onPress: p.onPress, trailing: h(Mark, { selected: !!p.selected }) });
      };
    }
    const FormCheckboxRow = markRow(CheckMark);
    const FormRadioRow = markRow(RadioMark);
    function FormRadioGroup(props: any) {
      const p = props || {};
      return h(RN.View, null, p.children);
    }
    /** Legacy FormSelect: a row showing the chosen option; each press picks the next one. */
    function FormSelect(props: any) {
      const p = props || {};
      const items: any[] = Array.isArray(p.items) ? p.items : Array.isArray(p.options) ? p.options : [];
      let idx = -1;
      for (let i = 0; i < items.length; i++) if (items[i] && items[i].value === p.value) idx = i;
      const current = idx >= 0 ? items[idx] : null;
      return row({
        label: p.title !== undefined ? p.title : p.label, subLabel: p.subLabel, leading: p.leading, disabled: !!p.disabled || !items.length,
        trailing: h(RN.Text, { style: { color: col("muted", "#b5bac1") } }, current ? String(current.label) : "—"),
        onPress: function () {
          if (!items.length) return;
          const next = items[(idx + 1) % items.length];
          if (typeof p.onChange === "function") p.onChange(next.value);
          else if (typeof p.onValueChange === "function") p.onValueChange(next.value);
        },
      });
    }
    /** Legacy FormSliderRow: the value with buttons that step it within its range. */
    function FormSliderRow(props: any) {
      const p = props || {};
      const min = typeof p.minimumValue === "number" ? p.minimumValue : 0;
      const max = typeof p.maximumValue === "number" ? p.maximumValue : 1;
      const step = typeof p.step === "number" && p.step > 0 ? p.step : (max - min) / 10 || 1;
      const value = typeof p.value === "number" ? p.value : min;
      const set = function (v: number) {
        const n = Math.min(max, Math.max(min, Math.round(v / step) * step));
        if (typeof p.onValueChange === "function") p.onValueChange(n);
        if (typeof p.onSlidingComplete === "function") p.onSlidingComplete(n);
      };
      const stepButton = function (key: string, text: string, d: number) {
        return h(Touch, { key: key, accessibilityRole: "button", disabled: !!p.disabled, onPress: function () { set(value + d); }, style: { paddingHorizontal: 10 } },
          h(RN.Text, { style: { color: col("accent", "#5865f2"), fontSize: 20, fontWeight: "bold" } }, text));
      };
      return row({
        label: p.label, subLabel: p.subLabel, leading: p.leading, disabled: !!p.disabled,
        trailing: h(RN.View, { style: { flexDirection: "row", alignItems: "center" } },
          stepButton("minus", "−", -step), h(RN.Text, { style: { color: col("text", "#f2f3f5"), minWidth: 36, textAlign: "center" } }, String(Math.round(value * 100) / 100)), stepButton("plus", "+", step)),
      });
    }
    function FormCTAButton(props: any) {
      const p = props || {};
      return row({ label: h(RN.Text, { style: { color: p.color || col("accent", "#5865f2"), fontWeight: "bold" } }, p.label !== undefined ? p.label : p.text), onPress: p.onPress, disabled: p.disabled });
    }
    function FormCTA(props: any) {
      const p = props || {};
      return h(RN.View, { style: { padding: 8 } }, p.children);
    }

    const polyfill: any = {
      Form: function (props: any) { return h(RN.View, null, props && props.children); },
      FormRow: FormRow, FormIcon: ImageIcon, FormArrow: Arrow, FormSwitchRow: FormSwitchRow, FormSwitch: FormSwitch,
      FormSection: FormSection, FormCardSection: FormCardSection, FormInput: FormInput, FormDivider: FormDivider,
      FormText: FormText, FormLabel: FormLabel, FormSubLabel: FormSubLabel, FormHint: FormHint, FormTitle: FormTitle,
      FormCheckboxRow: FormCheckboxRow, FormCheckbox: CheckMark, FormCheckmark: Checkmark, FormRadioRow: FormRadioRow,
      FormRadio: RadioMark, FormRadioGroup: FormRadioGroup, FormSelect: FormSelect, FormSliderRow: FormSliderRow,
      FormCTA: FormCTA, FormCTAButton: FormCTAButton, FormTernaryCheckBox: TernaryMark,
      fushichoPolyfill: true,
    };

    let realForms: any;
    try {
      realForms = eager.find(f.byProps("Form", "FormSection"));
    } catch (_) {
      realForms = undefined;
    }
    let Forms: any = polyfill;
    if (realForms) {
      const missing = FORM_NAMES.filter(function (n) { return own(realForms, n) === undefined; });
      if (!missing.length) Forms = realForms;
      else {
        // Discord's members, and Fushicho's for the ones this build dropped.
        Forms = new Proxy(realForms, {
          get: function (t, p) {
            const v = Reflect.get(t, p);
            return v !== undefined || typeof p !== "string" ? v : polyfill[p];
          },
          has: function (t, p) { return Reflect.has(t, p) || (typeof p === "string" && p in polyfill); },
        });
      }
      log.info("vendetta: Forms are Discord's" + (missing.length ? " (Fushicho's stand-ins for " + missing.join(", ") + ")" : ""));
    } else {
      log.info("vendetta: Forms are Fushicho's stand-ins (Discord's legacy Forms were not found)");
    }

    let realButton: any;
    try {
      realButton = eager.find(f.byProps("Looks", "Colors", "Sizes"));
    } catch (_) {
      realButton = undefined;
    }
    if (realButton && typeof realButton !== "function" && !(realButton && realButton.$$typeof)) realButton = undefined;
    let legacyAlert: any;
    let helpMessage: any;
    try {
      legacyAlert = eager.find(f.byDisplayName("FluxContainer(Alert)"));
      helpMessage = eager.find(f.byName("HelpMessage"));
    } catch (_) {
      /* ours */
    }
    const safeArea = eager.find(f.byProps("SafeAreaView", "useSafeAreaInsets"));
    const SafeAreaView = (safeArea && safeArea.SafeAreaView) || RN.SafeAreaView || RN.View;
    log.info("vendetta: Button " + (realButton ? "is Discord's" : "is Fushicho's") + ", Alert " + (legacyAlert ? "is Discord's" : "is Fushicho's") +
      ", HelpMessage " + (helpMessage ? "is Discord's" : "is Fushicho's"));

    return {
      Forms: Forms,
      General: RN,
      Alert: legacyAlert || AlertBox,
      Button: realButton || OwnButton,
      HelpMessage: helpMessage || HelpMessage,
      SafeAreaView: SafeAreaView,
      Summary: Summary,
      ErrorBoundary: ErrorBoundary,
      Codeblock: Codeblock,
      Search: Search,
    };
  }

  function components(): any {
    if (!built) built = build();
    return built;
  }

  const proxy: any = {};
  ["Forms", "General", "Alert", "Button", "HelpMessage", "SafeAreaView", "Summary", "ErrorBoundary", "Codeblock", "Search"].forEach(function (name) {
    Object.defineProperty(proxy, name, {
      enumerable: true,
      get: function () {
        const c = components();
        return c ? c[name] : undefined;
      },
    });
  });
  DESIGN_NAMES.forEach(function (name) {
    Object.defineProperty(proxy, name, { enumerable: false, get: function () { return design(name); } });
  });

  return { proxy: proxy, components: components, design: design, color: col };
}
