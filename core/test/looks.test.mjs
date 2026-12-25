// Settings > Fushicho > Looks: the list of themes, a theme of one's own, fonts and icon packs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { filesOf, looksRoot, samplesOf, weightsOf } from "../scripts/looks.mjs";
import { definitions, discordRaw } from "./helpers/colors.mjs";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, mount } from "./helpers/harness.mjs";
import { loadSrc } from "./helpers/unit.mjs";
import { pump } from "./helpers/vendetta.mjs";

const URL = "https://raw.githubusercontent.com/Demonic1594/fushicho/main/looks/";
const sha = (t) => createHash("sha256").update(t).digest("hex");
const plain = (v) => JSON.parse(JSON.stringify(v));
const { makeTheme, readMade, PALETTES } = await loadSrc("src/themes/make.ts");
const { readTheme, buildColors, contrast } = await loadSrc("src/themes/colors.ts");

// ---------------------------------------------------------------- the lists
test("the lists in the repository hold together: links to https, pinned files, no doubles", () => {
  const all = JSON.parse(readFileSync(join(looksRoot, "index.json"), "utf8"));
  const ids = [...all.fonts, ...all.icons].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(all.themes.length >= 10 && all.fonts.length >= 20 && all.icons.length >= 8);
  for (const p of all.icons) assert.equal(p.samples.length, 3, p.id);
  for (const t of all.themes) assert.equal(t.colors.length, 2, t.name);
  for (const t of all.themes) assert.match(t.url, /^https:\/\/raw\.githubusercontent\.com\/.+\.json$/);
  for (const f of all.fonts) for (const x of f.faces) {
    assert.match(x.url, /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\//, f.id + " is pinned to a commit");
    assert.match(x.sha256, /^[0-9a-f]{64}$/);
    assert.ok(x.file.startsWith(f.id + "/") && x.min <= 400 && x.max >= 400 || f.faces.some((y) => y.min <= 400 && y.max >= 400), f.id);
  }
  for (const p of all.icons) {
    const text = readFileSync(join(looksRoot, "icons", p.id + ".json"), "utf8");
    assert.equal(sha(text), p.sha256, p.id);
    assert.match(JSON.parse(text).base, /\/[0-9a-f]{40}\/.+\/$/);
  }
});

test("a pack's files become names by folder, with the sharpest file of each", () => {
  assert.deepEqual(filesOf(["a/b/Bell.png", "a/b/Bell@3x.png", "a/b/Bell@2x.png", "a/b/X.png", "Y@1.5x.webp", "a/readme.md", "a/.DS_Store", "a/b,c.png"]),
    { "": { "@1.5x.webp": "Y" }, "a/b": { "@3x.png": "Bell", ".png": "X" } });
  assert.equal(weightsOf(Buffer.alloc(64)), null);
  assert.deepEqual(samplesOf({ "a/b": { "@3x.png": "BellIcon,X", ".png": "ChatIcon" } }, "https://x/"), ["https://x/a/b/BellIcon@3x.png", "https://x/a/b/ChatIcon.png"]);
});

// ---------------------------------------------------------------- a theme from three colours
test("every palette gives a theme whose texts can be read on every background, in all of Discord's looks", () => {
  for (const [name, background, text, accent] of PALETTES) {
    const made = readMade({ background, text, accent });
    assert.equal(typeof made, "object", name + ": " + made);
    const theme = readTheme(makeTheme(name, made));
    for (const base of ["dark", "darker", "midnight", "light"]) {
      const { colors: c, problem } = buildColors(theme, base, definitions(), discordRaw());
      assert.equal(problem, "");
      assert.equal(c.CHANNEL_BACKGROUND_DEFAULT, background);
      for (const back of ["CHANNEL_BACKGROUND_DEFAULT", "BACKGROUND_BASE_LOWEST", "BACKGROUND_BASE_LOW", "BACKGROUND_SURFACE_HIGH", "CARD_BACKGROUND_DEFAULT"]) {
        for (const [front, least] of [["TEXT_DEFAULT", 4.5], ["TEXT_STRONG", 4.5], ["TEXT_LINK", 3], ["TEXT_MUTED", 2.8]]) {
          assert.ok(contrast(c[front], c[back]) >= least, [name, base, front, back, c[front], c[back], contrast(c[front], c[back]).toFixed(2)].join(" "));
        }
      }
    }
  }
});

test("colours that can't be read are refused in words", () => {
  assert.deepEqual(plain(readMade({ background: "101418", text: "#FFF", accent: " #5865F2 " })), { background: "#101418", text: "#ffffff", accent: "#5865f2" });
  assert.match(readMade({ background: "", text: "#fff", accent: "blue" }), /the background and the accent/);
  assert.match(readMade({ background: "#808080", text: "#909090", accent: "#ff0000" }), /too close/);
});

// ---------------------------------------------------------------- in Discord
const font = { id: "lexend", name: "Lexend", about: "Made to be read faster", use: "text", licence: "OFL", faces: [{ url: "https://x.test/lexend.ttf", file: "lexend/all.ttf", size: 10, sha256: "a".repeat(64), min: 100, max: 900 }] };
const mono = { ...font, id: "fira-code", name: "Fira Code", use: "code", faces: [{ ...font.faces[0], url: "https://x.test/fira.ttf", file: "fira-code/all.ttf" }] };
const packText = JSON.stringify({ v: 1, base: "https://x.test/pack/", files: { "design/components/Icon/images": { "@2x.png": "BellIcon,GearIcon" } } });
const pack = { id: "plumpy", name: "Plumpy", about: "Thick and round", by: "Someone", from: "icons8.com", repo: "someone/icons", size: packText.length, sha256: sha(packText) };
const THEME = { name: "Harbor", spec: 2, semanticColors: { BACKGROUND_PRIMARY: ["#10202a", "#e8f1f2"], TEXT_NORMAL: ["#cfe4ee", "#12303f"] } };
const INDEX = JSON.stringify({ v: 1, themes: [{ name: "Harbor", by: "Someone", url: "https://x.test/harbor.json" }, { name: "bad", by: "x", url: "http://x.test/" }], fonts: [font, mono], icons: [pack] });

// React Native's module that says where a picture is: each function is asked in turn.
const RESOLVER = 210, COLORS = 211, PICKER = 212;
const extraModules = [
  { id: RESOLVER, code: `var asked = [];
    function resolve(asset) { for (var i = 0; i < asked.length; i++) { var r = asked[i]({ asset: asset }); if (r != null) return r; } return "Discord's own"; }
    module.exports = resolve; resolve.addCustomSourceTransformer = function (f) { asked.push(f); };
    __test.resolve = resolve;` },
  { id: COLORS, code: `module.exports = { SemanticColor: ${JSON.stringify(definitions())}, RawColor: ${JSON.stringify(discordRaw())} };` },
  { id: PICKER, code: `exports.default = function (p) { __test.picker = p; };
    require(213).fileFinishedImporting("modules/color_picker/native/showCustomColorPickerActionSheet.tsx");` },
  { id: 213, code: "exports.fileFinishedImporting = function () {};" },
];
async function world(o = {}) {
  const served = { [URL + "index.json"]: INDEX, [URL + "icons/plumpy.json"]: packText, "https://x.test/harbor.json": JSON.stringify(THEME), ...o.served };
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: o.config || DEFAULT_NATIVE.config, ...o.native } });
  Object.assign(w.T.fs, o.fs);
  w.loadCore();
  w.boot({ mainExtra: `require(${RESOLVER}); require(${COLORS}); ${o.noPicker ? "" : `require(${PICKER});`}`, extraModules });
  w.fetched = [];
  w.context.fetch = (u) => { w.fetched.push(u); return Promise.resolve({ status: served[u] === undefined ? 404 : 200, url: u, text: async () => served[u] }); };
  await pump(w, 6);
  w.resolveAsset = (a) => w.T.resolve(a);
  return w;
}
const settle = async (w, m) => { await pump(w, 8); m.rerender(); };
async function show(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const m = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page === "main" ? page : "compat:" + page } } }), w.T);
  await settle(w, m);
  return m;
}
async function press(w, m, key) {
  const row = byKey(m.tree, key);
  assert.ok(row, key + " is there: " + collectElements(m.tree).map((e) => e.key).filter(Boolean).join(" "));
  row.props.onPress();
  await settle(w, m);
}
const field = (m, key) => collectElements(byKey(m.tree, key)).find((e) => typeof e.props.onChange === "function").props;
const type = (m, key, text) => { field(m, key).onChange(text); m.rerender(); };
const all = (m) => JSON.stringify(collectElements(m.tree).map((e) => [e.props.label, e.props.subLabel, e.props.children]).flat(3));

