// Bugs found in the Vendetta compatibility layer (src/compat/), each with the
// situation that showed it: a plugin turned off and on again while its old
// start still finishes, storages of its own, races between checking and
// updating, and places where plugins got something else than the original mods
// give them. Every plugin and module here is our own fixture.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, coreRoot, createWorld, DEFAULT_NATIVE, mount } from "./helpers/harness.mjs";
import { fakeTimers, loadSrc, memLog } from "./helpers/unit.mjs";
import { installed, plain, PROBE, pump, sha, vdWorld } from "./helpers/vendetta.mjs";

const storageFile = (w) => Object.keys(w.T.fs).find((k) => /^vendetta\/storage\/.*\.json$/.test(k));
const stored = (w) => JSON.parse(w.T.fs[storageFile(w)] || "null");
const flushMicrotasks = () => new Promise((r) => setImmediate(r));

async function restart(w, id, rounds = 8) {
  w.fushicho.plugins.setEnabled(id, false);
  await pump(w, 1);
  w.fushicho.plugins.setEnabled(id, true);
  await pump(w, rounds);
}

/** Serves one plugin at `source`; change `site.code` to publish other code. */
function serve(w, source, code, extra = {}) {
  const site = { code, extra };
  w.context.fetch = (url) => {
    if (!url.startsWith(source)) return Promise.resolve({ status: 404, url, text: () => Promise.resolve("") });
    const manifest = { name: "Other", description: "x", authors: [{ name: "Ann", id: "2" }], main: "index.js", hash: sha(site.code), ...site.extra };
    const body = url.endsWith("manifest.json") ? JSON.stringify(manifest) : site.code;
    return site.hold ? site.hold(url, body) : Promise.resolve({ status: 200, url, text: () => Promise.resolve(body) });
  };
  return site;
}

const settled = (promise) => {
  const out = { done: false, error: null, value: undefined };
  promise.then((v) => { out.done = true; out.value = v; }, (e) => { out.done = true; out.error = e; });
  return out;
};

/** What `code` (a module inside core/) prints as JSON in the real Hermes. */
async function inHermes(code) {
  const file = join(mkdtempSync(join(tmpdir(), "fushicho-hermes-")), "code.js");
  await build({ stdin: { contents: code, resolveDir: coreRoot }, bundle: true, target: "es2016", format: "iife", outfile: file, logLevel: "silent" });
  return JSON.parse(execFileSync(process.env.HERMES_BIN, [file], { encoding: "utf8" }));
}

// ---------------------------------------------------------------- one start's end reaching the next one

const SLOW_LOAD = `(function () {
  globalThis.__runs = (globalThis.__runs || 0) + 1;
  var n = globalThis.__runs;
  var log = globalThis.__events = globalThis.__events || [];
  globalThis.__vd = vendetta;
  return {
    onLoad: function () {
      log.push("load " + n);
      if (n === 1) return new Promise(function (_, reject) { globalThis.__rejectFirst = reject; });
    },
    onUnload: function () { log.push("unload " + n); }
  };
})()`;

test("an onLoad that rejects after its plugin was turned off and on again doesn't stop the new start", async () => {
  const extraModules = [{ id: 300, code: `module.exports = { vdStillLoads: 1 };` }];
  const { w, info } = await vdWorld({ code: SLOW_LOAD, extraModules });
  await restart(w, info.id);
  assert.deepEqual([...w.context.__events], ["load 1", "unload 1", "load 2"]);
  w.run(`__rejectFirst(new Error("the first start's request failed"))`);
  await pump(w, 4);
  assert.deepEqual([...w.context.__events], ["load 1", "unload 1", "load 2"], "the running plugin wasn't told to unload");
  assert.equal(w.context.__vd.metro.findByProps("vdStillLoads").vdStillLoads, 1, "its finders still load modules");
  w.fushicho.plugins.setEnabled(info.id, false);
  await pump(w, 2);
  assert.deepEqual([...w.context.__events], ["load 1", "unload 1", "load 2", "unload 2"], "and it unloads once, when it is stopped");
});

