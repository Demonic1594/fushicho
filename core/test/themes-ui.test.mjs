// Themes in the built core: Settings > Fushicho > Themes, and the next start.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { definitions, discordRaw } from "./helpers/colors.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount } from "./helpers/harness.mjs";
import { pump } from "./helpers/vendetta.mjs";

const URL = "https://raw.githubusercontent.com/someone/themes/main/harbor.json";
const HARBOR = {
  name: "Harbor", spec: 2, authors: [{ name: "Ada", id: "1" }],
  semanticColors: { BACKGROUND_PRIMARY: ["#10202a", "#e8f1f2"], BACKGROUND_TERTIARY: ["#081016", "#cfdfe2"], HEADER_PRIMARY: ["#f2fbff", "#06141b"], TEXT_NORMAL: ["#cfe4ee", "#12303f"], TEXT_MUTED: ["#7fa0b0", "#4a6b7a"] },
  rawColors: { BRAND_500: "#2aa198", NOT_A_COLOUR: "blueish" },
};
const DUSK = { spec: 3, main: { type: "dark", semantic: { TEXT_DEFAULT: "#ffeedd", CHANNEL_BACKGROUND_DEFAULT: "#201010" } }, display: { name: "Dusk" } };
const COLORS = 200, READER = 201;
const extraModules = [
  { id: COLORS, code: `module.exports = { SemanticColor: ${JSON.stringify(definitions())}, RawColor: ${JSON.stringify(discordRaw())} };` },
  // Discord's screens read their colours as they load.
  { id: READER, deps: [COLORS], code: `var C = require(${COLORS}); var of = function (t, n) { return C.RawColor[C.SemanticColor[n][t].raw]; };
    __test.seen = { back: of("darker", "CHANNEL_BACKGROUND_DEFAULT"), text: of("darker", "TEXT_DEFAULT"), light: of("light", "TEXT_DEFAULT") };` },
];
const NAV = { ...DEFAULT_NATIVE.config };

async function world(o = {}) {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: o.config || NAV, ...(o.native || {}) }, options: o.options });
  if (o.theme) w.run(`globalThis.__fushicho_theme = ${JSON.stringify(o.theme)};`, "native.js");
  Object.assign(w.T.fs, o.files || {});
  w.loadCore();
  w.boot({ mainExtra: `require(${READER});`, extraModules });
  await w.settle();
  w.tick(5000);
  await w.settle();
  const web = o.web || { [URL]: JSON.stringify(HARBOR) };
  w.context.fetch = (u) => Promise.resolve(web[u] === undefined ? { status: 404, url: u, text: async () => "404" } : { status: 200, url: u, text: async () => web[u] });
  return w;
}
/** The start after this one, as the loader does it. */
const nextStart = (w, o = {}) => world({ config: w.savedConfig(), theme: w.T.fs["themes/active.json"], files: { ...w.T.fs }, ...o });
function open(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
}
const settle = async (w, m) => { await pump(w, 6); m.rerender(); };
const show = async (w, page) => { const m = open(w, page); await settle(w, m); return m; };
const press = async (w, m, key) => { const r = byKey(m.tree, key); assert.ok(r, key + " in " + labelsOf(m.tree).join(" | ")); r.props.onPress(); await settle(w, m); };
const type = (m, text) => { collectElements(m.tree).find((e) => e.props && typeof e.props.onChange === "function").props.onChange(text); m.rerender(); };
const pushed = (w) => w.T.navigation.pushes.at(-1).params.fushichoPage;
const all = (m) => JSON.stringify(collectElements(m.tree).map((e) => [e.props.label, e.props.subLabel, e.props.children, e.props.style]).flat(3));
async function look(w, what = URL) {
  const m = await show(w, "compat:themes");
  type(m, what);
  await press(w, m, "theme-look");
  return m;
}

