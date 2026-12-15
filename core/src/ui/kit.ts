import type { Logger } from "../logger";
import type { Metro } from "../metro";
import { errorMessage } from "../util";
import { FLAME_PATH, FLAME_PNG } from "./flame";

/**
 * Building blocks for Fushicho's settings screens.
 *
 * Each block uses Discord's own design-system component when this Discord
 * build has it (TableRowGroup, TableRow, TableSwitchRow, TableRadioGroup,
 * TextInput, Text, Stack...), so the screens look like Discord's settings.
 * Every component is looked up on its own and is optional: whatever is
 * missing is drawn with plain React Native views instead. Colours come from
 * Discord's semantic colour tokens when they can be resolved, else from a
 * fixed palette. What was found is logged once ("settings ui: ...").
 *
 * The names follow what open-source mods for Discord's React Native app use
 * (ideas only, no code): Kettu/Revenge (BSD-3) and Valenced (GPL-3) render
 * TableRowGroup/TableRow/TableSwitchRow inside a ScrollView + Stack, give a
 * settings row an `IconComponent` that returns `<TableRow.Icon source=.../>`,
 * look icons up by asset name in React Native's asset registry, and push
 * extra screens with React Navigation's `navigation.push`.
 *
 * UNVERIFIED ON A DEVICE: the props of Discord's components are inferred from
 * those projects' types and may differ on a given Discord version.
 */

