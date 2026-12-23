// The Vendetta-format plugin API surface (src/compat/): the members real
// plugins read, with the shapes they expect, and Fushicho's fallbacks when
// this Discord lacks a module. Every plugin and Discord module here is our own
// fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { collectElements, DEFAULT_NATIVE, labelsOf, mount, render, textsOf } from "./helpers/harness.mjs";
import { plain, PROBE, pump, sha, vdWorld } from "./helpers/vendetta.mjs";

const SYS = (() => {
  const row = (seed) => Array.from({ length: 13 }, (_, i) => "#" + ((seed * 7 + i * 17) % 256).toString(16).padStart(2, "0") + "4080");
  return { neutral1: row(1), neutral2: row(2), accent1: row(3), accent2: row(4), accent3: row(5) };
})();

// ---------------------------------------------------------------- constants, settings, loader

test("constants: links, mirror prefixes and regexes plugins read", async () => {
  const { vd } = await vdWorld();
  const c = vd.constants;
  assert.equal(c.PROXY_PREFIX, "https://vd-plugins.github.io/proxy");
  assert.equal(c.BUNNY_PROXY_PREFIX, "https://bn-plugins.github.io/vd-proxy");
  assert.match(c.GITHUB, /^https:\/\//);
  assert.match(c.DISCORD_SERVER, /^https:\/\//);
  assert.equal("a.b*c(d)".replace(c.ESCAPE_REGEX, "\\$&"), "a\\.b\\*c\\(d\\)");
  assert.ok(new RegExp("^" + "x+y".replace(c.ESCAPE_REGEX, "\\$&") + "$").test("x+y"));
  assert.ok(c.HTTP_REGEX.test("https://example.org/a?b=1"));
  // a plugin comparing its source against the mirrors
  assert.equal([c.PROXY_PREFIX, c.BUNNY_PROXY_PREFIX].some((p) => "https://vd-plugins.github.io/proxy/x.github.io/p/".startsWith(p)), true);
});

test("HTTP_REGEX_MULTI: path characters only, so spoilers, quotes, brackets and <no embed> stay out of the URL", async () => {
  const { vd } = await vdWorld();
  const all = (text) => plain(text.match(vd.constants.HTTP_REGEX_MULTI) || []);
  // how real plugins use it: find links in a message, a pasted link, a theme link in text
  assert.deepEqual(all("look ||https://x.org/a?utm_source=1&b=2|| ok"), ["https://x.org/a?utm_source=1&b=2"]);
  assert.deepEqual(all("<https://x.org/p> and \"https://y.org/q\" and 'https://z.org/r'"), ["https://x.org/p", "https://y.org/q", "https://z.org/r"]);
  assert.deepEqual(all("[https://x.org/a],{https://y.org/b}"), ["https://x.org/a", "https://y.org/b"]);
  assert.deepEqual(all("**https://x.org/bold** `https://x.org/code`"), ["https://x.org/bold", "https://x.org/code"]);
  assert.deepEqual(all("https://open.spotify.com/track/ABC?si=x-y_z https://spotify.link/ABC"), ["https://open.spotify.com/track/ABC?si=x-y_z", "https://spotify.link/ABC"]);
  assert.deepEqual(all("theme: https://repainter.app/themes/abc123, enjoy"), ["https://repainter.app/themes/abc123"]);
  // what Vendetta's pattern allows stays in: parentheses, @ : % + ~ # = and a port
  assert.deepEqual(all("https://en.wikipedia.org/wiki/Foo_(bar) https://h.org:8080/~u/a@b:c%20+d#top=1"), ["https://en.wikipedia.org/wiki/Foo_(bar)", "https://h.org:8080/~u/a@b:c%20+d#top=1"]);
  assert.deepEqual(all("see https://x.org."), ["https://x.org"]);
  // clean-urls style: replace every link in a message, the text around it untouched
  const cleaned = "a ||https://x.org/p?utm_source=s&k=1|| b".replace(vd.constants.HTTP_REGEX_MULTI, (u) => { const x = new URL(u); x.searchParams.delete("utm_source"); return x.toString(); });
  assert.equal(cleaned, "a ||https://x.org/p?k=1|| b");
  // the anchored pattern uses the same characters
  assert.ok(vd.constants.HTTP_REGEX.test("https://x.org/a?b=1"));
  assert.equal(vd.constants.HTTP_REGEX.test("https://x.org/a\"b"), false);
  // a long run of characters that end a URL is quick (no backtracking blow-up)
  const t0 = Date.now();
  all("https://x.org/" + "a".repeat(5000) + "\"".repeat(5000));
  assert.ok(Date.now() - t0 < 200);
});

test("plugin.manifest.hash is the manifest's, or the installed code's SHA-256 when the manifest has none", async () => {
  const withHash = await vdWorld();
  assert.equal(withHash.vd.plugin.manifest.hash, sha(PROBE));
  assert.equal(withHash.vd.plugins.plugins[withHash.plugin.source].manifest.hash, sha(PROBE));
  const { vd, plugin } = await vdWorld({ noHash: true });
  assert.equal(vd.plugin.manifest.hash, sha(PROBE), "filled in from the code");
  assert.equal(vd.plugin.manifest.hash.substring(0, 8).length, 8, "a Build: line a plugin draws from it works");
  assert.equal(vd.plugin.manifest.name, "ApiProbe", "the rest of the manifest as it was");
  assert.equal(vd.plugins.plugins[plugin.source].manifest.hash, sha(PROBE));
  assert.equal(vd.plugins.plugins[plugin.source].manifest, vd.plugin.manifest, "one object for both");
});

test("settings and loader.config have the family's defaults; writes stay in memory and change nothing", async () => {
  const { w, vd } = await vdWorld();
  assert.equal(vd.settings.debuggerUrl, "");
  assert.deepEqual(vd.settings.debuggerUrl.split(":"), [""]);
  assert.equal(vd.settings.developerSettings, false);
  assert.equal(vd.settings.safeMode.enabled, false);
  assert.equal(vd.loader.config.customLoadUrl.enabled, false);
  assert.equal(typeof vd.loader.config.customLoadUrl.url, "string");
  // what an installer plugin does to switch mods: accepted, but nothing is saved and Fushicho logs it
  const before = JSON.stringify(w.T.fs);
  vd.loader.config.customLoadUrl.enabled = true;
  vd.loader.config.customLoadUrl.url = "https://example.org/other-mod.js";
  vd.settings.developerSettings = true;
  await pump(w, 2);
  assert.equal(vd.loader.config.customLoadUrl.enabled, true, "plugins see their own write");
  assert.equal(JSON.stringify(w.T.fs), before, "no file written");
  assert.ok(w.hasLog(/loader\.config\.customLoadUrl.*ignores/));
  assert.equal(vd.loader.identity.name, "Fushicho");
  assert.equal(vd.loader.identity.type, "fushicho");
});

// ---------------------------------------------------------------- plugins / themes maps

test("plugins.plugins is a read-only storage map with the storage emitter; themes.themes is an empty one", async () => {
  const { w, vd, plugin } = await vdWorld();
  const EM = w.run(`Symbol.for("vendetta.storage.emitter")`);
  const map = vd.plugins.plugins;
  assert.deepEqual(Object.keys(map), [plugin.source]);
  assert.ok(plugin.source in map);
  const entry = map[plugin.source];
  assert.equal(entry.id, plugin.source);
  assert.equal(entry.manifest.name, "ApiProbe");
  assert.equal(entry.enabled, true);
  assert.equal(Object.values(map).length, 1);
  // writes are ignored without throwing (plugins run in strict mode)
  w.run(`"use strict"; __vd.plugins.plugins["https://evil.example/"] = { id: "x" }; delete __vd.plugins.plugins[${JSON.stringify(plugin.source)}];`);
  assert.deepEqual(Object.keys(map), [plugin.source]);
  assert.ok(w.hasLog(/read-only in Fushicho/));
  // the emitter plugins subscribe to
  const events = [];
  const em = map[EM];
  assert.equal(typeof em.on, "function");
  const fn = (ev, d) => events.push([ev, d.path[0], d.value && d.value.enabled]);
  em.on("SET", fn);
  vd.plugins.stopPlugin(plugin.source);
  await pump(w, 2);
  assert.deepEqual(events, [["SET", plugin.source, false]]);
  // also when the plugin is switched in Fushicho's own settings
  w.fushicho.plugins.setEnabled(w.fushicho.plugins.list().find((p) => p.kind === "vendetta").id, true);
  await pump(w, 2);
  assert.deepEqual(events, [["SET", plugin.source, false], ["SET", plugin.source, true]]);
  em.off("SET", fn);
  vd.plugins.stopPlugin(plugin.source);
  await pump(w, 2);
  assert.equal(events.length, 2, "off() stops the calls");
  // uninstalling a running plugin sends one DEL
  vd.plugins.startPlugin(plugin.source);
  await pump(w, 2);
  const dels = [];
  em.on("DEL", (ev, d) => dels.push(d.path[0]));
  await w.fushicho.plugins.uninstallVendetta(w.fushicho.plugins.list().find((p) => p.kind === "vendetta").id);
  await pump(w, 2);
  assert.deepEqual(dels, [plugin.source]);
  assert.deepEqual(Object.keys(map), []);
  // themes
  const t = vd.themes.themes;
  assert.deepEqual(Object.keys(t), []);
  assert.equal(typeof t[EM].on, "function");
  assert.equal(vd.themes.getCurrentTheme(), null);
});

// ---------------------------------------------------------------- loader globals

test("loader globals: __vendetta_loader, Material You colours (only when the loader sent them), __vendetta_theme", async () => {
  {
    const { w, vd } = await vdWorld({ native: { ...DEFAULT_NATIVE, syscolors: SYS } });
    const L = w.context.__vendetta_loader;
    assert.equal(L, vd.loader.identity);
    assert.equal(L.name, "Fushicho");
    const prop = L.features.syscolors.prop;
    const colors = w.context[prop];
    assert.deepEqual(plain(colors), SYS);
    assert.equal(colors.accent1.length, 13);
    assert.equal(w.context.__vendetta_theme, null);
  }
  {
    const { w } = await vdWorld();
    assert.equal(w.context.__vendetta_loader.features.syscolors, undefined, "no colours, no feature");
    assert.equal(w.context.__vendetta_syscolors, undefined);
  }
  {
    // malformed colours are ignored
    const bad = { ...SYS, accent2: SYS.accent2.slice(0, 5) };
    const { w } = await vdWorld({ native: { ...DEFAULT_NATIVE, syscolors: bad } });
    assert.equal(w.context.__vendetta_loader.features.syscolors, undefined);
  }
  {
    // an existing global is never replaced
    const { w } = await vdWorld({ before: `globalThis.__vendetta_loader = { name: "Other" };` });
    assert.equal(w.context.__vendetta_loader.name, "Other");
  }
});

test("the loader globals are only set once a Vendetta plugin runs", async () => {
  const { createWorld } = await import("./helpers/harness.mjs");
  const w = createWorld({ native: { ...DEFAULT_NATIVE, syscolors: SYS } }).loadCore();
  w.boot({});
  await pump(w);
  assert.equal(w.context.__vendetta_loader, undefined);
  assert.equal(w.context.__vendetta_syscolors, undefined);
  assert.equal("__vendetta_theme" in w.context, false);
  assert.equal(w.T.appStateHandlers, undefined, "no app state listener without a Vendetta plugin");
});

// ---------------------------------------------------------------- debug

test("debug.getDebugInfo has the fields plugins read, without throwing when React Native hides them", async () => {
  const { w, vd } = await vdWorld({
    before: `globalThis.HermesInternal = { getRuntimeProperties: function () { return { "OSS Release Version": "for RN 0.79.2", "Build": "Release", "Bytecode Version": 96 }; } };`,
  });
  const info = vd.debug.getDebugInfo();
  assert.equal(info.discord.version, "300.0");
  assert.equal(info.discord.build, 300000);
  assert.equal(info.os.name, "Android");
  assert.equal(info.hermes.version, "for RN 0.79.2");
  assert.equal(info.hermes.bytecodeVersion, 96);
  assert.equal(info.react.nativeVersion, "0.79.2");
  assert.equal(info.vendetta.loader, "Fushicho");
  assert.equal(info.bunny.loader.name, "Fushicho");
  for (const k of ["manufacturer", "brand", "model", "codename"]) assert.ok(k in info.device, k);
  assert.match(info.vendetta.version, /^fushicho-/);
  void w;
});

// ---------------------------------------------------------------- findByProps fallbacks

test("findByProps: old action sheet names resolve to Discord's renamed module; a Discord that has them wins", async () => {
  const renamed = { id: 400, code: `module.exports = { ActionSheetRow: function Row() {}, BottomSheetTitleHeader: function Header() {}, openLazy: function () {} };` };
  const { w, vd } = await vdWorld({ extraModules: [renamed] });
  const m = vd.metro.findByProps("ActionSheetTitleHeader", "ActionSheetCloseButton", "ActionSheetContentContainer");
  assert.ok(m, "the stand-in");
  assert.equal(m.ActionSheetTitleHeader.name, "Header");
  assert.equal(typeof m.ActionSheetCloseButton, "function");
  assert.equal(typeof m.ActionSheetContentContainer, "function");
  assert.equal(m.ActionSheetRow.name, "Row", "the module's own members are there too");
  assert.equal(vd.metro.findByProps("ActionSheetTitleHeader", "ActionSheetCloseButton", "ActionSheetContentContainer"), m, "same object each time");
  const el = m.ActionSheetContentContainer({ children: "x" });
  assert.equal(el.type, "View");
  assert.ok(w.hasLog(/action sheet module with the old names/));
  // an unrelated missing module stays missing
  assert.equal(vd.metro.findByProps("ActionSheetTitleHeader", "vdNoSuchThing"), undefined);

  const real = { id: 401, code: `module.exports = { ActionSheetTitleHeader: function Old() {}, ActionSheetCloseButton: function () {}, ActionSheetContentContainer: function () {} };` };
  const { vd: vd2 } = await vdWorld({ extraModules: [renamed, real] });
  assert.equal(vd2.metro.findByProps("ActionSheetTitleHeader", "ActionSheetCloseButton", "ActionSheetContentContainer").ActionSheetTitleHeader.name, "Old");
});

test("findByProps(\"KeyboardAwareScrollView\") prefers the module that also has listenToKeyboardEvents", async () => {
  const a = { id: 402, code: `module.exports = { KeyboardAwareScrollView: "wrong" };` };
  const b = { id: 403, code: `module.exports = { KeyboardAwareScrollView: "right", listenToKeyboardEvents: function () {} };` };
  const { vd } = await vdWorld({ extraModules: [a, b] });
  assert.equal(vd.metro.findByProps("KeyboardAwareScrollView").KeyboardAwareScrollView, "right");
  assert.equal(vd.metro.findByPropsAll("KeyboardAwareScrollView").length, 2);
});

// ---------------------------------------------------------------- metro.common

const INTL = [
  { id: 410, code: `module.exports = { intl: { currentLocale: "fr", string: function (m) { if (m.bad) throw new Error("bad"); return "STR:" + m.id; } }, t: { h_DELETE_MESSAGE: { id: "del" }, h_BROKEN: { bad: true } } };` },
  { id: 411, code: `module.exports = { runtimeHashMessageKey: function (k) { return "h_" + k; } };` },
];

test("common.i18n: Messages.KEY comes from Discord's intl messages; unknown keys read as the key; never throws", async () => {
  const { w, vd } = await vdWorld({ extraModules: INTL });
  const i18n = vd.metro.common.i18n;
  assert.equal(i18n.Messages.DELETE_MESSAGE, "STR:del");
  assert.equal(i18n.Messages.DELETE_MESSAGE, "STR:del", "cached");
  assert.equal(i18n.Messages.NO_SUCH_KEY, "NO_SUCH_KEY");
  assert.equal(i18n.Messages.BROKEN, "BROKEN", "a message that fails to format reads as its key");
  assert.equal(i18n.getLocale(), "fr");
  assert.ok(w.hasLog(/common\.i18n reads Discord's intl messages/));
  // without the intl modules: the keys themselves
  const { w: w2, vd: vd2 } = await vdWorld();
  assert.equal(vd2.metro.common.i18n.Messages.DELETE_MESSAGE, "DELETE_MESSAGE");
  assert.equal(vd2.metro.common.i18n.getLocale(), "en-US");
  assert.ok(w2.hasLog(/neither Discord's old i18n nor its intl messages/));
});

test("common.i18n: a module with Messages but no getLocale isn't taken for Discord's i18n; the real one is", async () => {
  const decoy = { id: 405, code: `module.exports = { Messages: { HELLO: "from a library" } };` };
  const { vd } = await vdWorld({ extraModules: [decoy].concat(INTL) });
  assert.equal(vd.metro.common.i18n.Messages.DELETE_MESSAGE, "STR:del", "the intl stand-in, not the decoy");
  assert.equal(vd.metro.common.i18n.Messages.HELLO, "HELLO");
  const old = { id: 406, code: `module.exports = { Messages: { HELLO: "Hello" }, getLocale: function () { return "de"; } };` };
  const { vd: vd2 } = await vdWorld({ extraModules: [decoy, old] });
  assert.equal(vd2.metro.common.i18n.Messages.HELLO, "Hello", "Discord's old i18n module");
  assert.equal(vd2.metro.common.i18n.getLocale(), "de");
});

test("findByStoreName wants a Flux store (_dispatchToken), not any module with getName(); falls back with a log line", async () => {
  const mods = [
    { id: 440, code: `module.exports = { getName: function () { return "VdThingStore"; }, notAStore: true };` },
    { id: 441, code: `function S() { this._dispatchToken = "ID_9"; } S.prototype.getName = function () { return "VdThingStore"; }; S.prototype.real = true; module.exports = new S();` },
    { id: 442, code: `module.exports = { getName: function () { return "OnlyNamedStore"; }, onlyName: true };` },
  ];
  const { w, vd } = await vdWorld({ extraModules: mods });
  assert.equal(vd.metro.findByStoreName("VdThingStore").real, true);
  assert.equal(vd.metro.findByStoreNameLazy("VdThingStore").real, true);
  assert.equal(vd.metro.find(vd.metro.filters.byStoreName("VdThingStore")).real, true);
  assert.equal(vd.metro.findByStoreName("UserStore").getCurrentUser().id, "1");
  assert.equal(w.hasLog(/no Flux store/), false);
  // no module with the store shape: the getName() one, said once
  assert.equal(vd.metro.findByStoreName("OnlyNamedStore").onlyName, true);
  assert.equal(vd.metro.findByStoreName("OnlyNamedStore").onlyName, true);
  assert.equal(w.logs().filter((t) => /no Flux store \(with _dispatchToken\) is named "OnlyNamedStore"/.test(t)).length, 1);
  assert.equal(vd.metro.findByStoreName("NoSuchStore"), undefined);
});

const NEW_TOASTS = { id: 412, code: `module.exports = { open: function (key, options) { (__test.dtoasts = __test.dtoasts || []).push([key, options]); }, close: function () {} };` };
const OLD_TOASTS = { id: 412, code: `module.exports = { open: function (options) { (__test.dtoasts = __test.dtoasts || []).push([options]); }, close: function () {} };` };

test("toasts: both open() forms work on a Discord whose open takes (key, options)", async () => {
  const { w, vd } = await vdWorld({ extraModules: [NEW_TOASTS] });
  const icon = vd.ui.assets.getAssetIDByName("WrenchIcon");
  vd.ui.toasts.showToast("Saved", icon);
  vd.metro.common.toasts.open({ key: "mine", content: "Old style", source: icon });
  vd.metro.common.toasts.open("k2", { text: "New style" });
  const got = w.T.dtoasts;
  assert.equal(got.length, 3);
  assert.match(got[0][0], /^fushicho-vd-toast-/);
  assert.equal(got[0][1].text, "Saved");
  assert.equal(typeof got[0][1].icon, "function", "an asset id becomes an icon component");
  assert.equal(got[0][1].icon({ color: "red" }).props.source, icon);
  assert.deepEqual([got[1][0], got[1][1].text, typeof got[1][1].icon], ["mine", "Old style", "function"]);
  assert.deepEqual([got[2][0], got[2][1].text], ["k2", "New style"]);
  assert.equal(typeof vd.metro.common.toasts.close, "function", "the rest of Discord's module is there");
  assert.equal(w.T.toasts.length, 0, "no Android toast");
  vd.ui.toasts.showToast.showCopyToClipboard();
  assert.equal(w.T.dtoasts[3][1].text, "Copied to clipboard");
});

test("toasts: a patch on common.toasts.open reaches Discord's own calls, stacks, and unpatches cleanly", async () => {
  const { w, vd } = await vdWorld({ extraModules: [NEW_TOASTS] });
  const t = vd.metro.common.toasts;
  const discord = w.run(`__r(412)`);
  const realOpen = discord.open;
  const seen = [];
  const u1 = vd.patcher.before("open", t, (args) => { seen.push("one"); });
  const u2 = vd.patcher.after("open", t, () => { seen.push("two"); });
  discord.open("k", { text: "Discord's own" });
  t.open({ key: "p", content: "Plugin's" });
  assert.deepEqual(seen, ["one", "two", "one", "two"]);
  assert.deepEqual(plain(w.T.dtoasts.map((x) => [x[0], x[1].text])), [["k", "Discord's own"], ["p", "Plugin's"]]);
  u1();
  u2();
  assert.equal(discord.open, realOpen, "Discord's function is back");
  t.open({ key: "q", content: "after" });
  assert.equal(w.T.dtoasts[2][1].text, "after");
  assert.equal(seen.length, 4);
});

test("toasts: a frozen toast module still gets the plugin view (no Proxy invariant error)", async () => {
  const frozen = { id: 412, code: `module.exports = Object.freeze({ open: function (key, options) { (__test.dtoasts = __test.dtoasts || []).push([key, options]); }, close: function () {} });` };
  const { w, vd } = await vdWorld({ extraModules: [frozen] });
  const t = vd.metro.common.toasts;
  t.open({ key: "mine", content: "Old style" });
  assert.deepEqual([w.T.dtoasts[0][0], w.T.dtoasts[0][1].text], ["mine", "Old style"]);
  assert.equal(typeof t.close, "function");
  assert.equal(vd.metro.common.toasts, t, "the same view each time");
});

test("toasts: on a Discord whose open takes one options object, both forms work too", async () => {
  const { w, vd } = await vdWorld({ extraModules: [OLD_TOASTS] });
  vd.ui.toasts.showToast("Saved", 7);
  vd.metro.common.toasts.open("k", { text: "New style", icon: 3 });
  const got = w.T.dtoasts;
  assert.equal(got[0][0].content, "Saved");
  assert.equal(got[0][0].source, 7);
  assert.deepEqual(plain(got[1][0]), { key: "k", content: "New style", source: 3, icon: 3 });
});

test("stylesheet: semantic colour tokens resolve for the theme, also inside a list of styles", async () => {
  const { w, vd } = await vdWorld();
  const tok = vd.ui.semanticColors.TEXT_DEFAULT;
  const sheet = vd.metro.common.stylesheet.createThemedStyleSheet({ a: { color: tok, margin: 4 }, b: [{ color: tok }, { padding: 2 }], c: { color: "#fff" } });
  assert.deepEqual(plain(sheet.a), { color: "dark:TEXT_DEFAULT", margin: 4 });
  assert.deepEqual(plain(sheet.b), { color: "dark:TEXT_DEFAULT", padding: 2 });
  assert.equal(sheet.c.color, "#fff");
  void w;
});

test("semanticColors: old token names read as the closest token this Discord has; Discord's own names win", async () => {
  const { w, vd } = await vdWorld();
  const c = vd.ui.semanticColors;
  assert.equal(c.TEXT_NORMAL.token, "TEXT_DEFAULT");
  assert.equal(c.HEADER_SECONDARY.token, "TEXT_MUTED");
  assert.equal(c.INTERACTIVE_NORMAL.token, "INTERACTIVE_ICON_DEFAULT");
  assert.equal(c.TEXT_DANGER.token, "TEXT_FEEDBACK_CRITICAL");
  assert.equal(c.BACKGROUND_PRIMARY.token, "BACKGROUND_BASE_LOWER");
  assert.equal(c.CARD_PRIMARY_BG.token, "CARD_BACKGROUND_DEFAULT");
  assert.equal(c.TEXT_MUTED.token, "TEXT_MUTED", "a name Discord has is Discord's");
  assert.equal(c.NOT_A_COLOR, undefined);
  assert.ok("TEXT_NORMAL" in c);
  assert.ok(Object.keys(c).includes("TEXT_DEFAULT"));
  assert.ok(w.hasLog(/semanticColors\.TEXT_NORMAL isn't in this Discord; using TEXT_DEFAULT/));
});

test("rawColors and semanticColors fall back to Discord's constants on a build without the tokens module", async () => {
  const constants = { id: 413, code: `module.exports = { Fonts: { PRIMARY_BOLD: "x" }, Permissions: { VIEW_CHANNEL: 1 }, Colors: { BRAND_500: "#5865f2" }, ThemeColorMap: { TEXT_NORMAL: "tn" } };` };
  const { vd } = await vdWorld({ extraModules: [constants], options: { noTokens: true } });
  assert.equal(vd.ui.rawColors.BRAND_500, "#5865f2");
  assert.equal(vd.ui.semanticColors.TEXT_NORMAL, "tn");
  assert.equal(vd.metro.common.constants.Fonts.PRIMARY_BOLD, "x");
});

// ---------------------------------------------------------------- ui.components

const FORM_NAMES = ["Form", "FormRow", "FormIcon", "FormArrow", "FormSwitchRow", "FormSwitch", "FormSection", "FormCardSection", "FormInput",
  "FormDivider", "FormText", "FormLabel", "FormSubLabel", "FormHint", "FormTitle", "FormCheckboxRow", "FormCheckbox", "FormCheckmark",
  "FormRadioRow", "FormRadio", "FormRadioGroup", "FormSelect", "FormSliderRow", "FormCTA", "FormCTAButton", "FormTernaryCheckBox"];

function pressables(tree) {
  return collectElements(tree).filter((e) => typeof e.props.onPress === "function");
}

test("Forms stand-ins: every legacy Forms member, FormRow statics, and working selects, sliders and buttons", async () => {
  const { w, vd } = await vdWorld();
  const F = vd.ui.components.Forms;
  assert.equal(F.fushichoPolyfill, true);
  for (const n of FORM_NAMES) assert.equal(typeof F[n], "function", n);
  for (const n of ["Icon", "Arrow", "Radio", "Checkbox"]) assert.equal(typeof F.FormRow[n], "function", "FormRow." + n);
  // each renders without throwing
  for (const n of FORM_NAMES) render(w.T.React.createElement(F[n], { label: "L", title: "T", value: n === "FormSliderRow" ? 0.5 : undefined, items: [] }, "child"), w.T);

  const picked = [];
  const select = render(w.T.React.createElement(F.FormSelect, { title: "Mode", value: "a", items: [{ label: "A", value: "a" }, { label: "B", value: "b" }], onChange: (v) => picked.push(v) }), w.T);
  assert.ok(labelsOf(select).includes("A"), labelsOf(select).join("|"));
  pressables(select)[0].props.onPress();
  assert.deepEqual(picked, ["b"]);

  const slid = [];
  const slider = render(w.T.React.createElement(F.FormSliderRow, { label: "Size", value: 5, minimumValue: 0, maximumValue: 10, step: 1, onValueChange: (v) => slid.push(v) }), w.T);
  pressables(slider).forEach((p) => p.props.onPress());
  assert.deepEqual(slid, [4, 6]);

  let cta = 0;
  const button = render(w.T.React.createElement(F.FormCTAButton, { label: "Go", onPress: () => cta++ }), w.T);
  pressables(button)[0].props.onPress();
  assert.equal(cta, 1);
});

test("Forms: Discord's module is used when found, with stand-ins only for the members it lacks", async () => {
  const forms = { id: 420, code: `function FormRow() { return null; } module.exports = { Form: function Form() {}, FormSection: function DiscordSection() {}, FormRow: FormRow };` };
  const { w, vd } = await vdWorld({ extraModules: [forms] });
  const F = vd.ui.components.Forms;
  assert.equal(F.FormSection.name, "DiscordSection");
  assert.equal(typeof F.FormCardSection, "function");
  assert.notEqual(F.FormCardSection.name, "DiscordSection");
  assert.ok("FormSliderRow" in F);
  assert.ok(w.hasLog(/Forms are Discord's \(Fushicho's stand-ins for .*FormCardSection/));
});

test("Button: Fushicho's has the legacy Sizes, Colors and Looks; Discord's legacy Button wins when found", async () => {
  const { w, vd } = await vdWorld();
  const B = vd.ui.components.Button;
  for (const k of ["SMALL", "MEDIUM", "LARGE"]) assert.ok(B.Sizes[k] !== undefined, k);
  for (const k of ["BRAND", "RED", "GREEN", "TRANSPARENT", "PRIMARY"]) assert.ok(B.Colors[k] !== undefined, k);
  for (const k of ["FILLED", "OUTLINED", "LINK"]) assert.ok(B.Looks[k] !== undefined, k);
  let pressed = 0;
  const tree = render(w.T.React.createElement(B, { text: "Do", color: B.Colors.RED, size: B.Sizes.SMALL, look: B.Looks.OUTLINED, onPress: () => pressed++ }), w.T);
  assert.ok(labelsOf(tree).includes("Do"));
  pressables(tree)[0].props.onPress();
  assert.equal(pressed, 1);
  const real = { id: 421, code: `function LegacyButton() { return null; } LegacyButton.Looks = {}; LegacyButton.Colors = {}; LegacyButton.Sizes = {}; module.exports = LegacyButton;` };
  const { vd: vd2 } = await vdWorld({ extraModules: [real] });
  assert.equal(vd2.ui.components.Button.name, "LegacyButton");
});

test("components: General is React Native, Discord's design components are offered by name, the Vendetta ones render", async () => {
  const { w, vd } = await vdWorld();
  const c = vd.ui.components;
  assert.equal(c.General.View, "View");
  assert.equal(c.TableRow.displayName, "TableRow", "Discord's design barrel");
  assert.equal(c.Stack.displayName, "Stack");
  assert.equal(c.ActionSheet, undefined, "not in this fake Discord");
  assert.deepEqual(Object.keys(c).sort(), ["Alert", "Button", "Codeblock", "ErrorBoundary", "Forms", "General", "HelpMessage", "SafeAreaView", "Search", "Summary"]);
  const h = w.T.React.createElement;
  assert.ok(textsOf(render(h(c.Codeblock, null, "x = 1"), w.T)).includes("x = 1"));
  const summary = mount(h(c.Summary, { label: "More" }, h("Inner", null)), w.T);
  assert.equal(collectElements(summary.tree).some((e) => e.type === "Inner"), false);
  pressables(summary.tree)[0].props.onPress();
  summary.rerender();
  assert.equal(collectElements(summary.tree).some((e) => e.type === "Inner"), true);
  assert.equal(render(h(c.Search, { placeholder: "Find" }), w.T).type, "TextInput");
});

// ---------------------------------------------------------------- alerts

const MODERN_ALERTS = [
  { id: 430, code: `module.exports = { openAlert: function (key, el) { (__test.opened_alerts = __test.opened_alerts || []).push([key, el]); }, dismissAlert: function (key) { (__test.dismissed = __test.dismissed || []).push(key); } };` },
  { id: 431, code: `var React = require(6);
    function AlertModal(p) { return React.createElement("AlertModal", p, p.extraContent, p.actions); }
    function AlertActionButton(p) { return React.createElement("AlertActionButton", p); }
    module.exports = { AlertModal: AlertModal, AlertActionButton: AlertActionButton, AlertActions: function () {} };` },
];

test("alerts on Discord's current system: confirmation as an AlertModal with action buttons; custom alerts open by key", async () => {
  const { w, vd } = await vdWorld({ extraModules: MODERN_ALERTS });
  let confirmed = 0;
  let cancelled = 0;
  vd.ui.alerts.showConfirmationAlert({ title: "Delete?", content: "Really", confirmText: "Delete", confirmColor: "red", onConfirm: () => confirmed++, onCancel: () => cancelled++ });
  const [key, el] = w.T.opened_alerts[0];
  assert.match(key, /^fushicho-vd-alert-/);
  assert.equal(el.props.title, "Delete?");
  assert.equal(el.props.content, "Really");
  const tree = render(el, w.T);
  const buttons = collectElements(tree).filter((e) => e.type === "AlertActionButton");
  assert.deepEqual(buttons.map((b) => [b.props.text, b.props.variant]), [["Delete", "destructive"], ["Cancel", "secondary"]]);
  buttons[0].props.onPress();
  buttons[1].props.onPress();
  assert.deepEqual([confirmed, cancelled], [1, 1]);
  // non-text content goes to extraContent
  vd.ui.alerts.showConfirmationAlert({ title: "X", content: w.T.React.createElement("Custom", null), onConfirm() {} });
  assert.equal(w.T.opened_alerts[1][1].props.extraContent.type, "Custom");
  // a custom alert
  vd.ui.alerts.showCustomAlert(function Mine(p) { return w.T.React.createElement("Mine", p); }, { a: 1 });
  assert.equal(w.T.opened_alerts[2][1].props.a, 1);
});

test("showConfirmationAlert passes a plugin's children on: AlertModal extraContent, the legacy module as is, one log line on React Native's Alert", async () => {
  const { w, vd } = await vdWorld({ extraModules: MODERN_ALERTS });
  const h = w.T.React.createElement;
  // text content with children: content stays text, children become extraContent
  vd.ui.alerts.showConfirmationAlert({ title: "Preview", content: "Below", children: h("Preview", null), onConfirm() {} });
  let props = w.T.opened_alerts[0][1].props;
  assert.equal(props.content, "Below");
  assert.equal(props.extraContent.type, "Preview");
  // only children, as a real message-preview plugin passes it
  vd.ui.alerts.showConfirmationAlert({ title: "Preview", children: h("Preview", null), onConfirm() {} });
  props = w.T.opened_alerts[1][1].props;
  assert.equal(props.content, undefined);
  assert.equal(props.extraContent.type, "Preview");
  // element content and children: both, in order
  vd.ui.alerts.showConfirmationAlert({ title: "Both", content: h("Body", null), children: h("Extra", null), onConfirm() {} });
  const both = collectElements(render(w.T.opened_alerts[2][1].props.extraContent, w.T)).map((e) => e.type);
  assert.ok(both.indexOf("Body") >= 0 && both.indexOf("Body") < both.indexOf("Extra"), both.join(","));
  // no children: unchanged
  vd.ui.alerts.showConfirmationAlert({ title: "Plain", content: "Text", onConfirm() {} });
  assert.equal(w.T.opened_alerts[3][1].props.extraContent, undefined);

  const legacy = { id: 432, code: `module.exports = { show: function (o) { (__test.shown = __test.shown || []).push(o); }, openLazy: function () {}, close: function () {} };` };
  const L = await vdWorld({ extraModules: [legacy] });
  const child = L.w.T.React.createElement("Preview", null);
  L.vd.ui.alerts.showConfirmationAlert({ title: "P", children: child, onConfirm() {} });
  assert.equal(L.w.T.shown[0].children.type, "Preview");

  // no Discord alert system: React Native's Alert shows the text and Fushicho says once what it left out
  const R = await vdWorld();
  const count = () => R.w.logs().filter((l) => /extra content .* can't be shown/.test(l)).length;
  R.vd.ui.alerts.showConfirmationAlert({ title: "P", content: "Text", onConfirm() {} });
  assert.equal(count(), 0, "plain text: nothing to say");
  R.vd.ui.alerts.showConfirmationAlert({ title: "P", content: "Text", children: R.w.T.React.createElement("Preview", null), onConfirm() {} });
  R.vd.ui.alerts.showConfirmationAlert({ title: "P", content: R.w.T.React.createElement("X", null), onConfirm() {} });
  assert.equal(R.w.T.alerts[R.w.T.alerts.length - 2].message, "Text");
  assert.equal(count(), 1, "logged once");
});

test("showInputAlert: a text field; onConfirm gets the text, a rejection keeps the alert open with the error", async () => {
  const { w, vd } = await vdWorld({ extraModules: MODERN_ALERTS });
  const got = [];
  let fail = true;
  vd.ui.alerts.showInputAlert({ title: "Name", initialValue: "abc", confirmText: "Save", onConfirm: (v) => { got.push(v); return fail ? Promise.reject(new Error("taken")) : Promise.resolve(); } });
  const [key, el] = w.T.opened_alerts[0];
  const m = mount(el, w.T);
  const field = collectElements(m.tree).find((e) => e.type === "DTextInput");
  assert.equal(field.props.value, "abc");
  field.props.onChange("xyz");
  m.rerender();
  const save = () => collectElements(m.tree).find((e) => e.type === "Button" && e.props.text === "Save");
  save().props.onPress();
  await w.settle();
  m.rerender();
  assert.deepEqual(got, ["xyz"]);
  assert.equal(collectElements(m.tree).find((e) => e.type === "DTextInput").props.errorMessage, "taken");
  assert.equal(w.T.dismissed, undefined, "still open");
  fail = false;
  save().props.onPress();
  await w.settle();
  assert.deepEqual(plain(w.T.dismissed), [key]);
});

test("alerts on Discord's legacy module: show() with body, openLazy for custom and input alerts", async () => {
  const legacy = { id: 432, code: `module.exports = {
    show: function (o) { (__test.shown = __test.shown || []).push(o); },
    openLazy: function (o) { (__test.lazy = __test.lazy || []).push(o); },
    close: function () { __test.closed = (__test.closed || 0) + 1; } };` };
  const { w, vd } = await vdWorld({ extraModules: [legacy] });
  vd.ui.alerts.showConfirmationAlert({ title: "T", content: "Body", onConfirm() {} });
  assert.equal(w.T.shown[0].body, "Body");
  assert.equal(w.T.shown[0].isDismissable, true);
  let value;
  vd.ui.alerts.showInputAlert({ title: "Name", onConfirm: (v) => { value = v; } });
  const C = await w.T.lazy[0].importer();
  const m = mount(w.T.React.createElement(C, null), w.T);
  // the fake env has Discord's design TextInput, so the alert uses it
  const field = collectElements(m.tree).find((e) => e.type === "DTextInput");
  field.props.onChange("hello");
  m.rerender();
  const confirm = pressables(m.tree).find((e) => labelsOf(e).includes("Confirm"));
  confirm.props.onPress();
  assert.equal(value, "hello");
  assert.equal(w.T.closed, 1);
});

// ---------------------------------------------------------------- storage and the app going to the background

test("plugin storage waiting for a quiet moment is written at once when Discord goes to the background", async () => {
  const { w, vd } = await vdWorld();
  assert.equal((w.T.appStateHandlers || []).length, 1, "listened for once a Vendetta plugin started");
  vd.plugin.storage.picked = "blue";
  await w.settle();
  const storageFile = () => Object.keys(w.T.fs).find((k) => k.startsWith("vendetta/storage/"));
  assert.equal(storageFile() && JSON.parse(w.T.fs[storageFile()]).picked, undefined, "not written yet: the save waits");
  w.T.appStateHandlers[0][1]("background");
  await w.settle();
  assert.equal(JSON.parse(w.T.fs[storageFile()]).picked, "blue");
});

test("a plugin started before the loader's bridge could be found never writes over its real settings", async () => {
  const first = await vdWorld();
  first.vd.plugin.storage.picked = "blue";
  await pump(first.w, 10, 500);
  const file = Object.keys(first.w.T.fs).find((k) => k.startsWith("vendetta/storage/"));
  const saved = first.w.T.fs[file];
  assert.equal(JSON.parse(saved).picked, "blue");

  const { w, vd, info } = await vdWorld({ options: { nativeModuleLocation: "nowhere" }, fs: { [file]: saved } });
  assert.equal(vd.plugin.storage.picked, undefined, "it couldn't be read");
  w.run("globalThis.nativeModuleProxy = { FileReaderModule: __test.fileReaderModule };"); // now the bridge is there
  vd.plugin.storage.other = 1;
  await pump(w, 10, 500);
  assert.equal(w.T.fs[file], saved, "the file still holds its settings");
  assert.ok(w.hasLog(/reading vendetta\/storage\/.* failed \(.*bridge isn't available.*not saved/), w.logs("warn").join("\n"));

  // Turned off and on again, it has them back.
  w.fushicho.plugins.setEnabled(info.id, false);
  await pump(w, 2);
  w.fushicho.plugins.setEnabled(info.id, true);
  await pump(w);
  assert.equal(w.context.__vd.plugin.storage.picked, "blue");
});