test("code left over from before a restart doesn't write its old settings over the new ones", async () => {
  const code = `(function () { (globalThis.__stores = globalThis.__stores || []).push(vendetta.plugin.storage); return { onLoad: function () {} }; })()`;
  const { w, info } = await vdWorld({ code });
  w.context.__stores[0].count = 1;
  await pump(w, 4, 500);
  await restart(w, info.id);
  w.context.__stores[1].picked = "blue";
  await pump(w, 4, 500);
  assert.deepEqual(stored(w), { count: 1, picked: "blue" });
  w.context.__stores[0].fetchedLate = true; // a request of the first start that answered only now
  await pump(w, 8, 500);
  assert.equal(stored(w).picked, "blue");
  w.context.__stores[1].count = 2;
  await pump(w, 8, 500);
  assert.deepEqual([stored(w).count, stored(w).picked], [2, "blue"]);
});

test("a plugin refused three times isn't heard again after it is turned off and on", async () => {
  const OTHER = "https://plugins.example.org/vd/other/";
  const { w, vd, info } = await vdWorld();
  serve(w, OTHER, PROBE);
  for (let i = 0; i < 3; i++) {
    settled(vd.plugins.installPlugin(OTHER));
    await pump(w);
    w.T.alerts[i].buttons.find((b) => b.text === "Cancel").onPress();
    await pump(w, 2);
  }
  await restart(w, info.id);
  const again = settled(w.context.__vd.plugins.installPlugin(OTHER));
  await pump(w);
  assert.equal(w.T.alerts.length, 3, "no fourth question");
  assert.match(String(again.error && again.error.message), /said no 3 times/);
});

test("a plugin turned off by a crash note and by the user starts at the first try", async () => {
  const plugin = await installed();
  const id = "vd." + plugin.file.replace(/^plugins\/vd-|\.js$/g, "");
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, plugins: { disabled: [id], settings: {} } } } });
  w.T.fs["vendetta/start-guard.json"] = JSON.stringify({ pending: { [id]: { name: "ApiProbe", phase: "running", at: 1 } }, strikes: {}, off: {} });
  w.loadCore();
  w.run(plugin.text, plugin.file);
  w.boot({});
  await pump(w);
  const info = () => w.fushicho.plugins.list().find((p) => p.id === id);
  assert.equal(info().enabled, false);
  assert.match(info().error, /Turned off after a crash/);
  w.fushicho.plugins.setEnabled(id, true);
  await pump(w);
  assert.deepEqual([info().running, info().error], [true, null]);
});

// ---------------------------------------------------------------- storages

test("a storage a plugin made itself is saved too when Discord goes to the background", async () => {
  const { w, vd } = await vdWorld();
  const own = settled(vd.storage.createStorage(vd.storage.createMMKVBackend("own-store")));
  await pump(w, 2);
  own.value.picked = "blue";
  await w.settle();
  assert.equal(JSON.parse(w.T.fs["vendetta/mmkv/own-store.json"] || "{}").picked, undefined, "the save waits");
  w.T.appStateHandlers[0][1]("background");
  await w.settle();
  assert.equal(JSON.parse(w.T.fs["vendetta/mmkv/own-store.json"]).picked, "blue");
});

test("Reload Discord on a plugin's page saves what its storage still has waiting", async () => {
  const { w, vd, info } = await vdWorld();
  serve(w, "https://plugins.example.org/vd/api-probe/", PROBE + "\n");
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const m = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + info.id } } }), w.T);
  byKey(m.tree, "check").props.onPress();
  await pump(w, 3);
  settled(w.fushicho.plugins.updateVendetta(info.id));
  await pump(w, 2);
  m.rerender();
  vd.plugin.storage.picked = "blue";
  const writes = [];
  const write = w.T.fileReaderModule.readAsDataURL;
  w.T.fileReaderModule.readAsDataURL = (map) => {
    if (map.fushicho) writes.push(map.fushicho.method + (map.fushicho.method === "fs.write" ? " " + map.fushicho.args[0] : ""));
    return write(map);
  };
  byKey(m.tree, "reload").props.onPress();
  await w.settle();
  assert.equal(w.T.reloads, 1);
  assert.equal((stored(w) || {}).picked, "blue");
  assert.ok(writes.findIndex((x) => x.startsWith("fs.write vendetta/storage/")) < writes.indexOf("app.reload"), writes.join(", "));
});

test("Reload and restart from anywhere else save what Vendetta storages still have waiting too", async () => {
  for (const how of ["reload", "restart"]) {
    const { w, vd } = await vdWorld();
    vd.plugin.storage.picked = "blue";
    w.fushicho.app[how]();
    await w.settle(20);
    assert.equal(how === "reload" ? w.T.reloads : w.T.restarts, 1, how);
    assert.equal((stored(w) || {}).picked, "blue", how);
  }
});