test("the settings lead to the themes page, which says what works and starts with Discord's own look", async () => {
  const w = await world();
  const main = await show(w, "main");
  assert.match(all(main), /Discord's own look/);
  await press(w, main, "themes");
  assert.equal(pushed(w), "compat:themes");
  const m = await show(w, "compat:themes");
  assert.match(all(m), /Vendetta, Bunny, Revenge, Kettu and Unbound/);
  assert.ok(byKey(m.tree, "theme-none"));
  assert.equal(byKey(m.tree, "theme-restart"), undefined);
});

test("a link is looked at first, with a picture of its colours; adding it shows it after a restart, from the first screen on", async () => {
  const w = await world();
  const m = await look(w);
  assert.match(all(m), /Harbor/);
  assert.match(all(m), /by Ada/);
  assert.match(all(m), /1 colour can't be read/);
  assert.match(all(m), /#10202a/, "the dark look");
  assert.match(all(m), /#e8f1f2/, "the light look");
  assert.equal(Object.keys(w.T.fs).filter((f) => f.startsWith("themes/")).length, 0, "nothing kept yet");
  await press(w, m, "theme-add-use");
  assert.match(all(m), /Restart Discord/);
  const themes = w.savedConfig().themes;
  assert.equal(themes.list.length, 1);
  assert.equal(themes.on, themes.list[0].key);
  assert.notEqual(w.T.seen.back, "#10202a", "this run stays as it is");
  await press(w, m, "theme-restart");
  assert.ok(w.T.bridgeCalls.some((c) => c.method === "app.restart"));

  const next = await nextStart(w);
  assert.deepEqual({ ...next.T.seen }, { back: "#10202a", text: "#cfe4ee", light: "#12303f" });
  const again = await show(next, "compat:themes");
  assert.equal(byKey(again.tree, "theme-restart"), undefined);
  assert.match(all(await show(next, "main")), /Harbor/);
});

test("a theme's own page: what it is, use it, go back to Discord's look, remove it", async () => {
  const w = await world({ web: { [URL]: JSON.stringify(DUSK) } });
  const m = await look(w);
  await press(w, m, "theme-add");
  assert.equal(w.savedConfig().themes.on, "");
  const key = w.savedConfig().themes.list[0].key;
  await press(w, m, "theme:" + key);
  const page = pushed(w);
  assert.match(page, /^compat:theme-[0-9a-f]{6}$/);
  let p = await show(w, page);
  assert.equal(w.T.navigation.options.at(-1).title, "Dusk");
  assert.match(all(p), /only has colours for Discord's dark looks/);
  await press(w, p, "theme-use");
  assert.equal(w.savedConfig().themes.on, key);
  const m2 = await show(w, "compat:themes");
  await press(w, m2, "theme-none");
  assert.equal(w.savedConfig().themes.on, "");
  p = await show(w, page);
  await press(w, p, "theme-remove");
  w.T.alerts.at(-1).buttons.find((b) => b.text === "Remove").onPress();
  await settle(w, p);
  assert.deepEqual(w.savedConfig().themes.list, []);
  assert.deepEqual(Object.keys(w.T.fs).filter((f) => f.startsWith("themes/")), []);
  assert.match(all(await show(w, page)), /isn't here any more/);
});

test("what isn't a theme is refused in plain words, and the text stays to be corrected", async () => {
  const w = await world({ web: { "https://example.com/page.html": "<!doctype html>" } });
  const m = await look(w, "https://example.com/page.html");
  assert.match(all(m), /leads to a web page/);
  type(m, "https://example.com/gone.json");
  await press(w, m, "theme-look");
  assert.match(all(m), /404/);
  type(m, "{\"name\": \"half");
  await press(w, m, "theme-look");
  assert.match(all(m), /JSON/);
});

test("in safe mode Discord keeps its own colours, and the page says why", async () => {
  const w = await world();
  const m = await look(w);
  await press(w, m, "theme-add-use");
  const safe = await nextStart(w, { native: { safeModeReason: "crash-loop" } });
  assert.notEqual(safe.T.seen.back, "#10202a");
  assert.match(all(await show(safe, "compat:themes")), /safe mode/i);
  assert.equal(safe.T.fs["config.json"], w.T.fs["config.json"], "the choice stays");
});

test("the diagnostics say which theme is on, how much of it is used, and what Android's side made of it", async () => {
  const w = await world();
  const m = await look(w);
  await press(w, m, "theme-add-use");
  const next = await nextStart(w, { native: { nativeTheme: "512 colours" } });
  const d = await show(next, "logs");
  await press(next, d, "diag-share");
  await pump(next, 6);
  const text = next.T.shared.at(-1).message;
  assert.match(text, /Theme: Harbor \(harbor-[0-9a-f]{6}\), \d+ of \d+ colours; Android: 512 colours/);
});
