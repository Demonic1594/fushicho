/**
 * Themes made for other mobile clients, as colours for the names today's
 * Discord has. Pure: it gets Discord's colour table and returns colours.
 *
 * Read are the format of Vendetta (spec 2: lists of a dark and a light colour),
 * Bunny's newer one (spec 3) and Unbound's. Most published themes are spec 2
 * and written for the names of 2023. Discord has renamed those since, and has
 * many more: used as they are, such a theme colours little, and unevenly. So
 * the old names are translated, and every other grey gets its place between the
 * theme's own backgrounds and texts, where Discord has it between its own.
 */
export type Hex = string;
/** Colours by name: "#rrggbb", "#rrggbbaa", or a raw colour's name, "RED_400" or "RED_400@0.5". */
type Colors = Record<string, string>;
export interface Side { semantic: Colors; raw: Colors }
export interface Theme {
  /** Says that it is one of Fushicho's, read before. */
  fushicho: 1;
  name: string;
  /** Written for Discord's older names: the rest is filled in. */
  old: boolean;
  dark: Side | null;
  light: Side | null;
  /** How many of its colours couldn't be read. */
  skipped: number;
}
export type Base = "dark" | "darker" | "midnight" | "light";
/** Discord's table: what each name draws from, by base theme. */
export type Definitions = Record<string, Record<string, { raw: string; opacity?: number }>>;
export interface Built { colors: Record<string, Hex>; count: number; total: number; problem: string }

const NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
/** Text with less contrast to its background than this (of 21) counts as unreadable. */
const READABLE = 2;

const isObject = function (v: any): boolean { return v !== null && typeof v === "object" && !Array.isArray(v); };
const clamp = function (n: number, most: number): number { return Math.max(0, Math.min(most, n)); };
const byte = function (n: number): string { return ("0" + Math.round(clamp(n, 255)).toString(16)).slice(-2); };
const channels = function (c: Hex): number[] { return [1, 3, 5].map(function (i) { return parseInt(c.slice(i, i + 2), 16); }); };
const toHex = function (rgb: number[]): Hex { return "#" + rgb.map(byte).join(""); };
const withOpacity = function (c: Hex, opacity: number | undefined): Hex {
  return opacity === undefined || opacity >= 1 ? c : c.slice(0, 7) + byte(opacity * 255);
};

/** "#rrggbb" or "#rrggbbaa" from what themes write, or null. */
export function parseColor(value: any): Hex | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (v === "transparent") return "#00000000";
  let out = "";
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v)) {
    out = v.length < 7 ? v.replace(/[0-9a-f]/g, "$&$&") : v;
  } else {
    const m = /^rgba?\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+)\s*(?:[,/]\s*([\d.]+)\s*)?\)$/.exec(v);
    const parts = m ? m.slice(1).map(function (n) { return n === undefined ? 1 : Number(n); }) : [NaN];
    if (parts.some(isNaN)) return null;
    out = toHex(parts.slice(0, 3)) + byte(clamp(parts[3], 1) * 255);
  }
  return out.length === 9 && out.slice(7) === "ff" ? out.slice(0, 7) : out;
}

/** How light a colour looks, 0 to 1 (WCAG's relative luminance). */
function luminance(c: Hex): number {
  const l = channels(c).map(function (n) { n /= 255; return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4); });
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
}
/** WCAG's contrast between two colours, 1 to 21. */
export function contrast(a: Hex, b: Hex): number {
  const x = luminance(a) + 0.05;
  const y = luminance(b) + 0.05;
  return x > y ? x / y : y / x;
}

// ---------------------------------------------------------------- reading

/** One colour of a theme in the form kept, or null. */
function readValue(v: any): string | null {
  if (typeof v === "string") {
    const named = /^([A-Z][A-Z0-9_]{0,99})(@(?:0|1|0?\.\d{1,6}))?$/.test(v);
    return named ? v : parseColor(v);
  }
  if (!isObject(v)) return null;
  const c = readValue(v.value);
  if (c === null || v.opacity === undefined) return c;
  if (typeof v.opacity !== "number" || !(v.opacity >= 0 && v.opacity <= 1)) return null;
  return c.charAt(0) === "#" ? withOpacity(c, v.opacity) : c.split("@")[0] + (v.opacity < 1 ? "@" + Number(v.opacity.toFixed(6)) : "");
}