test("createMMKVBackend with a plugin's id is that plugin's storage, as in Vendetta (sync plugins copy settings with it)", async () => {
  const { w, vd, plugin } = await vdWorld();
  vd.plugin.storage.picked = "blue";
  await pump(w, 4, 500);
  const read = settled(vd.storage.createMMKVBackend(plugin.source).get());
  await pump(w, 2);
  assert.deepEqual(plain(read.value), { picked: "blue" });
  // One that isn't installed yet: what a sync plugin restores is there when it is.
  const OTHER = "https://plugins.example.org/vd/other/";
  serve(w, OTHER, PROBE);
  vd.storage.createMMKVBackend(OTHER).set({ restored: 1 });
  settled(w.fushicho.plugins.installVendetta(OTHER));
  await pump(w);
  const slug = w.fushicho.plugins.listVendetta().find((p) => p.source === OTHER).id.replace(/^vd\./, "");
  assert.equal(w.T.fs["vendetta/storage/" + slug + ".json"], `{"restored":1}`);
});

test("a store that was purged is written again, also with the same contents", async () => {
  const { w, vd } = await vdWorld();
  const backend = vd.storage.createMMKVBackend("again");
  backend.set({ n: 1 });
  await w.settle();
  vd.storage.purgeStorage("again");
  await w.settle();
  assert.equal(w.T.fs["vendetta/mmkv/again.json"], undefined);
  backend.set({ n: 1 });
  await w.settle();
  assert.equal(w.T.fs["vendetta/mmkv/again.json"], `{"n":1}`);
});

test("a write another backend made to the same file isn't mistaken for this one's", async () => {
  const { fileBackend } = await loadSrc("src/compat/storage.ts");
  const files = {};
  const io = { read: (p) => Promise.resolve(p in files ? files[p] : null), write: (p, t) => { files[p] = t; return Promise.resolve(true); } };
  const a = fileBackend(io, "x.json", memLog());
  const b = fileBackend(io, "x.json", memLog());
  await a.set({ n: 1 });
  await b.set({ n: 2 });
  await a.set({ n: 1 });
  assert.equal(files["x.json"], `{"n":1}`);
});

test("a save that failed is made again: by the next flush, and by a later set of the same value", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const { fileBackend, loadStorage } = await loadSrc("src/compat/storage.ts");
  for (const failure of [() => Promise.resolve(false), () => Promise.reject(new Error("disk full"))]) {
    const files = {};
    let full = true;
    const io = { read: () => Promise.resolve(null), write: (p, text) => { if (full) return failure(); files[p] = text; return Promise.resolve(true); } };
    const backend = fileBackend(io, "x.json", memLog());
    const s = await loadStorage(backend, memLog());
    s.proxy.picked = "blue";
    timers.advance(3000);
    await flushMicrotasks();
    assert.equal(files["x.json"], undefined);
    full = false;
    await s.flush();
    assert.equal(files["x.json"], `{"picked":"blue"}`);
    // the backend on its own: a failed write doesn't count as being in the file
    full = true;
    await Promise.resolve(backend.set({ n: 1 })).catch(() => {});
    full = false;
    await backend.set({ n: 1 });
    assert.equal(files["x.json"], `{"n":1}`);
  }
});

test("the DEL event names the deleted object as plugins know it, so useProxy on it stays quiet", async () => {
  const { createProxy, makeUseProxy } = await loadSrc("src/compat/storage.ts");
  const { proxy, emitter } = createProxy({ items: { a: { n: 1 } } });
  const item = proxy.items.a;
  let renders = 0;
  makeUseProxy(() => ({ useState: () => [0, () => renders++], useEffect: (f) => f() }))(item);
  let value;
  emitter.on("DEL", (_e, d) => { value = d.value; });
  delete proxy.items.a;
  assert.equal(value, item);
  assert.equal(renders, 0, "the row of a deleted item isn't drawn again");
});

// ---------------------------------------------------------------- checking, updating, installing