export interface RowProps {
  key?: string;
  label: any;
  subLabel?: any;
  icon?: any;
  trailing?: any;
  arrow?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export interface SwitchRowProps {
  key?: string;
  label: any;
  subLabel?: any;
  icon?: any;
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
}

export interface FieldProps {
  key?: string;
  label?: string;
  description?: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  secure?: boolean;
  maxLength?: number;
  numeric?: boolean;
  search?: boolean;
  disabled?: boolean;
}

export interface RadioProps {
  key?: string;
  title?: string;
  description?: string;
  options: Array<{ label: string; subLabel?: string; value: any }>;
  value: any;
  onChange: (v: any) => void;
  disabled?: boolean;
}

export type ColorName = "text" | "muted" | "danger" | "positive" | "accent" | "bg" | "card" | "icon" | "border";

export interface Kit {
  React: any;
  RN: any;
  h: (...args: any[]) => any;
  /** True when Discord's table components are used. */
  native: boolean;
  /** Which Discord parts were found (for the About page and tests). */
  found: string[];
  missing: string[];
  color(name: ColorName): string;
  page(children: any[], header?: any): any;
  group(key: string, title: string | undefined, children: any[], description?: string): any;
  row(p: RowProps): any;
  switchRow(p: SwitchRowProps): any;
  switch_(value: boolean, onValueChange: (v: boolean) => void, disabled?: boolean, key?: string): any;
  field(p: FieldProps): any;
  radio(p: RadioProps): any;
  text(content: string, kind?: "body" | "muted" | "danger" | "positive" | "title" | "mono", key?: string): any;
  block(key: string, children: any[]): any;
  /** `<TableRow.Icon>` for one of Discord's icons by asset name, or null. */
  icon(assetName: string, variant?: string): any;
  /** Fushicho's flame as a table-row icon element. */
  flameRowIcon(): any;
  /** A larger flame for page headers. */
  flame(size: number): any;
  /** How the flame icon is drawn ("discord-component:FireIcon", "own-png", ...). */
  flameRoute(): string;
  Boundary: any;
  NavigationNative: any;
  Linking: any;
  Alert: any;
  BackHandler: any;
}

const PALETTE_DARK: Record<ColorName, string> = {
  text: "#f2f3f5", muted: "#b5bac1", danger: "#f23f43", positive: "#23a55a", accent: "#5865f2",
  bg: "#1e1f22", card: "#2b2d31", icon: "#b5bac1", border: "#3f4147",
};
const PALETTE_LIGHT: Record<ColorName, string> = {
  text: "#060607", muted: "#5c5e66", danger: "#da373c", positive: "#248046", accent: "#5865f2",
  bg: "#ffffff", card: "#f2f3f5", icon: "#4e5058", border: "#e1e2e4",
};
// Discord's semantic token names have changed over the years; the first one this build has wins.
const TOKENS: Record<ColorName, string[]> = {
  text: ["TEXT_DEFAULT", "TEXT_NORMAL", "HEADER_PRIMARY"],
  muted: ["TEXT_MUTED", "TEXT_SUBTLE", "HEADER_SECONDARY"],
  danger: ["TEXT_FEEDBACK_CRITICAL", "TEXT_DANGER", "STATUS_DANGER"],
  positive: ["TEXT_FEEDBACK_POSITIVE", "TEXT_POSITIVE", "STATUS_POSITIVE"],
  accent: ["TEXT_LINK", "BRAND_500"],
  bg: ["BACKGROUND_BASE_LOWER", "BACKGROUND_PRIMARY", "BG_BASE_PRIMARY"],
  card: ["CARD_BACKGROUND_DEFAULT", "BACKGROUND_SECONDARY", "BG_SURFACE_RAISED"],
  icon: ["INTERACTIVE_ICON_DEFAULT", "INTERACTIVE_NORMAL", "ICON_DEFAULT"],
  border: ["BORDER_SUBTLE", "BACKGROUND_MODIFIER_ACCENT"],
};
// Discord's own fire icon, if this build ships one: generated icon component
// export names, then asset names in React Native's asset registry.
const FIRE_COMPONENTS = ["FireIcon", "FlameIcon"];
const FIRE_ASSETS = ["FireIcon", "FlameIcon", "FireIcon-primary"];

function own(mod: any, name: string): any {
  try {
    const v = mod != null ? mod[name] : undefined;
    return v != null && (typeof v === "function" || typeof v === "object") ? v : undefined;
  } catch (_) {
    return undefined;
  }
}

export function createKit(metro: Metro, log: Logger): () => Kit | null {
  let built: Kit | null = null;
  let failedOnce = false;
  return function get(): Kit | null {
    if (built) return built;
    try {
      built = build(metro, log);
    } catch (e) {
      if (!failedOnce) log.error("settings ui: building the screen parts failed:", e);
      failedOnce = true;
      built = null;
    }
    return built;
  };
}

function build(metro: Metro, log: Logger): Kit | null {
  const f = metro.filters;
  const React = metro.find(f.byProps("createElement", "useState", "Component"));
  const RN = metro.find(f.byProps("View", "Text", "ScrollView", "Switch"));
  if (!React || !RN) {
    log.warn("settings ui: React or React Native not found; can't build the screen");
    return null;
  }
  const h = React.createElement;
  const found: string[] = [];
  const missing: string[] = [];

  // Discord's design system is one module exporting all its components
  // (design/native.tsx); single components are tried on their own too.
  const design = metro.find(f.byProps("TableRow", "TableRowGroup", "TableSwitchRow"));
  // React Native exports Text and TextInput too: those two are only taken
  // from Discord's barrel, from a module that exports nothing else, or (Text)
  // from the module that pairs it with LegacyText.
  function singular(name: string): any {
    return metro.find(function (e: any) {
      if (e == null || typeof e !== "object" || e === RN) return false;
      const keys = Object.keys(e).filter(function (k) { return k !== "__esModule"; });
      return keys.length === 1 && keys[0] === name && !!own(e, name);
    });
  }
  function part(name: string, exact?: boolean): any {
    let v = own(design, name);
    if (!v) {
      if (exact) {
        v = own(singular(name), name);
        if (!v && name === "Text") v = own(metro.find(f.byProps("Text", "LegacyText")), "Text");
      } else {
        const mod = metro.find(f.byProps(name));
        if (mod !== RN) v = own(mod, name);
      }
    }
    (v ? found : missing).push(name);
    return v;
  }
  const TableRow = part("TableRow");
  const TableRowGroup = part("TableRowGroup");
  const TableSwitchRow = part("TableSwitchRow");
  const TableRowIcon = own(TableRow, "Icon") || part("TableRowIcon");
  if (own(TableRow, "Icon")) found.push("TableRow.Icon");
  const TableRadioGroup = part("TableRadioGroup");
  const TableRadioRow = part("TableRadioRow");
  const Stack = part("Stack");
  const DText = part("Text", true);
  const DTextInput = part("TextInput", true);
  const FormSwitch = part("FormSwitch");

  const tokensMod = metro.find(f.byProps("unsafe_rawColors", "colors")) || metro.find(f.byProps("SemanticColor"));
  const tokenColors = own(tokensMod, "colors") || own(own(tokensMod, "default"), "colors");
  const resolver = own(tokensMod, "internal") || own(tokensMod, "meta") ||
    own(own(tokensMod, "default"), "internal") || own(own(tokensMod, "default"), "meta");
  const ThemeStore = metro.find(f.byStoreName("ThemeStore"));
  (tokenColors ? found : missing).push("colour tokens");

  const NavigationNative = metro.find(f.byProps("useNavigation", "NavigationContainer")) || metro.find(f.byProps("useNavigation", "useRoute"));
  (NavigationNative ? found : missing).push("navigation");
  const assets = metro.find(f.byProps("registerAsset", "getAssetByID"));
  (assets ? found : missing).push("asset registry");
  const svgMod = metro.find(f.byProps("Path", "Circle", "G"));
  const Svg = own(svgMod, "Svg") || own(svgMod, "default");
  const SvgPath = own(svgMod, "Path");

  const native = !!(TableRow && TableRowGroup);
  log.info("settings ui: " + (native ? "Discord's components" : "plain React Native views") +
    "; found " + (found.join(", ") || "nothing") + (missing.length ? "; missing " + missing.join(", ") : ""));

  // ------------------------------------------------------------ colours
  function themeName(): string {
    try {
      const t = ThemeStore && ThemeStore.theme;
      return typeof t === "string" ? t : "dark";
    } catch (_) {
      return "dark";
    }
  }
  let colorWarned = false;
  function color(name: ColorName): string {
    const theme = themeName();
    if (tokenColors) {
      const names = TOKENS[name];
      for (let i = 0; i < names.length; i++) {
        let token: any;
        try {
          token = tokenColors[names[i]];
        } catch (_) {
          token = undefined;
        }
        if (token === undefined || token === null) continue;
        if (typeof token === "string") return token;
        try {
          if (resolver && typeof resolver.resolveSemanticColor === "function") {
            const c = resolver.resolveSemanticColor(theme, token);
            if (typeof c === "string" && c) return c;
          }
        } catch (e) {
          if (!colorWarned) log.warn("settings ui: resolving a colour token failed:", errorMessage(e));
          colorWarned = true;
        }
        break;
      }
    }
    return (/light/i.test(theme) ? PALETTE_LIGHT : PALETTE_DARK)[name];
  }

  // ------------------------------------------------------------ assets
  // React Native's registry numbers assets from 1 in registration order.
  const assetIds: Record<string, Record<string, number>> = {};
  let scanned = 0;
  function scanAssets(): void {
    if (!assets || typeof assets.getAssetByID !== "function") return;
    for (let i = 0; i < 20000; i++) {
      const id = scanned + 1;
      let a: any;
      try {
        a = assets.getAssetByID(id);
      } catch (_) {
        a = undefined;
      }
      if (!a) return;
      scanned = id;
      if (typeof a.name === "string") {
        const byType = assetIds[a.name] || (assetIds[a.name] = {});
        const type = typeof a.type === "string" ? a.type : "?";
        if (byType[type] === undefined) byType[type] = id;
      }
    }
  }
  function assetId(name: string): number | undefined {
    if (!Object.prototype.hasOwnProperty.call(assetIds, name)) scanAssets();
    const byType = Object.prototype.hasOwnProperty.call(assetIds, name) ? assetIds[name] : undefined;
    if (!byType) return undefined;
    // Android draws Discord's SVG icons; prefer them like Discord does.
    const os = RN.Platform && RN.Platform.OS;
    const order = os === "ios" ? ["png", "svg"] : ["svg", "png"];
    for (let i = 0; i < order.length; i++) if (byType[order[i]] !== undefined) return byType[order[i]];
    const keys = Object.keys(byType);
    return keys.length ? byType[keys[0]] : undefined;
  }

  function icon(name: string, variant?: string): any {
    const id = assetId(name);
    if (id === undefined) return null;
    if (TableRowIcon) return h(TableRowIcon, { source: id, variant: variant });
    if (!RN.Image) return null;
    return h(RN.Image, { source: id, style: { width: 20, height: 20, tintColor: color(variant === "danger" ? "danger" : "icon") } });
  }

  // ------------------------------------------------------------ flame
  let route = "";
  let routeAt = 0;
  let discordFire: { component?: any; asset?: number; name: string } | null = null;
  function findDiscordFire(): void {
    for (let i = 0; i < FIRE_COMPONENTS.length; i++) {
      const c = own(metro.find(f.byProps(FIRE_COMPONENTS[i])), FIRE_COMPONENTS[i]);
      if (c) {
        discordFire = { component: c, name: FIRE_COMPONENTS[i] };
        return;
      }
    }
    for (let i = 0; i < FIRE_ASSETS.length; i++) {
      const id = assetId(FIRE_ASSETS[i]);
      if (id !== undefined) {
        discordFire = { asset: id, name: FIRE_ASSETS[i] };
        return;
      }
    }
  }
  function decideFlame(): string {
    // Discord's icon modules load lazily: look again now and then until one turns up.
    const now = Date.now();
    if (!discordFire && (!route || now - routeAt > 15000)) {
      routeAt = now;
      try {
        findDiscordFire();
      } catch (e) {
        log.warn("settings ui: looking for Discord's fire icon failed:", errorMessage(e));
      }
    }
    let next: string;
    if (discordFire && discordFire.component && TableRowIcon) next = "discord-component:" + discordFire.name;
    else if (discordFire && discordFire.asset !== undefined && (TableRowIcon || RN.Image)) next = "discord-asset:" + discordFire.name;
    else if (TableRowIcon) next = "own-png";
    else if (Svg && SvgPath) next = "own-svg";
    else if (RN.Image) next = "own-image";
    else next = "none";
    if (next !== route) {
      route = next;
      log.info("settings ui: flame icon drawn as " + next);
    }
    return route;
  }
  function ownSvg(size: number, fill: string): any {
    return h(Svg, { width: size, height: size, viewBox: "0 0 24 24" }, h(SvgPath, { d: FLAME_PATH, fill: fill, fillRule: "evenodd" }));
  }
  function flameRowIcon(): any {
    const r = decideFlame();
    if (r.indexOf("discord-component:") === 0) return h(TableRowIcon, { IconComponent: discordFire!.component });
    if (r.indexOf("discord-asset:") === 0) {
      return TableRowIcon ? h(TableRowIcon, { source: discordFire!.asset })
        : h(RN.Image, { source: discordFire!.asset, style: { width: 24, height: 24, tintColor: color("icon") } });
    }
    if (r === "own-png") return h(TableRowIcon, { source: { uri: FLAME_PNG } });
    if (r === "own-svg") return ownSvg(24, color("icon"));
    if (r === "own-image") return h(RN.Image, { source: { uri: FLAME_PNG }, style: { width: 24, height: 24, tintColor: color("icon") } });
    return null;
  }
  function flame(size: number): any {
    decideFlame();
    if (discordFire && discordFire.component) {
      try {
        return h(discordFire.component, { size: "lg", color: color("text") });
      } catch (_) {
        /* fall through to our own */
      }
    }
    if (RN.Image) return h(RN.Image, { source: { uri: FLAME_PNG }, style: { width: size, height: size, tintColor: color("text") } });
    if (Svg && SvgPath) return ownSvg(size, color("text"));
    return null;
  }

  // ------------------------------------------------------------ boundary
  function Boundary(this: any, props: any) {
    React.Component.call(this, props);
    this.state = { error: null };
  }
  Boundary.prototype = Object.create(React.Component.prototype);
  Boundary.prototype.constructor = Boundary;
  (Boundary as any).getDerivedStateFromError = function (error: unknown) { return { error: error }; };
  Boundary.prototype.componentDidCatch = function (error: unknown) {
    log.error("settings: " + (this.props.what || "a part of the screen") + " failed to render:", error);
  };
  Boundary.prototype.render = function () {
    if (!this.state.error) return this.props.children === undefined ? null : this.props.children;
    if (this.props.quiet) return null;
    const self = this;
    return h(RN.View, { style: { padding: 12 } },
      h(RN.Text, { style: { color: color("danger") } },
        (this.props.what ? this.props.what + " failed to render: " : "This part failed to render: ") + errorMessage(this.state.error)),
      h(RN.Pressable || RN.TouchableOpacity, {
        accessibilityRole: "button",
        onPress: function () { if (typeof self.setState === "function") self.setState({ error: null }); },
        style: { paddingVertical: 8 },
      }, h(RN.Text, { style: { color: color("accent"), fontWeight: "bold" } }, "Try again")));
  };

  // ------------------------------------------------------------ text
  const TEXT_STYLE: Record<string, { variant: string; color: string; plain: any }> = {
    body: { variant: "text-md/normal", color: "text-default", plain: { fontSize: 15 } },
    muted: { variant: "text-sm/normal", color: "text-muted", plain: { fontSize: 13 } },
    danger: { variant: "text-sm/medium", color: "text-feedback-critical", plain: { fontSize: 13 } },
    positive: { variant: "text-sm/medium", color: "text-feedback-positive", plain: { fontSize: 13 } },
    title: { variant: "heading-lg/bold", color: "text-default", plain: { fontSize: 22, fontWeight: "bold" } },
    mono: { variant: "code", color: "text-muted", plain: { fontSize: 11, fontFamily: "monospace" } },
  };
  const COLOR_OF: Record<string, ColorName> = { body: "text", muted: "muted", danger: "danger", positive: "positive", title: "text", mono: "muted" };
  function text(content: string, kind?: string, key?: string): any {
    const k = kind && TEXT_STYLE[kind] ? kind : "body";
    const s = TEXT_STYLE[k];
    // Discord's Text has no monospace variant we can rely on; plain Text keeps it readable.
    if (DText && k !== "mono") return h(DText, { key: key, variant: s.variant, color: s.color }, content);
    return h(RN.Text, { key: key, selectable: k === "mono", style: [{ color: color(COLOR_OF[k]) }, s.plain] }, content);
  }

  // ------------------------------------------------------------ plain parts
  const Touchable = RN.Pressable || RN.TouchableOpacity;
  function plainSub(content: any, danger?: boolean): any {
    if (content == null || content === "") return null;
    if (typeof content !== "string") return content;
    return h(RN.Text, { style: { color: color(danger ? "danger" : "muted"), fontSize: 13, marginTop: 2 } }, content);
  }
  function plainRow(p: RowProps, control?: any): any {
    const body = [
      p.icon ? h(RN.View, { key: "i", style: { marginRight: 12 } }, p.icon) : null,
      h(RN.View, { key: "l", style: { flex: 1, paddingRight: 8 } },
        typeof p.label === "string" ? h(RN.Text, { style: { color: color(p.danger ? "danger" : "text"), fontSize: 16 } }, p.label) : p.label,
        plainSub(p.subLabel)),
      control || p.trailing ? h(RN.View, { key: "t" }, control || p.trailing) : null,
      p.arrow ? h(RN.Text, { key: "a", style: { color: color("muted"), fontSize: 20, marginLeft: 6 } }, "›") : null,
    ];
    const style = { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, opacity: p.disabled ? 0.5 : 1 };
    if (p.onPress && !p.disabled) return h(Touchable, { key: p.key, onPress: p.onPress, accessibilityRole: "button", style: style }, body);
    return h(RN.View, { key: p.key, style: style }, body);
  }

  // ------------------------------------------------------------ blocks
  function switch_(value: boolean, onValueChange: (v: boolean) => void, disabled?: boolean, key?: string): any {
    if (FormSwitch) return h(FormSwitch, { key: key, value: value, onValueChange: onValueChange, disabled: !!disabled });
    return h(RN.Switch, { key: key, value: value, onValueChange: onValueChange, disabled: !!disabled });
  }

  const kit: Kit = {
    React: React,
    RN: RN,
    h: h,
    native: native,
    found: found,
    missing: missing,
    color: color,
    page: function (children, header) {
      const all = header ? [header].concat(children) : children;
      if (native) {
        const inner = Stack
          ? h(Stack, { style: { paddingVertical: 24, paddingHorizontal: 12 }, spacing: 24 }, all)
          : h(RN.View, { style: { paddingVertical: 24, paddingHorizontal: 12, gap: 24 } }, all);
        return h(RN.ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingBottom: 38 }, keyboardShouldPersistTaps: "handled" }, inner);
      }
      return h(RN.ScrollView, {
        style: { flex: 1, backgroundColor: color("bg") },
        contentContainerStyle: { padding: 16, paddingBottom: 38 },
        keyboardShouldPersistTaps: "handled",
      }, all.map(function (c: any, i: number) { return h(RN.View, { key: "b" + i, style: { marginBottom: 20 } }, c); }));
    },
    group: function (key, title, children, description) {
      if (TableRowGroup) return h(TableRowGroup, { key: key, title: title, description: description }, children);
      return h(RN.View, { key: key },
        title ? h(RN.Text, { style: { color: color("muted"), fontSize: 12, fontWeight: "bold", marginBottom: 6 } }, title.toUpperCase()) : null,
        h(RN.View, { style: { backgroundColor: color("card"), borderRadius: 12, overflow: "hidden" } }, children),
        description ? h(RN.Text, { style: { color: color("muted"), fontSize: 12, marginTop: 6 } }, description) : null);
    },
    row: function (p) {
      if (TableRow) {
        return h(TableRow, {
          key: p.key, label: p.label, subLabel: p.subLabel, icon: p.icon || undefined, trailing: p.trailing,
          arrow: !!p.arrow, onPress: p.onPress, disabled: !!p.disabled, variant: p.danger ? "danger" : undefined,
        });
      }
      return plainRow(p);
    },
    switchRow: function (p) {
      if (TableSwitchRow) {
        return h(TableSwitchRow, {
          key: p.key, label: p.label, subLabel: p.subLabel, icon: p.icon || undefined,
          value: p.value, onValueChange: p.onValueChange, disabled: !!p.disabled,
        });
      }
      if (TableRow) {
        return h(TableRow, { key: p.key, label: p.label, subLabel: p.subLabel, icon: p.icon || undefined, trailing: switch_(p.value, p.onValueChange, p.disabled), disabled: !!p.disabled });
      }
      return plainRow({ key: p.key, label: p.label, subLabel: p.subLabel, icon: p.icon, disabled: p.disabled }, switch_(p.value, p.onValueChange, p.disabled));
    },
    switch_: switch_,
    field: function (p) {
      if (DTextInput) {
        return h(RN.View, { key: p.key },
          h(DTextInput, {
            label: p.label, description: p.description, value: p.value, placeholder: p.placeholder,
            onChange: p.onChange, multiline: !!p.multiline, secureTextEntry: !!p.secure, maxLength: p.maxLength,
            isClearable: !p.secure, size: "md", autoCapitalize: "none", autoCorrect: false,
            keyboardType: p.numeric ? "numeric" : undefined, returnKeyType: p.search ? "search" : undefined,
            editable: !p.disabled, isDisabled: !!p.disabled,
          }));
      }
      return h(RN.View, { key: p.key },
        p.label ? h(RN.Text, { style: { color: color("muted"), fontSize: 12, fontWeight: "bold", marginBottom: 6 } }, p.label.toUpperCase()) : null,
        h(RN.TextInput, {
          value: p.value, placeholder: p.placeholder, placeholderTextColor: color("muted"), onChangeText: p.onChange,
          multiline: !!p.multiline, secureTextEntry: !!p.secure, maxLength: p.maxLength, editable: !p.disabled,
          autoCapitalize: "none", autoCorrect: false, keyboardType: p.numeric ? "numeric" : undefined,
          style: { color: color("text"), backgroundColor: color("card"), borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
        }),
        p.description ? h(RN.Text, { style: { color: color("muted"), fontSize: 12, marginTop: 6 } }, p.description) : null);
    },
    radio: function (p) {
      if (TableRadioGroup && TableRadioRow) {
        return h(TableRadioGroup, { key: p.key, title: p.title, description: p.description, value: p.value, onChange: p.disabled ? function () {} : p.onChange },
          p.options.map(function (o, i) { return h(TableRadioRow, { key: "o" + i, label: o.label, subLabel: o.subLabel, value: o.value, disabled: !!p.disabled }); }));
      }
      const rows = p.options.map(function (o, i) {
        const on = o.value === p.value;
        return kit.row({
          key: "o" + i, label: o.label, subLabel: o.subLabel, disabled: p.disabled,
          trailing: h(RN.Text, { style: { color: color(on ? "accent" : "muted"), fontSize: 18 } }, on ? "◉" : "○"),
          onPress: function () { p.onChange(o.value); },
        });
      });
      return kit.group(p.key || "radio", p.title, rows, p.description);
    },
    text: text,
    block: function (key, children) {
      return h(RN.View, { key: key, style: { paddingHorizontal: native ? 4 : 2 } }, children);
    },
    icon: icon,
    flameRowIcon: flameRowIcon,
    flame: flame,
    flameRoute: decideFlame,
    Boundary: Boundary,
    NavigationNative: NavigationNative,
    Linking: own(RN, "Linking"),
    Alert: own(RN, "Alert"),
    BackHandler: own(RN, "BackHandler"),
  };
  return kit;
}
