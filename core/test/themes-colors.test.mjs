// Reading themes made for other mobile clients and turning them into colours
// for the names today's Discord has (src/themes/colors.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { definitions, discordRaw, TOKENS } from "./helpers/colors.mjs";
import { loadSrc } from "./helpers/unit.mjs";

const { readTheme, buildColors, nativeColors, parseColor, contrast } = await loadSrc("src/themes/colors.ts");

/** A theme as published for Vendetta and Bunny: the names of Discord in 2023, [dark, light]. */
const OLD = {
  name: "Harbor", spec: 2, authors: [{ name: "Someone", id: "1" }],
  semanticColors: {
    BACKGROUND_PRIMARY: ["#10202a", "#e8f1f2"], BACKGROUND_SECONDARY: ["#0c1820", "#dbe8ea"], BACKGROUND_TERTIARY: ["#081016", "#cfdfe2"],
    BACKGROUND_FLOATING: ["#182c38", "#ffffff"], HEADER_PRIMARY: ["#f2fbff", "#06141b"], TEXT_NORMAL: ["#cfe4ee", "#12303f"], TEXT_MUTED: ["#7fa0b0", "#4a6b7a"],
    TEXT_LINK: ["#5cc8ff", "#0a6a96"],
  },
  rawColors: { BRAND_500: "#2fb8a0", RED_400: "#ff6b6b", PRIMARY_230: "#cfe4ee" },
};
const build = (json, base = "darker") => buildColors(readTheme(json), base, definitions(), discordRaw());

test("colours are read in the forms themes use; anything else is refused, not guessed", () => {
  assert.equal(parseColor("#ABC"), "#aabbcc");
  assert.equal(parseColor("#abcd"), "#aabbccdd");
  assert.equal(parseColor("#A1B2C3"), "#a1b2c3");
  assert.equal(parseColor("#A1B2C380"), "#a1b2c380");
  assert.equal(parseColor("#a1b2c3ff"), "#a1b2c3", "full alpha adds nothing");
  assert.equal(parseColor("rgba(16, 32, 48, 0.5)"), "#10203080");
  assert.equal(parseColor("rgb(300,0,-4)"), "#ff0000");
  assert.equal(parseColor("transparent"), "#00000000");
  for (const bad of ["", "red;", "#12", "#12345", "url(x)", null, 5, {}, "rgba(1,2)"]) assert.equal(parseColor(bad), null, String(bad));
});

test("a theme made for old colour names colours today's: each background, text and accent lands where it belongs", () => {
  const c = build(OLD).colors;
  assert.equal(c.CHANNEL_BACKGROUND_DEFAULT, "#10202a");
  assert.equal(c.BACKGROUND_BASE_LOWER, "#10202a");
  assert.equal(c.BACKGROUND_BASE_LOW, "#0c1820");
  assert.equal(c.BACKGROUND_BASE_LOWEST, "#081016");
  assert.equal(c.BACKGROUND_SURFACE_HIGH, "#182c38");
  assert.equal(c.TEXT_DEFAULT, "#cfe4ee");
  assert.equal(c.TEXT_STRONG, "#f2fbff");
  assert.equal(c.TEXT_MUTED, "#7fa0b0");
  assert.equal(c.TEXT_LINK, "#5cc8ff", "a name that still exists is used as it is");
  assert.equal(c.STATUS_DANGER, "#ff6b6b", "through the raw colour it draws from");
  const light = build(OLD, "light").colors;
  assert.equal(light.CHANNEL_BACKGROUND_DEFAULT, "#e8f1f2");
  assert.equal(light.TEXT_DEFAULT, "#12303f");
});