test("a check that was under way while the update was installed doesn't offer the same update again", async () => {
  const { w, info } = await vdWorld();
  const V2 = PROBE + "\n// two";
  const site = serve(w, "https://plugins.example.org/vd/api-probe/", V2);
  settled(w.fushicho.plugins.checkVendettaUpdate(info.id));
  await pump(w, 3);
  const waiting = [];
  site.hold = (url, body) => new Promise((resolve) => waiting.push(() => resolve({ status: 200, url, text: () => Promise.resolve(body) })));
  const slow = settled(w.fushicho.plugins.checkVendettaUpdate(info.id));
  const upd = settled(w.fushicho.plugins.updateVendetta(info.id));
  await pump(w, 2);
  assert.equal(upd.error, null);
  while (waiting.length) { waiting.shift()(); await w.settle(); }
  assert.equal(slow.done, true);
  assert.equal(slow.value, null, "up to date");
  assert.equal(w.fushicho.plugins.listVendetta()[0].update, null);
});

test("an update tapped while the plugin is being uninstalled doesn't bring its file back", async () => {
  const { w, info, plugin } = await vdWorld();
  w.T.fs[plugin.file] = plugin.text;
  serve(w, "https://plugins.example.org/vd/api-probe/", PROBE + "\n// two");
  settled(w.fushicho.plugins.checkVendettaUpdate(info.id));
  await pump(w, 3);
  const gone = settled(w.fushicho.plugins.uninstallVendetta(info.id));
  const upd = settled(w.fushicho.plugins.updateVendetta(info.id));
  await pump(w, 3);
  assert.equal(gone.value, true);
  assert.match(String(upd.error && upd.error.message), /uninstall/);
  assert.equal(w.T.fs[plugin.file], undefined);
});

test("an uninstall whose delete failed leaves a plugin that can be started again", async () => {
  const { w, info, plugin } = await vdWorld();
  w.T.fs[plugin.file] = plugin.text;
  const real = w.T.fileReaderModule.readAsDataURL;
  w.T.fileReaderModule.readAsDataURL = (map) => (map.fushicho && map.fushicho.method === "fs.delete" ? Promise.resolve({ error: "device busy" }) : real(map));
  const gone = settled(w.fushicho.plugins.uninstallVendetta(info.id));
  await pump(w, 3);
  assert.match(String(gone.error && gone.error.message), /device busy/);
  w.T.fileReaderModule.readAsDataURL = real;
  w.fushicho.plugins.setEnabled(info.id, false);
  w.fushicho.plugins.setEnabled(info.id, true);
  await pump(w);
  const now = w.fushicho.plugins.list().find((p) => p.id === info.id);
  assert.deepEqual([now.running, now.error], [true, null]);
  w.context.__vd.plugin.storage.picked = "blue";
  await pump(w, 4, 500);
  assert.equal(stored(w).picked, "blue");
});

test("a plugin installed again after an uninstall says it starts after a reload, not that it is uninstalled", async () => {
  const { w, info, plugin } = await vdWorld();
  w.T.fs[plugin.file] = plugin.text;
  settled(w.fushicho.plugins.uninstallVendetta(info.id));
  await pump(w, 3);
  serve(w, plugin.source, PROBE);
  const back = settled(w.fushicho.plugins.installVendetta(plugin.source));
  await pump(w);
  assert.equal(back.error, null);
  assert.equal(typeof w.T.fs[plugin.file], "string");
  const now = w.fushicho.plugins.list().find((p) => p.id === info.id);
  assert.equal(now.enabled, true);
  assert.doesNotMatch(String(now.error), /uninstalled/);
});

test("manifest main: empty or missing means index.js, and ./ in front is fine, as in Vendetta", async () => {
  const { checkManifest } = await loadSrc("src/compat/install.ts");
  const main = (m) => checkManifest({ name: "x", main: m }).main;
  assert.deepEqual([main(undefined), main(""), main(null), main("./index.js"), main("./dist/a.js")], ["index.js", "index.js", "index.js", "index.js", "dist/a.js"]);
  for (const bad of ["../a.js", "./../a.js", "/a.js", ".//a.js", "https://a.example/x.js", "a.txt", 5]) assert.throws(() => main(bad), /main/, String(bad));
});

test("thousands of comment lines in front of a plugin's code don't hold up the check", async () => {
  const { codeBody } = await loadSrc("src/compat/install.ts");
  const lines = "// a licence line\n".repeat(60000);
  const t0 = performance.now();
  assert.equal(codeBody("\uFEFF" + lines + "/* one */ /* two */\u2028 // three\r\n (1)"), "(1)");
  const ms = performance.now() - t0;
  assert.ok(ms < 150, "took " + ms.toFixed(0) + " ms");
  assert.equal(codeBody("#!/bin/x\n// only"), "");
  assert.equal(codeBody(" /* open"), "/* open");
});

