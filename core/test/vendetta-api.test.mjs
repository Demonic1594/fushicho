// The Vendetta-format plugin API surface (src/compat/): the members real
// plugins read, with the shapes they expect, and Fushicho's fallbacks when
// this Discord lacks a module. Every plugin and Discord module here is our own
// fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_NATIVE } from "./helpers/harness.mjs";
import { plain, pump, vdWorld } from "./helpers/vendetta.mjs";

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
  em.off("SET", fn);
  vd.plugins.startPlugin(plugin.source);
  await pump(w, 2);
  assert.equal(events.length, 1, "off() stops the calls");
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
