// Themes in Discord: kept, built, written into Discord's colour table before
// its first use (src/themes/index.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { definitions, discordRaw } from "./helpers/colors.mjs";
import { loadSrc, memLog } from "./helpers/unit.mjs";

const { createThemes, readSaved, savedColor } = await loadSrc("src/themes/index.ts");

const HARBOR = {
  name: "Harbor", spec: 2, authors: [{ name: "Someone", id: "1" }],
  semanticColors: { BACKGROUND_PRIMARY: ["#10202a", "#e8f1f2"], BACKGROUND_TERTIARY: ["#081016", "#cfdfe2"], HEADER_PRIMARY: ["#f2fbff", "#06141b"], TEXT_NORMAL: ["#cfe4ee", "#12303f"], TEXT_MUTED: ["#7fa0b0", "#4a6b7a"] },
  rawColors: { BRAND_500: "#2fb8a0", RED_400: "#ff6b6b" },
};
const URL = "https://example.github.io/themes/harbor.json";

/** Discord's module, with its resolver. */
function discord() {
  const SemanticColor = definitions(), RawColor = discordRaw();
  const resolve = (theme, name) => { const d = SemanticColor[name][theme]; const c = RawColor[d.raw].slice(0, 7); return d.opacity < 1 ? c + Math.round(d.opacity * 255).toString(16).padStart(2, "0") : RawColor[d.raw]; };
  return { SemanticColor, RawColor, resolve };
}

function world(o = {}) {
  const files = o.files || {}, web = o.web || { [URL]: JSON.stringify(HARBOR) }, log = memLog(), config = o.config || { data: {}, saves: 0 };
  const waiting = [];
  const D = o.discord || discord();
  const deps = {
    config: { data: config.data, save() { config.saves++; }, flush: async () => o.flush !== false },
    bridge: { available: true, call: async (m, p, t) => {
      if (o.refuse && o.refuse.test(p) && m === "fs.write") throw new Error("disk full");
      if (m === "fs.write") { files[p] = t; return true; }
      if (m === "fs.read") return p in files ? files[p] : null;
      if (m === "fs.delete") { const had = p in files; delete files[p]; return had; }
      throw new Error("unexpected " + m);
    } },
    waitFor: (cb) => { waiting.push(cb); },
    find: () => (o.missing ? undefined : D),
    text: o.text === undefined ? (files["themes/active.json"] || null) : o.text,
    build: o.build || "357017", safeMode: () => !!o.safeMode, log,
    fetchText: async (u) => { if (!(u in web)) throw new Error(u + " answered with status 404"); return web[u]; },
  };
  const themes = createThemes(deps);
  themes.start();
  return { themes, files, log, D, config, waiting, load() { waiting.splice(0).forEach((cb) => cb(D)); }, again: (more = {}) => world({ ...o, files, config, discord: undefined, text: undefined, ...more }) };
}
const add = async (w, what = URL) => w.themes.add(await w.themes.check(what));