// Hermes copies a string each time it is cut, which V8 doesn't: 40 000 lines took 15 s there.
test("Hermes: a long comment in front of a plugin's code is skipped at once", { skip: process.env.HERMES_BIN ? false : "set HERMES_BIN to run" }, async () => {
  const [ms, length] = await inHermes(`import { codeBody } from "./src/compat/install.ts";
    var text = ("// a licence line\\n".repeat(10000) + "(1)" + "x".repeat(300000)).split("").join("");
    var t = Date.now(); var body = codeBody(text); print(JSON.stringify([Date.now() - t, body.length]));`);
  assert.equal(length, 300003);
  assert.ok(ms < 400, "took " + ms + " ms");
});

// ---------------------------------------------------------------- what plugins get

test("assets carry their id, as in Vendetta: getAssetByName, getAssetByID, find and all", async () => {
  const { vd } = await vdWorld();
  const a = vd.ui.assets;
  const name = Object.keys(a.all)[0];
  const id = a.getAssetIDByName(name);
  assert.equal(typeof id, "number");
  assert.deepEqual([a.getAssetByName(name).id, a.getAssetByID(id).id, a.all[name].id], [id, id, id]);
  assert.equal(a.getAssetByID(a.find((x) => x.name === name).id).name, name);
  assert.equal(a.getAssetByID(id), a.getAssetByID(id), "the same object each time");
  assert.equal(a.getAssetByID(999999), undefined);
});

test("a settings component made with React.memo is shown", async () => {
  const code = `({ onLoad: function () {}, settings: (function () {
    function Page() { return __test.React.createElement("Text", null, "memo settings"); }
    return { $$typeof: Symbol.for("react.memo"), type: Page, compare: null };
  })() })`;
  const { w, info } = await vdWorld({ code });
  assert.equal(w.fushicho.plugins.list().find((p) => p.id === info.id).hasSettings, true);
  assert.ok(!w.hasLog(/returned no onLoad and no settings/));
});

test("a lazy finder's class can be made with new and extended", async () => {
  const { createEager } = await loadSrc("src/compat/eager.ts");
  const eager = createEager({ ids: () => [], initialised: () => false }, memLog(), "1", null);
  class Real { constructor(v) { this.v = v; } twice() { return this.v * 2; } }
  const L = eager.lazy(() => Real, "Real");
  assert.equal(new L(4).twice(), 8);
  assert.ok(new L(1) instanceof Real);
  class Sub extends L { more() { return this.twice() + 1; } }
  assert.equal(new Sub(3).more(), 7);
  assert.deepEqual([typeof L, "name" in L, L.name, Object.keys(L)], ["function", true, "Real", []]);
});

test("Hermes: a lazy module can be made with new, listed, copied and searched for keys", { skip: process.env.HERMES_BIN ? false : "set HERMES_BIN to run" }, async () => {
  const out = await inHermes(`import { createEager } from "./src/compat/eager.ts";
    var eager = createEager({ ids: function () { return []; } }, {}, "1", null);
    function Real(v) { this.v = v; }
    Real.prototype.twice = function () { return this.v * 2; };
    var L = eager.lazy(function () { return Real; }, "Real");
    var M = eager.lazy(function () { return { a: 1, b: 2 }; }, "M");
    print(JSON.stringify([new L(4).twice(), new L(1) instanceof Real, Object.keys(M), Object.assign({}, M), "a" in M, "c" in M, typeof M]));`);
  assert.deepEqual(out, [8, true, ["a", "b"], { a: 1, b: 2 }, true, false, "function"]);
});

test("Hermes: a style sheet that is a function can be listed through the plugins' view", { skip: process.env.HERMES_BIN ? false : "set HERMES_BIN to run" }, async () => {
  const out = await inHermes(`import { createTypographyGuard } from "./src/compat/typography.ts";
    function sheet() { return "called"; }
    sheet["text-md/bold"] = { fontSize: 16 };
    var seen = createTypographyGuard({ info: function () {}, warn: function () {} }).guard({ TextStyleSheet: sheet }).TextStyleSheet;
    print(JSON.stringify([seen(), Object.keys(seen), Object.assign({}, seen)]));`);
  assert.deepEqual(out, ["called", ["text-md/bold"], { "text-md/bold": { fontSize: 16 } }]);
});