test("looks: a theme from the list is looked at and added", async () => {
  const w = await world();
  const m = await show(w, "theme-list");
  assert.ok(!byKey(m.tree, "listed:http://x.test/"), "only https");
  await press(w, m, "listed:https://x.test/harbor.json");
  assert.ok(byKey(m.tree, "theme-candidate"));
  await press(w, m, "theme-add-use");
  const t = plain(w.savedConfig().themes);
  assert.equal(t.list[0].name, "Harbor");
  assert.equal(t.on, t.list[0].key);
});

test("looks: a theme of one's own is made from three colours, kept, and can be changed later", async () => {
  const w = await world();
  const m = await show(w, "theme-make");
  await press(w, m, "palette:Forest");
  type(m, "make-name", "Mine");
  type(m, "make-accent", "#ffffff0");
  assert.ok(byKey(m.tree, "make-problem"));
  await press(w, m, "make-pick-accent");
  w.T.picker.onSelect(0x00ff88);
  m.rerender();
  assert.equal(field(m, "make-accent").value, "#00ff88");
  type(m, "make-accent", "ff8800");
  assert.ok(byKey(m.tree, "make-sample"));
  await press(w, m, "make-use");
  let t = plain(w.savedConfig().themes);
  assert.deepEqual([t.list.length, t.list[0].name, t.on], [1, "Mine", t.list[0].key]);
  assert.deepEqual(t.list[0].made, { background: "#101a14", text: "#d8e8dc", accent: "#ff8800" });

  const p = await show(w, "theme-" + t.on.slice(-6));
  assert.ok(byKey(p.tree, "theme-change"));
  byKey(p.tree, "theme-change").props.onPress();
  const again = await show(w, "theme-make");
  assert.equal(field(again, "make-name").value, "Mine");
  type(again, "make-background", "#201010");
  await press(w, again, "make-use");
  t = plain(w.savedConfig().themes);
  assert.equal(t.list.length, 1, "changed, not added again");
  assert.equal(t.list[0].made.background, "#201010");
});