test("nothing keeps Discord's grey or blurple next to the theme: every name gets a colour, in order from dark to light", () => {
  const { colors, count, total } = build(OLD);
  assert.deepEqual([count, total], [Object.keys(TOKENS).length - 1, Object.keys(TOKENS).length]);
  assert.equal(colors.CONTROL_PRIMARY_TEXT_DEFAULT, undefined, "white in Discord's dark and light themes: it is on a colour, not on the background");
  const lum = (x) => contrast(x, "#000000");
  // Between the floating background and muted text, as in Discord's own ramp.
  assert.ok(lum(colors.CARD_BACKGROUND_DEFAULT) <= lum(colors.CUSTOM_STATUS_BUBBLE_BG) && lum(colors.CUSTOM_STATUS_BUBBLE_BG) < lum(colors.SPINE_DEFAULT) && lum(colors.SPINE_DEFAULT) < lum(colors.CHANNELS_DEFAULT), JSON.stringify(colors));
  assert.match(colors.BORDER_SUBTLE, /^#[0-9a-f]{6}1f$/, "keeps Discord's opacity");
  assert.notEqual(colors.BORDER_SUBTLE, "#97979f1f");
});

test("dark colours on Discord's light base, or light ones on the dark base: text stays readable on every background", () => {
  // Many published themes have the same colours in both places.
  const both = (n) => ({ ...OLD, semanticColors: Object.fromEntries(Object.entries(OLD.semanticColors).map(([k, v]) => [k, [v[n], v[n]]])) });
  for (const [n, base] of [[0, "light"], [1, "darker"], [0, "darker"], [1, "light"]]) {
    const c = build(both(n), base).colors;
    for (const back of ["CHANNEL_BACKGROUND_DEFAULT", "BACKGROUND_BASE_LOWEST", "BACKGROUND_SURFACE_HIGH", "CARD_BACKGROUND_DEFAULT", "MOBILE_CHATINPUT_BACKGROUND_DEFAULT", "CUSTOM_STATUS_BUBBLE_BG"]) {
      for (const text of ["TEXT_DEFAULT", "TEXT_STRONG"]) assert.ok(contrast(c[text], c[back]) > 7, [n, base, text, c[text], back, c[back]].join(" "));
      assert.ok(contrast(c.CHANNELS_DEFAULT, c[back]) > 2, [n, base, "CHANNELS_DEFAULT", c.CHANNELS_DEFAULT, back, c[back]].join(" "));
    }
  }
});

test("the accent keeps Discord's own brightness at each step, so text on buttons stays readable with any accent", () => {
  const raw = discordRaw();
  const own = contrast(raw.BLURPLE_50, "#ffffff");
  for (const accent of ["#2fb8a0", "#cba6f7", "#ffff00", "#101010", "#ffffff"]) {
    const c = build({ ...OLD, rawColors: { BRAND_500: accent } }).colors;
    const got = contrast(c.CONTROL_PRIMARY_BACKGROUND_DEFAULT, "#ffffff");
    assert.ok(Math.abs(got - own) < 0.35, accent + " → " + c.CONTROL_PRIMARY_BACKGROUND_DEFAULT + " has contrast " + got + ", Discord's own " + own);
    // Pastel or not, it stays as strong a colour as it was.
    const strength = (x) => { const n = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255); const hi = Math.max(...n), lo = Math.min(...n); return hi === lo ? 0 : (hi - lo) / (1 - Math.abs(hi + lo - 1)); };
    assert.ok(Math.abs(strength(c.CONTROL_PRIMARY_BACKGROUND_DEFAULT) - strength(accent)) < 0.05, accent + " → " + c.CONTROL_PRIMARY_BACKGROUND_DEFAULT);
    assert.ok(c.MENTION_BACKGROUND.startsWith(c.CONTROL_PRIMARY_BACKGROUND_DEFAULT) && c.MENTION_BACKGROUND.endsWith("3d"));
  }
});

test("Bunny's newer form and Unbound's are read too, with references and opacity; for one kind of base only", () => {
  const spec3 = { spec: 3, display: { name: "Three" }, main: { type: "dark", semantic: { TEXT_DEFAULT: "#eeeeee", TEXT_LINK: { type: "color", value: "RED_400", opacity: 0.5 }, STATUS_DANGER: { type: "raw", value: "#123456" } }, raw: { RED_400: "#ff0000" } } };
  const c = build(spec3).colors;
  assert.deepEqual([c.TEXT_DEFAULT, c.TEXT_LINK, c.STATUS_DANGER], ["#eeeeee", "#ff000080", "#123456"]);
  assert.equal(build(spec3, "light").count, 0, "a dark theme leaves Discord's light theme alone");
  const unbound = { type: "midnight", semantic: { TEXT_DEFAULT: { type: "raw", value: "RED_400" }, TEXT_LINK: { type: "color", value: "#00ff00", opacity: 0.5 } }, raw: { RED_400: "#ff0000", NEUTRAL_86: "#010203" } };
  const u = build(unbound).colors;
  assert.deepEqual([u.TEXT_DEFAULT, u.TEXT_LINK, u.CHANNEL_BACKGROUND_DEFAULT], ["#ff0000", "#00ff0080", "#010203"]);
  assert.equal(u.BACKGROUND_BASE_LOWEST, undefined, "a theme written for today's names isn't added to");
});