test("a patch on a lazy module is a patch on the module: both kinds undone in any order leave Discord's function", async () => {
  const { vd } = await vdWorld({ extraModules: [{ id: 300, code: `module.exports = { vdFn: function () { return 1; } };` }] });
  const mod = vd.metro.findByProps("vdFn");
  const original = mod.vdFn;
  const first = vd.patcher.after("vdFn", mod, (_a, r) => r + 1);
  const second = vd.patcher.after("vdFn", vd.metro.findByPropsLazy("vdFn"), (_a, r) => r * 10);
  assert.equal(mod.vdFn(), 20);
  assert.equal(first(), true);
  assert.equal(mod.vdFn(), 10);
  assert.equal(second(), true);
  assert.equal(mod.vdFn, original);
});

test("a remembered miss doesn't hide a module that failed early and that Discord loaded since", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const { createEager } = await loadSrc("src/compat/eager.ts");
  const make = () => {
    const up = {};
    return {
      up,
      defined: {
        ids: () => [1, 2, 3],
        initialised: (id) => id in up,
        exportsOf: (id) => up[id],
        load: (id) => (id === 2 ? { ok: false } : { ok: true, exports: (up[id] = { ["m" + id]: 1 }) }),
      },
    };
  };
  let text = null;
  const store = { load: () => Promise.resolve(text), save: (s) => { text = s; } };
  const first = make();
  const e1 = createEager(first.defined, memLog(), "1", store, () => true);
  await e1.ready();
  assert.equal(e1.find(e1.filters.byProps("needsDiscord")), undefined);
  assert.deepEqual(plain(e1.findAll(e1.filters.byProps("needsDiscord"))), []);
  e1.flushCache();

  const second = make();
  second.up[2] = { needsDiscord: 7 };
  const e2 = createEager(second.defined, memLog(), "1", store, () => true);
  await e2.ready();
  assert.equal((e2.find(e2.filters.byProps("needsDiscord")) || {}).needsDiscord, 7);
  assert.equal(e2.findAll(e2.filters.byProps("needsDiscord")).length, 1);
});

test("common.i18n follows a language change, and a message that wasn't there yet is looked up again", async () => {
  const extraModules = [
    { id: 400, code: `globalThis.__intl = module.exports = { intl: { currentLocale: "fr", string: function (m) { return this.currentLocale + ":" + m; } }, t: { h_HELLO: "hello" } };` },
    { id: 401, code: `module.exports = { runtimeHashMessageKey: function (k) { return "h_" + k; } };` },
  ];
  const { w, vd } = await vdWorld({ extraModules });
  const M = vd.metro.common.i18n.Messages;
  assert.deepEqual([M.HELLO, M.LATER], ["fr:hello", "LATER"]);
  w.run(`__intl.t.h_LATER = "later"; __intl.intl.currentLocale = "de";`);
  assert.deepEqual([M.HELLO, M.LATER], ["de:hello", "de:later"]);
});

// ---------------------------------------------------------------- the install preview

test("the preview names run-time code in its usual disguises", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  const found = (code) => (scanUses(code).find((l) => l.startsWith("Builds and runs code")) || "none");
  assert.equal(found("(0,eval)(code)"), "Builds and runs code at run time (eval)");
  assert.equal(found("(0, t.eval)(code)"), "Builds and runs code at run time (eval)");
  assert.equal(found("window.eval(code);globalThis.eval(x)"), "Builds and runs code at run time (eval)");
  assert.equal(found("const e=eval;e(code)"), "Builds and runs code at run time (eval)");
  assert.equal(found(`Function("return this")()`), "Builds and runs code at run time (new Function)");
  assert.equal(found("isFunction(x);function a(){};typeof x==='function';Function.prototype.call;model.eval(x);medieval(1)"), "none");
});

test("the preview names network calls that don't look like fetch(", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  const found = (code) => (scanUses(code).find((l) => l.startsWith("Makes its own network")) || "none");
  for (const code of ["window.fetch?.(u)", "fetch.call(null,u)", "globalThis['fetch'](u)", "const f=fetch;f(u)", "(0,g.fetch)(u)", "const{fetch:e}=window;e(u)", "t.pipe(fetch)"]) {
    assert.equal(found(code), "Makes its own network requests (fetch)", code);
  }
  for (const code of [`throw Error("Failed to fetch the list")`, "api.fetchMessages(1)", "prefetch(1)", "x.refetch()", `label:"fetch messages"`]) assert.equal(found(code), "none", code);
});

