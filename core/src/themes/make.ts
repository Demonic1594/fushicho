import { contrast, parseColor, type Hex } from "./colors";

/**
 * A theme from three colours: what it says about the rest of Discord's colours
 * is worked out here, in the format published themes have, so it is read, shown
 * and filled in like any of those (colors.ts).
 */
export interface Made { background: Hex; text: Hex; accent: Hex }

/** Starting points for a theme of one's own: name, background, text, accent. */
export const PALETTES: Array<[string, Hex, Hex, Hex]> = [
  ["Black", "#000000", "#e4e4e7", "#5865f2"],
  ["Night", "#0d1018", "#dde4f0", "#6aa5ff"],
  ["Ocean", "#0a1b24", "#d2e6ef", "#3fb6d6"],
  ["Forest", "#101a14", "#d8e8dc", "#5fc58a"],
  ["Plum", "#1a1122", "#ebdff5", "#c08af5"],
  ["Ember", "#1d1310", "#f3e3da", "#ff8a5c"],
  ["Paper", "#faf6ec", "#3b3428", "#a8642a"],
  ["Sakura", "#fff4f7", "#4b2a37", "#c94f7c"],
];

const channels = function (c: Hex): number[] { return [1, 3, 5].map(function (i) { return parseInt(c.slice(i, i + 2), 16); }); };
/** From `a` towards `b`: 0 is `a`, 1 is `b`. */
function mix(a: Hex, b: Hex, t: number): Hex {
  const y = channels(b);
  return "#" + channels(a).map(function (n, i) { return ("0" + Math.round(n + (y[i] - n) * t).toString(16)).slice(-2); }).join("");
}

/** The colours as they are kept, or what is wrong with them. */
export function readMade(from: { background: string; text: string; accent: string }): Made | string {
  const read = function (v: string): Hex | null {
    const typed = String(v || "").trim();
    const c = parseColor(/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(typed) ? "#" + typed : typed);
    return c && c.length === 7 ? c : null;
  };
  const made: any = { background: read(from.background), text: read(from.text), accent: read(from.accent) };
  const bad = Object.keys(made).filter(function (n) { return !made[n]; });
  if (bad.length) return "Enter a colour for " + bad.map(function (n) { return n === "background" ? "the background" : "the " + n; }).join(" and ") + ", like #1a2b3c.";
  if (contrast(made.text, made.background) < 4.5) return "The text is too close to the background to be read well. Make one of them lighter or darker.";
  return made;
}

/** The theme's file, as other clients would read it too. */
export function makeTheme(name: string, c: Made): any {
  const dark = contrast(c.background, "#ffffff") > contrast(c.background, "#000000");
  const strong = dark ? "#ffffff" : "#000000";
  // Links have to be read as well: an accent too close to the background moves towards the text.
  let link = c.accent;
  for (let i = 1; i <= 10 && contrast(link, c.background) < 3.5; i++) link = mix(c.accent, c.text, i / 10);
  const semantic: Record<string, Hex> = {
    BACKGROUND_TERTIARY: mix(c.background, "#000000", dark ? 0.3 : 0.06),
    BACKGROUND_PRIMARY: c.background,
    BACKGROUND_SECONDARY: mix(c.background, c.text, dark ? 0.035 : 0.025),
    BACKGROUND_FLOATING: dark ? mix(c.background, c.text, 0.07) : mix(c.background, "#ffffff", 0.6),
    TEXT_MUTED: mix(c.text, c.background, 0.38),
    HEADER_SECONDARY: mix(c.text, c.background, 0.2),
    TEXT_NORMAL: c.text,
    HEADER_PRIMARY: mix(c.text, strong, 0.5),
    TEXT_LINK: link,
  };
  const colors: Record<string, [Hex, Hex]> = {};
  // The same in Discord's dark and light looks: it was made to be seen.
  Object.keys(semantic).forEach(function (n) { colors[n] = [semantic[n], semantic[n]]; });
  return { name: name, spec: 2, semanticColors: colors, rawColors: { BRAND_500: c.accent } };
}