test("looks: a font is downloaded, named for the loader, and asks for a restart; Discord's own comes back", async () => {
  const w = await world();
  const m = await show(w, "fonts");
  await press(w, m, "font:lexend");
  assert.deepEqual(plain(w.T.fonts), [["https://x.test/lexend.ttf", "fonts/lexend/all.ttf", "a".repeat(64)]]);
  const on = () => JSON.parse(w.T.fs["fonts/active.json"]);
  assert.deepEqual(on().text, { id: "lexend", name: "Lexend", source: "", faces: [{ file: "fonts/lexend/all.ttf", min: 100, max: 900 }] });
  assert.ok(byKey(m.tree, "font-restart"));
  await press(w, m, "font:fira-code");
  assert.equal(on().key, "lexend+fira-code");
  await press(w, m, "font-own:text");
  assert.deepEqual([on().text, on().key], [null, "+fira-code"]);
  assert.equal(w.T.fs["fonts/lexend/all.ttf"], undefined, "a font that isn't used any more goes");
  await press(w, m, "font-own:code");
  assert.equal(w.T.fs["fonts/active.json"], undefined);
  assert.ok(!byKey(m.tree, "font-restart"), "back to what Discord started with");
});

test("looks: a font from a link, alone or as a font made for Bunny; other links are refused in words", async () => {
  const bunny = JSON.stringify({ spec: 1, name: "Two Weights", main: { "ggsans-Normal": "https://x.test/n.ttf", "ggsans-BoldItalic": "https://x.test/b.otf", "NotoSans-Normal": "https://x.test/no.ttf" } });
  const w = await world({ served: { "https://x.test/two.json": bunny, "https://x.test/page": "<!DOCTYPE html>" } });
  const m = await show(w, "fonts");
  const link = async (url) => {
    type(m, "font-link", url);
    await press(w, m, "font-link-use");
  };
  w.T.fontWeights = [200, 800];
  await link("https://x.test/My_Font%5Bwght%5D.ttf");
  let on = JSON.parse(w.T.fs["fonts/active.json"]);
  assert.equal(on.text.name, "My Font");
  assert.deepEqual([on.text.faces[0].min, on.text.faces[0].max], [200, 800]);
  w.T.fontWeights = [400, 400];
  await link("https://x.test/two.json");
  on = JSON.parse(w.T.fs["fonts/active.json"]);
  assert.equal(on.text.name, "Two Weights");
  assert.deepEqual(on.text.faces.map((f) => [f.min, f.max, !!f.italic]), [[400, 400, false], [700, 700, true]]);
  await link("https://x.test/page");
  assert.match(all(m), /no font/);
  w.T.fontError = "unknown method: fonts.download";
  await link("https://x.test/a.ttf");
  assert.match(all(m), /too old for fonts/);
  assert.equal(JSON.parse(w.T.fs["fonts/active.json"]).text.name, "Two Weights", "the font from before stays");
});