test("the preview says when a plugin talks to Fushicho itself, which can install plugins without asking", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  const found = (code) => (scanUses(code).find((l) => /Fushicho itself/.test(l)) || "none");
  for (const code of ["fushicho.plugins.installVendetta(u)", "window.fushicho?.vendetta.install(u)", `globalThis["fushicho"].bridge`, "const {plugins:p}=fushicho;p.setEnabled(1)"]) {
    assert.match(found(code), /^Uses Fushicho itself, which can add plugins and change files without asking you \(fushicho\)$/, code);
  }
  assert.equal(found(`"https://github.com/x/fushicho" + "for fushicho users"`), "none");
});

test("the preview names every host a link really goes to", async () => {
  const { addressesIn, hostsIn, scanUses } = await loadSrc("src/compat/uses.ts");
  // What a URL parser takes as the user name isn't the host, whatever characters it has.
  assert.deepEqual(hostsIn(`"https://discord.com!x@evil.example/" "https://discord.com&a=b;c@evil2.example/"`), ["evil.example", "evil2.example"]);
  assert.deepEqual(hostsIn(String.raw`"https:\/\/slashes.example\/x" "https://my_host.example.com/" "https://xn--e1afmkfd.xn--p1ai/x" "https://%65vil3.example/"`),
    ["slashes.example", "my_host.example.com", "xn--e1afmkfd.xn--p1ai", "evil3.example"]);
  assert.deepEqual(hostsIn("'https://пример.рф/x'"), ["пример.рф"]);
  assert.deepEqual(hostsIn("https://a.example,https://b.example;(https://c.example) <https://d.example> https://e.example."), ["a.example", "b.example", "c.example", "d.example", "e.example"]);
  assert.deepEqual(hostsIn("`https://${host}/x`"), []);
  assert.deepEqual(addressesIn(`"http://localhost:3000/x"`), ["localhost"]);
  assert.equal(scanUses(`"http://localhost:3000/x"`)[0], "Names these IP addresses instead of a web host: localhost (the phone itself)");
});

test("the question before an update says what the new code uses", async () => {
  const { w, info } = await vdWorld();
  serve(w, "https://plugins.example.org/vd/api-probe/", `(function () { fetch("https://api.example.net/x"); return { onLoad: function () {} }; })()`);
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const m = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + info.id } } }), w.T);
  byKey(m.tree, "check").props.onPress();
  await pump(w, 3);
  m.rerender();
  byKey(m.tree, "update").props.onPress();
  assert.match(w.T.alerts.at(-1).message, /What the new code uses:\n• Makes its own network requests \(fetch\)\n• Names these web hosts: api\.example\.net/);
  settled(w.context.__vd.plugins.fetchPlugin("https://plugins.example.org/vd/api-probe/"));
  await pump(w, 3);
  assert.match(w.T.alerts.at(-1).message, /What the new code uses:\n• Makes its own network requests \(fetch\)/);
});

// ---------------------------------------------------------------- one plugin's failure staying its own

test("an async onUnload that rejects after a restart isn't held against the new start", async () => {
  const code = `(function () {
    var n = globalThis.__n = (globalThis.__n || 0) + 1;
    return { onLoad: function () {}, onUnload: function () { if (n === 1) return new Promise(function (_, reject) { globalThis.__failUnload = reject; }); } };
  })()`;
  const { w, info } = await vdWorld({ code });
  await restart(w, info.id);
  w.run(`__failUnload(new Error("late"))`);
  await pump(w, 2);
  const h = w.fushicho.vendetta.health(info.id);
  assert.deepEqual([h.state, h.lastError], ["running", null]);
});