test("a theme from a link: looked at first, kept when added, on after the next start in the chat's colours and the app's", async () => {
  const w = world();
  const c = await w.themes.check(URL);
  assert.equal(c.name, "Harbor");
  assert.deepEqual([c.dark, c.light, c.by], [true, true, "Someone"]);
  assert.deepEqual([w.files, w.themes.list()], [{}, []], "looking keeps nothing");
  const key = await w.themes.add(c);
  assert.deepEqual(w.themes.list().map((t) => [t.name, t.source, t.on]), [["Harbor", URL, false]]);
  assert.equal(w.waiting.length, 0, "no theme on: Discord's colours aren't even waited for");

  await w.themes.use(key);
  assert.equal(w.themes.list()[0].on, true);
  assert.equal(w.themes.restartNeeded(), true);
  assert.equal(w.D.resolve("darker", "TEXT_DEFAULT"), discord().resolve("darker", "TEXT_DEFAULT"), "nothing half-changed in this run");
  const forLoader = JSON.parse(w.files["themes/native.json"]);
  assert.equal(forLoader.key, key);
  assert.equal(forLoader.raw.darker.neutral_86, "#10202a");
  assert.equal(forLoader.raw.light.neutral_2, "#e8f1f2");
  assert.match(forLoader.names.border_subtle_dark, /^#[0-9a-f]{8}$/);

  const next = w.again();
  assert.equal(next.waiting.length, 1);
  next.load();
  assert.equal(next.D.resolve("darker", "CHANNEL_BACKGROUND_DEFAULT"), "#10202a");
  assert.equal(next.D.resolve("dark", "TEXT_DEFAULT"), "#cfe4ee");
  assert.equal(next.D.resolve("midnight", "TEXT_DEFAULT"), "#cfe4ee");
  assert.equal(next.D.resolve("light", "TEXT_DEFAULT"), "#12303f");
  assert.match(next.D.resolve("darker", "BORDER_SUBTLE"), /^#[0-9a-f]{6}1f$/);
  assert.equal(next.D.RawColor.RED_400, "#ff6b6b", "the theme's raw colours, for what Discord reads directly");
  assert.equal(next.themes.restartNeeded(), false);
  assert.deepEqual(Object.keys(next.D.RawColor), Object.keys(discordRaw()), "its list of raw colours looks as before");
});

test("switching to another theme builds it from Discord's own colours, not from the theme that is on", async () => {
  const other = { ...HARBOR, name: "Moss", semanticColors: { BACKGROUND_PRIMARY: ["#1a2418"], TEXT_NORMAL: ["#dde8d8"] }, rawColors: {} };
  const web = { [URL]: JSON.stringify(HARBOR), "https://example.com/moss.json": JSON.stringify(other) };
  const fresh = world({ web });
  await fresh.themes.use(await add(fresh, "https://example.com/moss.json"));
  const w = world({ web });
  await w.themes.use(await add(w));
  const on = w.again();
  on.load();
  await on.themes.use(await add(on, "https://example.com/moss.json"));
  assert.equal(on.files["themes/active.json"], fresh.files["themes/active.json"]);
  assert.equal(on.files["themes/native.json"], fresh.files["themes/native.json"]);

  await on.themes.use("");
  assert.equal(on.themes.restartNeeded(), true);
  assert.deepEqual([on.files["themes/active.json"], on.files["themes/native.json"]], [undefined, undefined]);
  const off = on.again();
  assert.equal(off.waiting.length, 0);
  assert.equal(off.themes.restartNeeded(), false);
});

test("Nitro's gradient doesn't shine through a theme, and safe mode leaves Discord's colours alone", async () => {
  const w = world();
  await w.themes.use(await add(w));
  const D = discord();
  D.SemanticColor.CHANNEL_BACKGROUND_DEFAULT.gradient = { dark: { color: "BLACK_500", opacity: 0.7 } };
  const on = w.again({ discord: D });
  on.load();
  assert.equal("gradient" in D.SemanticColor.CHANNEL_BACKGROUND_DEFAULT, false);
  const safe = w.again({ safeMode: true });
  assert.equal(safe.waiting.length, 0);
  assert.equal(safe.themes.list()[0].on, true, "still chosen for later");
});

test("after a Discord update the theme goes on as it was built, and is built again for the next start", async () => {
  const w = world();
  const key = await add(w);
  await w.themes.use(key);
  const D = discord();
  D.SemanticColor.NEW_TEXT = { ...D.SemanticColor.TEXT_DEFAULT };
  delete D.SemanticColor.SPINE_DEFAULT;
  const next = w.again({ build: "358001", discord: D });
  next.load();
  assert.equal(next.D.resolve("darker", "TEXT_DEFAULT"), "#cfe4ee");
  assert.equal(next.D.resolve("darker", "NEW_TEXT"), discord().resolve("darker", "TEXT_DEFAULT"), "not known yet");
  await next.themes.afterStart();
  const saved = readSaved(next.files["themes/active.json"]);
  assert.equal(saved.build.includes("358001"), true);
  assert.equal(savedColor(saved, "NEW_TEXT", "darker"), "#cfe4ee");
  assert.equal(next.themes.restartNeeded(), false, "nothing to ask the user for");
  const files = { ...next.files };
  const same = next.again({ build: "358001" });
  same.load();
  await same.themes.afterStart();
  assert.deepEqual(same.files, files, "and not on every start");
});

test("what was lost or half-written is put right: a missing, broken or other theme's file never colours, and is made again", async () => {
  const w = world();
  const key = await add(w);
  await w.themes.use(key);
  for (const bad of [undefined, "{", "[]", JSON.stringify({ v: 1, key: "other-000000", build: "x", names: {}, raw: {} })]) {
    const files = { ...w.files };
    if (bad === undefined) delete files["themes/active.json"]; else files["themes/active.json"] = bad;
    const next = world({ files, config: w.config });
    next.load();
    assert.equal(next.D.resolve("darker", "TEXT_DEFAULT"), discord().resolve("darker", "TEXT_DEFAULT"));
    await next.themes.afterStart();
    assert.equal(readSaved(next.files["themes/active.json"]).key, key);
    assert.equal(next.themes.restartNeeded(), true);
  }
  // Its own file gone: said, not silently off.
  const files = { ...w.files };
  delete files["themes/active.json"];
  delete files["themes/" + key + ".json"];
  const lost = world({ files, config: w.config });
  await lost.themes.afterStart();
  assert.ok(lost.log.has(/Harbor.*(gone|can't be read)/i), lost.log.lines.join("\n"));
});

test("colours in a saved file are checked again: only #rrggbb and #rrggbbaa ever reach Discord", () => {
  const text = JSON.stringify({ v: 1, key: "a-000000", build: "b", colors: ["#111111", "red", "#12345678", 5, "url(x)"],
    names: { TEXT_DEFAULT: [0, 1, 2, 3], TEXT_MUTED: [4, 9, -1, "length"], TEXT_LINK: "0", TEXT_STRONG: null, NOT_DISCORDS: [0, 0, 0, 0] }, raw: { RED_400: "#ff0000", RED_430: "url(x)" } });
  const s = readSaved(text);
  assert.deepEqual(["dark", "darker", "midnight", "light"].map((b) => savedColor(s, "TEXT_DEFAULT", b)), ["#111111", undefined, "#12345678", undefined]);
  assert.deepEqual(s.raw, { RED_400: "#ff0000" });
  const w = world({ text, config: { data: { themes: { on: "a-000000", list: [{ key: "a-000000", name: "A", source: "" }] } }, saves: 0 } });
  w.load();
  const own = discord();
  assert.deepEqual(["dark", "darker", "midnight", "light"].map((b) => w.D.resolve(b, "TEXT_DEFAULT")), ["#111111", own.resolve("darker", "TEXT_DEFAULT"), "#12345678", own.resolve("light", "TEXT_DEFAULT")]);
  for (const n of ["TEXT_MUTED", "TEXT_LINK", "TEXT_STRONG"]) for (const b of ["dark", "light"]) assert.equal(w.D.resolve(b, n), own.resolve(b, n), n);
  for (const no of [null, "", "null", "{", JSON.stringify({ v: 2, key: "a-000000" }), JSON.stringify({ v: 1 })]) assert.equal(readSaved(no), null, String(no));
});

test("pasted themes, GitHub page links, and what isn't a theme", async () => {
  const w = world({ web: { "https://raw.githubusercontent.com/a/b/main/x.json": JSON.stringify(HARBOR), "https://example.com/page": "<!DOCTYPE html>", "https://example.com/p.json": '{"name":"Not a theme"}' } });
  assert.equal((await w.themes.check(JSON.stringify(HARBOR))).source, "");
  assert.equal((await w.themes.check("https://github.com/a/b/blob/main/x.json")).source, "https://raw.githubusercontent.com/a/b/main/x.json");
  await assert.rejects(w.themes.check("https://example.com/page"), /web page/);
  await assert.rejects(w.themes.check("https://example.com/p.json"), /isn't a theme/);
  await assert.rejects(w.themes.check("https://example.com/none.json"), /404/);
  await assert.rejects(w.themes.check("http://example.com/x.json"), /https/);
  await assert.rejects(w.themes.check("{ broken"), /can't be read/);
  await assert.rejects(w.themes.check("  "), /link/);
});

test("the same theme again replaces itself; removing the one that is on goes back to Discord's look", async () => {
  const web = { [URL]: JSON.stringify(HARBOR) };
  const w = world({ web });
  const key = await add(w);
  await w.themes.use(key);
  web[URL] = JSON.stringify({ ...HARBOR, name: "Harbor 2", semanticColors: { ...HARBOR.semanticColors, TEXT_NORMAL: ["#ffffff", "#000000"] } });
  assert.equal(await add(w), key);
  assert.deepEqual(w.themes.list().map((t) => t.name), ["Harbor 2"]);
  assert.equal(savedColor(readSaved(w.files["themes/active.json"]), "TEXT_DEFAULT", "darker"), "#ffffff", "the one that is on is built again");
  await w.themes.remove(key);
  assert.deepEqual([w.themes.list(), w.files], [[], {}]);
  assert.equal(w.config.data.themes.on, "");
});

test("a theme that can't be used is refused with the reason, and what was on stays on", async () => {
  const unreadable = { ...HARBOR, name: "Fog", semanticColors: { BACKGROUND_PRIMARY: ["#202020", "#202020"], TEXT_NORMAL: ["#222222", "#222222"] }, rawColors: {} };
  const web = { [URL]: JSON.stringify(HARBOR), "https://example.com/fog.json": JSON.stringify(unreadable) };
  const w = world({ web });
  const key = await add(w);
  await w.themes.use(key);
  const files = { ...w.files };
  const fog = await add(w, "https://example.com/fog.json");
  await assert.rejects(w.themes.use(fog), /can't be read/);
  assert.equal(w.themes.list().filter((t) => t.on)[0].key, key);
  assert.equal(w.files["themes/active.json"], files["themes/active.json"]);
  const full = world({ web, refuse: /native|active/ });
  const k = await add(full);
  await assert.rejects(full.themes.use(k), /disk full/);
  assert.equal(full.themes.list()[0].on, false);
  const none = world({ web, missing: true });
  await assert.rejects(none.themes.use(await add(none)), /Discord's colours/);
  const opts = { web };
  const unsaved = world(opts);
  const u = await add(unsaved);
  opts.flush = false;
  await assert.rejects(unsaved.themes.use(u), /saved/);
  assert.equal(unsaved.themes.list()[0].on, false);
  assert.deepEqual(Object.keys(unsaved.files), ["themes/" + u + ".json"], "no colours left for the next start");
});

test("a theme for dark looks only: the light look keeps every colour of Discord's, also those of raw colours the theme changes", async () => {
  const dark = { spec: 3, main: { type: "dark", semantic: { TEXT_DEFAULT: "#cfe4ee", CHANNEL_BACKGROUND_DEFAULT: "#10202a" }, raw: { RED_400: "#ff6b6b", RED_430: "#ff0000" } }, display: { name: "Dusk", authors: [{ name: "Ada" }, { name: "Bo" }] } };
  const web = { [URL]: JSON.stringify(dark) };
  const w = world({ web });
  const c = await w.themes.check(URL);
  assert.deepEqual([c.name, c.by, c.dark, c.light], ["Dusk", "Ada, Bo", true, false]);
  await w.themes.use(await w.themes.add(c));
  const next = w.again();
  next.load();
  const own = discord();
  for (const name of Object.keys(own.SemanticColor)) assert.equal(next.D.resolve("light", name), own.resolve("light", name), name);
  assert.equal(next.D.resolve("darker", "STATUS_DANGER"), "#ff6b6b");
  assert.deepEqual(JSON.parse(next.files["themes/native.json"]).raw.light, {});
});

test("a preview shows what the theme will look like, from Discord's own colours, whichever theme is on", async () => {
  const w = world();
  const c = await w.themes.check(URL);
  const p = w.themes.preview(c.theme, "darker");
  assert.deepEqual([p.background, p.text, p.muted], ["#10202a", "#cfe4ee", "#7fa0b0"]);
  await w.themes.use(await w.themes.add(c));
  const next = w.again();
  next.load();
  assert.deepEqual(next.themes.preview(c.theme, "darker"), p);
  assert.equal(world({ missing: true }).themes.preview(c.theme, "darker"), null);
});

test("two quick taps: the last one wins, and the files belong to it", async () => {
  const web = { [URL]: JSON.stringify(HARBOR), "https://example.com/moss.json": JSON.stringify({ ...HARBOR, name: "Moss" }) };
  const w = world({ web });
  const [a, b] = [await add(w), await add(w, "https://example.com/moss.json")];
  await Promise.all([w.themes.use(a), w.themes.use(b), w.themes.use(a), w.themes.use(b)]);
  assert.equal(w.themes.list().filter((t) => t.on)[0].key, b);
  assert.deepEqual(["active", "native"].map((f) => JSON.parse(w.files["themes/" + f + ".json"]).key), [b, b]);
});

test("a table that can't be written is left as it is, with a line in the log", async () => {
  const w = world();
  await w.themes.use(await add(w));
  const D = discord();
  Object.values(D.SemanticColor).forEach((d) => Object.freeze(d));
  const next = w.again({ discord: D });
  next.load();
  assert.ok(next.log.has(/warn.*theme/i), next.log.lines.join("\n"));
  assert.equal(next.D.resolve("darker", "TEXT_DEFAULT"), discord().resolve("darker", "TEXT_DEFAULT"));
});

test("a config from elsewhere can't break the list", () => {
  for (const themes of [null, 5, [], { on: 3, list: "x" }, { on: "gone-000000", list: [null, { key: "../x", name: "a" }, { key: "ok-00aa11", name: 5 }, { key: "ok-00aa22", name: "Fine", source: 9 }] }]) {
    const w = world({ config: { data: { themes }, saves: 0 } });
    assert.ok(w.themes.list().length <= 1);
    if (w.themes.list().length) assert.deepEqual(w.themes.list()[0], { key: "ok-00aa22", name: "Fine", source: "", on: false });
  }
});