test("an old theme with colours for one look only leaves the other alone, also when it lists base colours", () => {
  const only = (pick) => ({ ...OLD, semanticColors: Object.fromEntries(Object.entries(OLD.semanticColors).map(([n, c]) => [n, pick ? [null, c[1]] : [c[0]]])), rawColors: { ...OLD.rawColors, WHITE: "#cfe4ee", NEUTRAL_1: "#cfe4ee" } });
  const dark = readTheme(only(0));
  assert.equal(dark.light, null);
  assert.deepEqual([build(only(0), "light").count, build(only(0), "darker").count > 0], [0, true]);
  assert.deepEqual([build(only(1), "darker").count, build(only(1), "light").count > 0], [0, true]);
  // One that was kept before this was put right.
  const kept = { ...dark, light: { semantic: {}, raw: dark.dark.raw } };
  assert.equal(readTheme(kept).light, null);
  // Base colours alone, such as another accent, are meant for every look.
  const accent = readTheme({ name: "Teal", spec: 2, rawColors: { BRAND_500: "#2fb8a0" } });
  assert.ok(accent.dark && accent.light);
});

test("what isn't a theme is refused with a reason; broken parts of one are left out and counted", () => {
  for (const [json, why] of [[null, /isn't a theme/], [[], /isn't a theme/], [{ name: "x" }, /isn't a theme/], [{ spec: 2, name: "x", semanticColors: {} }, /no colours/], [{ spec: 9, main: {} }, /isn't a theme/]]) {
    assert.throws(() => readTheme(json), why, JSON.stringify(json));
  }
  const t = readTheme({ ...OLD, name: "  A\nB  ", semanticColors: { ...OLD.semanticColors, TEXT_LINK: ["nope", false], "bad name!": ["#fff"], __proto__: ["#fff"] }, rawColors: { BRAND_500: "url(x)" } });
  assert.equal(t.name, "A B");
  assert.equal(t.skipped, 3);
  assert.equal(readTheme({ ...OLD, name: undefined }).name, "Unnamed theme");
  assert.equal(JSON.stringify(readTheme(JSON.parse(JSON.stringify(readTheme(OLD))))), JSON.stringify(readTheme(OLD)), "what is saved reads back the same");
});

test("a theme whose text would disappear in its background isn't used", () => {
  const same = build({ ...OLD, semanticColors: { ...OLD.semanticColors, TEXT_NORMAL: ["#10212b", "#12303f"] } });
  assert.equal(same.count, 0);
  assert.match(same.problem, /can't be read/);
  assert.equal(build({ ...OLD, semanticColors: { ...OLD.semanticColors, TEXT_NORMAL: ["#10212b", "#12303f"] } }, "light").problem, "");
});

test("the native side gets one colour per name Android knows: see-through ones by theme, solid ones by the raw colour they draw from", () => {
  const theme = readTheme(OLD);
  const built = buildColors(theme, "darker", definitions(), discordRaw()).colors;
  const n = nativeColors(theme, built, "darker", definitions());
  assert.equal(n.names.border_subtle_dark, built.BORDER_SUBTLE, "JavaScript's darker is _dark there");
  assert.equal(n.names.mention_background_dark, built.MENTION_BACKGROUND);
  assert.equal(n.names.text_default_dark, undefined, "a solid colour has no name of its own there");
  assert.equal(n.raw.neutral_86, "#10202a", "the chat's background");
  assert.equal(n.raw.neutral_5, "#cfe4ee", "text");
  assert.equal(n.raw.neutral_29, "#7fa0b0");
  assert.equal(n.raw.blue_new_37, "#5cc8ff");
  assert.equal(n.raw.brand_500, "#2fb8a0", "a raw colour of the theme no name draws from");
  assert.equal(n.raw.neutral_1, undefined, "white on buttons stays white");
  for (const [base, suffix] of [["dark", "ash"], ["midnight", "onyx"], ["light", "light"]]) {
    const b = buildColors(theme, base, definitions(), discordRaw()).colors;
    assert.equal(nativeColors(theme, b, base, definitions()).names["border_subtle_" + suffix], b.BORDER_SUBTLE);
  }
});

test("names that share a raw colour but not a theme colour: the native side gets what most of them have", () => {
  const defs = { A: { darker: { raw: "NEUTRAL_9", opacity: 1 } }, B: { darker: { raw: "NEUTRAL_9", opacity: 1 } }, C: { darker: { raw: "NEUTRAL_9", opacity: 1 } }, D: { darker: { raw: "RED_1", opacity: 1 } }, E: { darker: { raw: "RED_1", opacity: 1 } } };
  const theme = { fushicho: 1, name: "x", old: false, dark: { semantic: {}, raw: {} }, light: null, skipped: 0 };
  assert.equal(nativeColors(theme, { A: "#111111", B: "#222222", C: "#222222" }, "darker", defs).raw.neutral_9, "#222222");
  assert.equal(nativeColors(theme, { A: "#111111" }, "darker", defs).raw.neutral_9, undefined, "most keep Discord's");
  assert.equal(nativeColors(theme, { D: "#ff0000" }, "darker", defs).raw.red_1, "#ff0000", "even: the theme's");
});