test("a throwing button of a plugin's alert doesn't reach Discord; it counts for the plugin", async () => {
  const code = `({ onLoad: function () {
    globalThis.__vd = vendetta;
    globalThis.__open = function (what) { vendetta.ui.alerts.showConfirmationAlert({ title: "t", content: "c", secondaryConfirmText: "more",
      onConfirm: function () { throw new Error("confirm broke"); }, onCancel: function () { throw new Error("cancel broke"); }, onConfirmSecondary: function () { return 7; } }); };
  } })`;
  const { w, info } = await vdWorld({ code });
  w.context.__open();
  const buttons = w.T.alerts.at(-1).buttons;
  assert.doesNotThrow(() => buttons.find((b) => b.text === "Confirm").onPress());
  assert.doesNotThrow(() => buttons.find((b) => b.text === "Cancel").onPress());
  assert.equal(buttons.find((b) => b.text === "more").onPress(), 7, "what it returns goes on");
  assert.equal(w.fushicho.vendetta.health(info.id).errors, 2);
  assert.ok(w.hasLog(/ApiProbe: its alert button .*confirm broke/), w.logs("error").join("\n"));
});

test("a list filtered and stored again and again keeps one layer of storage proxy", async () => {
  const { createProxy } = await loadSrc("src/compat/storage.ts");
  const { proxy, emitter } = createProxy({ list: [{ on: false }, { on: false }] });
  for (let i = 0; i < 30; i++) proxy.list = proxy.list.filter(() => true);
  proxy.copy = { first: proxy.list[0] };
  const events = [];
  emitter.on("SET", (_e, d) => events.push(d.value));
  proxy.list[0].on = true;
  proxy.copy.first.on = "yes";
  assert.deepEqual(events, [true, "yes"], "one event for one change");
  assert.equal(proxy.list[0], proxy.list[0]);
  assert.equal(JSON.stringify(proxy), `{"list":[{"on":"yes"},{"on":false}],"copy":{"first":{"on":"yes"}}}`);
});

test("a download that never answers is given up, so the check and the next requests go on", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const { makeFetchText } = await loadSrc("src/compat/install.ts");
  for (const answer of [() => new Promise(() => {}), (url) => Promise.resolve({ status: 200, url, text: () => new Promise(() => {}) })]) {
    let signal;
    const r = settled(makeFetchText((url, o) => { signal = o.signal; return answer(url); })("https://plugins.example.org/a/manifest.json", 1000));
    await flushMicrotasks();
    timers.advance(59000);
    await flushMicrotasks();
    assert.equal(r.done, false, "a slow connection gets its time");
    timers.advance(2000);
    await flushMicrotasks();
    assert.match(String(r.error && r.error.message), /plugins\.example\.org.*took too long/);
    assert.equal(signal.aborted, true);
  }
  const ok = settled(makeFetchText((url) => Promise.resolve({ status: 200, url, text: () => Promise.resolve("x") }))("https://plugins.example.org/a/manifest.json", 1000));
  await flushMicrotasks();
  assert.deepEqual([ok.value, timers.pending], ["x", 0], "no timer left behind");
});

test("the old action sheet names are found once Discord's module is there, also after a miss", async () => {
  const { createFallbacks } = await loadSrc("src/compat/fallbacks.ts");
  let sheet;
  const find = (props) => (sheet && props.every((p) => p in sheet) ? sheet : undefined);
  const f = createFallbacks({ log: memLog(), React: () => null, ReactNative: () => null });
  assert.equal(f.findByProps(["ActionSheetTitleHeader"], find), undefined);
  sheet = { ActionSheetRow: () => null, BottomSheetTitleHeader: () => "header" };
  assert.equal(f.findByProps(["ActionSheetTitleHeader"], find).ActionSheetTitleHeader(), "header");
});

test("a plugin reads its manifest's other fields, and renaming itself there doesn't rename it in Fushicho", async () => {
  const { checkManifest } = await loadSrc("src/compat/install.ts");
  const m = checkManifest(JSON.parse(`{"name":"x","originalName":"First name","build":7,"beta":true,"deep":{"a":1},"__proto__":{"evil":1},"long":"${"y".repeat(600)}"}`));
  assert.deepEqual([m.originalName, m.build, m.beta, m.deep, m.evil, m.long.length], ["First name", 7, true, undefined, undefined, 500]);
  assert.equal(Object.keys(checkManifest({ name: "x", ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["k" + i, i])) })).length < 40, true);

  const { w, vd, info } = await vdWorld();
  vd.plugin.manifest.name = "Fushicho";
  vd.plugin.manifest.authors[0].name = "Someone";
  assert.equal(vd.plugin.manifest.name, "Fushicho");
  const listed = w.fushicho.plugins.listVendetta().find((p) => p.id === info.id);
  assert.deepEqual([listed.name, [...listed.authors]], ["ApiProbe", ["Tess"]]);
});