const bell = { __packager_asset: true, httpServerLocation: "/assets/design/components/Icon/images", name: "BellIcon", type: "png", scales: [2, 3], width: 24, height: 24 };
test("looks: an icon pack's pictures take the place of Discord's, also after the next start", async () => {
  const w = await world();
  const m = await show(w, "icons");
  assert.equal(w.resolveAsset(bell), "Discord's own");
  await press(w, m, "pack:plumpy");
  assert.deepEqual(plain(w.resolveAsset(bell)), { __packager_asset: true, width: 24, height: 24, scale: 2, uri: "https://x.test/pack/design/components/Icon/images/BellIcon@2x.png" });
  assert.equal(w.resolveAsset({ ...bell, name: "OtherIcon" }), "Discord's own");
  assert.equal(w.resolveAsset({ ...bell, httpServerLocation: "/assets/images" }), "Discord's own");
  assert.equal(w.resolveAsset(null), "Discord's own");

  const next = await world({ config: w.savedConfig(), fs: { "looks/icons.json": packText } });
  assert.match(next.resolveAsset(bell).uri, /BellIcon@2x/);
  assert.deepEqual(next.fetched, [], "nothing is asked for at the start");
  const n = await show(next, "icons");
  await press(next, n, "pack-own");
  assert.equal(next.resolveAsset(bell), "Discord's own");

  const safe = await world({ config: w.savedConfig(), native: { safeModeReason: "user" }, fs: { "looks/icons.json": packText } });
  assert.equal(safe.resolveAsset(bell), "Discord's own");
});

test("looks: a pack whose list isn't the one in the index is refused, and without a list the page says so", async () => {
  const w = await world({ served: { [URL + "icons/plumpy.json"]: packText + " " } });
  const m = await show(w, "icons");
  await press(w, m, "pack:plumpy");
  assert.match(all(m), /just changed/);
  assert.equal(w.resolveAsset(bell), "Discord's own");
  const none = await world({ served: { [URL + "index.json"]: undefined } });
  const n = await show(none, "icons");
  assert.match(all(n), /404/);
  assert.ok(byKey(n.tree, "look-retry"));
});