/** Reads a theme's JSON. Throws, in plain words, when it isn't one. */
export function readTheme(json: any): Theme {
  let skipped = 0;
  function read(from: any, pick?: number): Colors {
    const out: Colors = {};
    if (!isObject(from)) return out;
    Object.keys(from).forEach(function (name) {
      const value = pick === undefined ? from[name] : Array.isArray(from[name]) ? from[name][pick] : pick ? undefined : from[name];
      if (pick !== undefined && !value && Array.isArray(from[name])) return; // spec 2: nothing, or false, is "leave it"
      const c = NAME.test(name) ? readValue(value) : null;
      if (c !== null) out[name] = c;
      else if (!pick) skipped++; // each name once
    });
    return out;
  }
  const side = function (semantic: Colors, raw: Colors): Side | null {
    return Object.keys(semantic).length + Object.keys(raw).length ? { semantic: semantic, raw: raw } : null;
  };
  let theme: Theme | null = null;
  const name = function (v: any): string {
    return (typeof v === "string" && v.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, 60)) || "Unnamed theme";
  };
  const single = function (title: any, type: any, semantic: any, raw: any): Theme {
    const s = side(read(semantic), read(raw));
    const light = type === "light";
    return { fushicho: 1, name: name(title), old: false, dark: light ? null : s, light: light ? s : null, skipped: skipped };
  };
  if (isObject(json)) {
    if (json.fushicho === 1) {
      const back = function (s: any): Side | null { return isObject(s) ? side(read(s.semantic), read(s.raw)) : null; };
      theme = { fushicho: 1, name: name(json.name), old: json.old === true, dark: back(json.dark), light: back(json.light), skipped: 0 };
      theme.skipped = skipped + (Number(json.skipped) || 0);
    } else if (json.spec === 3 && isObject(json.main)) {
      theme = single(isObject(json.display) ? json.display.name : json.name, json.main.type, json.main.semantic, json.main.raw);
    } else if (isObject(json.semanticColors) || isObject(json.rawColors)) {
      const raw = read(json.rawColors);
      const dark = side(read(json.semanticColors, 0), raw);
      theme = { fushicho: 1, name: name(json.name), old: true, dark: dark, light: side(read(json.semanticColors, 1), raw), skipped: skipped };
    } else if (json.spec === undefined && (isObject(json.semantic) || isObject(json.raw))) {
      theme = single(json.name, json.type, json.semantic, json.raw);
    }
  }
  if (!theme) throw new Error("This isn't a theme that Fushicho can read.");
  if (theme.old && theme.dark && theme.light) {
    // Its raw colours are one list. Without other colours for a look, the theme isn't made for that
    // look: a dark theme's greys alone would leave light text on Discord's white.
    const dark = Object.keys(theme.dark.semantic).length;
    const light = Object.keys(theme.light.semantic).length;
    if (dark && !light) theme.light = null;
    else if (light && !dark) theme.dark = null;
  }
  if (!theme.dark && !theme.light) throw new Error("This theme has no colours that Fushicho can read.");
  return theme;
}

// ---------------------------------------------------------------- building

/** Names of 2023, and the ones that took their place. */
const RENAMED: Record<string, string[]> = {
  BACKGROUND_PRIMARY: ["CHANNEL_BACKGROUND_DEFAULT", "BACKGROUND_BASE_LOWER"],
  BACKGROUND_MOBILE_PRIMARY: ["BACKGROUND_BASE_LOWER"],
  BG_BASE_PRIMARY: ["BACKGROUND_BASE_LOWER"],
  BACKGROUND_SECONDARY: ["BACKGROUND_BASE_LOW"],
  BACKGROUND_MOBILE_SECONDARY: ["BACKGROUND_BASE_LOW"],
  BG_BASE_SECONDARY: ["BACKGROUND_BASE_LOW"],
  BACKGROUND_TERTIARY: ["BACKGROUND_BASE_LOWEST"],
  BG_BASE_TERTIARY: ["BACKGROUND_BASE_LOWEST"],
  BACKGROUND_FLOATING: ["BACKGROUND_SURFACE_HIGH"],
  TEXT_NORMAL: ["TEXT_DEFAULT"],
  HEADER_PRIMARY: ["TEXT_STRONG"],
  HEADER_SECONDARY: ["TEXT_SUBTLE"],
  INTERACTIVE_NORMAL: ["INTERACTIVE_TEXT_DEFAULT", "INTERACTIVE_ICON_DEFAULT"],
  INTERACTIVE_ACTIVE: ["INTERACTIVE_TEXT_ACTIVE", "INTERACTIVE_ICON_ACTIVE"],
  INTERACTIVE_MUTED: ["INTERACTIVE_ICON_MUTED"],
  CHANNEL_ICON: ["CHANNELS_DEFAULT"],
};
/** From the darkest background to the strongest text in a dark theme: what the greys between are placed by. */
const LADDER = ["BACKGROUND_BASE_LOWEST", "BACKGROUND_BASE_LOWER", "BACKGROUND_BASE_LOW", "BACKGROUND_SURFACE_HIGH", "TEXT_MUTED", "TEXT_SUBTLE", "TEXT_DEFAULT", "TEXT_STRONG"];
const GREY = /^(?:NEUTRAL|PRIMARY|PRIMARY_DARK|PRIMARY_LIGHT|OPACITY|WHITE|BLACK|PLUM)_\d+$/;
const ACCENT = /^(?:OPACITY_)?(?:BLURPLE|BRAND|BRAND_NEW)_\d+$/;

/** `accent`, made as light as `like`: Discord's steps of brightness in another colour, as strong as it is. */
function asLightAs(accent: Hex, like: Hex): Hex {
  const wanted = luminance(like);
  const rgb = channels(accent).map(function (n) { return n / 255; });
  const most = Math.max.apply(null, rgb);
  const least = Math.min.apply(null, rgb);
  const middle = (most + least) / 2;
  const room = 1 - Math.abs(2 * middle - 1);
  const at = function (lightness: number): Hex { // HSL with the accent's hue and saturation
    const k = room > 0 ? (1 - Math.abs(2 * lightness - 1)) / room : 0;
    return toHex(rgb.map(function (n) { return (lightness + (n - middle) * k) * 255; }));
  };
  let low = 0;
  let high = 1;
  for (let i = 0; i < 12; i++) {
    const half = (low + high) / 2;
    if (luminance(at(half)) < wanted) low = half;
    else high = half;
  }
  return at((low + high) / 2);
}

/** The colours of a theme for one of Discord's base themes. Names it says nothing about keep Discord's. */
export function buildColors(theme: Theme, base: Base, definitions: Definitions, discordRaw: Record<string, Hex>): Built {
  const names = Object.keys(definitions);
  const none: Built = { colors: {}, count: 0, total: names.length, problem: "" };
  const side = base === "light" ? theme.light : theme.dark;
  if (!side) return none;
  const colors: Record<string, Hex> = {};
  const own = function (from: any, name: string): any { return Object.prototype.hasOwnProperty.call(from, name) ? from[name] : undefined; };
  const drawn = function (name: string): { raw: string; opacity?: number } | undefined {
    const d = own(definitions, name);
    return d && d[base];
  };
  /** A raw colour as Discord has it, without its opacity. */
  const plain = function (name: string): Hex | null {
    const c = parseColor(own(discordRaw, name));
    return c && c.slice(0, 7);
  };
  function resolve(value: string | undefined, depth: number): Hex | null {
    if (value === undefined || depth > 3) return null;
    if (value.charAt(0) === "#") return value;
    const parts = value.split("@");
    const c = resolve(own(side!.raw, parts[0]), depth + 1) || parseColor(own(discordRaw, parts[0]));
    return c && withOpacity(c, parts[1] === undefined ? undefined : Number(parts[1]));
  }

  if (theme.old) {
    Object.keys(RENAMED).forEach(function (old) {
      const c = resolve(own(side.semantic, old), 0);
      if (c) RENAMED[old].forEach(function (now) { if (drawn(now) && !own(colors, now)) colors[now] = c; });
    });
  }
  const byRaw = function (name: string): Hex | null {
    const d = drawn(name)!;
    return d ? resolve(own(side.raw, d.raw), 0) : null;
  };
  names.forEach(function (name) {
    const direct = resolve(own(side.semantic, name), 0);
    if (direct) colors[name] = direct;
    else if (!own(colors, name)) {
      const c = byRaw(name);
      if (c) colors[name] = withOpacity(c, drawn(name)!.opacity);
    }
  });

  if (theme.old) {
    // Where Discord's greys are (by how light), and which of the theme's colours stands there.
    const steps: { at: number; light: number; rgb: number[] }[] = [];
    const exact: Record<string, Hex> = {};
    LADDER.forEach(function (name) {
      const c = own(colors, name);
      const d = drawn(name);
      const grey = d && plain(d.raw);
      if (!c || c.length !== 7 || !grey) return;
      steps.push({ at: luminance(grey), light: luminance(c), rgb: channels(c) });
      if (!own(exact, d!.raw)) exact[d!.raw] = c;
    });
    steps.sort(function (a, b) { return a.at - b.at; });
    // From dark to light as Discord's, or the other way round: a dark theme's
    // colours on the light base. A step against that direction is left out, such
    // as a second background darker than the first.
    const up = steps.length > 1 && steps[0].light > steps[steps.length - 1].light ? -1 : 1;
    const ladder: typeof steps = [];
    steps.forEach(function (s) {
      const last = ladder[ladder.length - 1];
      if (!last || (s.light - last.light) * up >= 0) ladder.push(s);
    });
    const place = function (grey: Hex): Hex {
      const at = Math.sqrt(luminance(grey)); // closer to what the eye sees than luminance itself
      let i = 0;
      while (i < ladder.length - 1 && Math.sqrt(ladder[i + 1].at) < at) i++;
      const a = ladder[i];
      const b = ladder[Math.min(i + 1, ladder.length - 1)];
      const from = Math.sqrt(a.at);
      const to = Math.sqrt(b.at);
      const t = to > from ? clamp((at - from) / (to - from), 1) : 0;
      return toHex(a.rgb.map(function (n, k) { return n + (b.rgb[k] - n) * t; }));
    };
    const accentName = ["BRAND_500", "BRAND_560", "BRAND_NEW_500", "BLURPLE_50"].filter(function (n) { return resolve(own(side.raw, n), 0); })[0];
    const accent = resolve(own(side.raw, accentName || ""), 0) || resolve(own(side.semantic, "BUTTON_FILLED_BRAND_BACKGROUND"), 0);
    /** The same solid grey in Discord's dark and light themes: text on a button, a badge or a picture. */
    const onColor = function (name: string): boolean {
      const dark = definitions[name].darker || definitions[name].dark;
      const light = definitions[name].light;
      return !!dark && !!light && dark.raw === light.raw && (light.opacity === undefined || light.opacity >= 1);
    };
    names.forEach(function (name) {
      const d = drawn(name);
      const like = d && !own(colors, name) && plain(d.raw);
      if (!like) return;
      if (GREY.test(d!.raw)) {
        if (ladder.length > 1 && !onColor(name)) colors[name] = withOpacity(own(exact, d!.raw) || place(like), d!.opacity);
      }
      else if (ACCENT.test(d!.raw) && accent) colors[name] = withOpacity(asLightAs(accent.slice(0, 7), like), d!.opacity);
    });
  }

  const shown = function (name: string): Hex | null {
    const d = drawn(name);
    return own(colors, name) || (d ? plain(d.raw) : null);
  };
  const text = shown("TEXT_DEFAULT");
  const back = shown("CHANNEL_BACKGROUND_DEFAULT") || shown("BACKGROUND_BASE_LOWER");
  if (text && back && contrast(text, back) < READABLE) {
    none.problem = "Its text can't be read on its background.";
    return none;
  }
  return { colors: colors, count: Object.keys(colors).length, total: names.length, problem: "" };
}

// ---------------------------------------------------------------- Android's side

const SUFFIX: Record<Base, string> = { dark: "ash", darker: "dark", midnight: "onyx", light: "light" };

/**
 * The same colours for what Discord draws natively, such as messages: by the
 * names of Android's colour resources. A see-through colour has a resource per
 * name and theme (BORDER_SUBTLE is border_subtle_dark); a solid one only has
 * the raw colour's (neutral_86), which several names share: it gets the colour
 * that most of them have.
 */
export function nativeColors(theme: Theme, colors: Record<string, Hex>, base: Base, definitions: Definitions): { names: Record<string, Hex>; raw: Record<string, Hex> } {
  const names: Record<string, Hex> = {};
  const raw: Record<string, Hex> = {};
  const own = function (from: any, name: string): any { return Object.prototype.hasOwnProperty.call(from, name) ? from[name] : undefined; };
  const votes: Record<string, Record<string, number>> = Object.create(null);
  Object.keys(definitions).forEach(function (name) {
    const d = definitions[name][base];
    if (!d) return;
    const c: Hex | undefined = own(colors, name);
    if (d.opacity !== undefined && d.opacity < 1) {
      if (c) names[name.toLowerCase() + "_" + SUFFIX[base]] = c;
      return;
    }
    const of = votes[d.raw] || (votes[d.raw] = Object.create(null));
    of[c || ""] = (of[c || ""] || 0) + 1; // "" is Discord's own
  });
  const side = base === "light" ? theme.light : theme.dark;
  if (side) {
    Object.keys(side.raw).forEach(function (name) {
      const c = side.raw[name];
      if (c.charAt(0) === "#" && !votes[name]) raw[name.toLowerCase()] = c;
    });
  }
  Object.keys(votes).forEach(function (name) {
    const of = votes[name];
    let best = "";
    Object.keys(of).forEach(function (c) { if (c && of[c] > (best ? of[best] : 0)) best = c; });
    if (best && of[best] >= (of[""] || 0)) raw[name.toLowerCase()] = best;
  });
  return { names: names, raw: raw };
}
