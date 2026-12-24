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
  const dir = mkdtempSync(join(tmpdir(), "fushicho-comments-"));
  const file = join(dir, "comments.js");
  await build({
    stdin: {
      contents: `import { codeBody } from "./src/compat/install.ts";
        var text = ("// a licence line\\n".repeat(10000) + "(1)" + "x".repeat(300000)).split("").join("");
        var t = Date.now(); var body = codeBody(text); print(JSON.stringify([Date.now() - t, body.length]));`,
      resolveDir: coreRoot,
    },
    bundle: true, target: "es2016", format: "iife", outfile: file, logLevel: "silent",
  });
  const [ms, length] = JSON.parse(execFileSync(process.env.HERMES_BIN, [file], { encoding: "utf8" }));
  assert.equal(length, 300003);
  assert.ok(ms < 400, "took " + ms + " ms");
});

// ---------------------------------------------------------------- what plugins get

test("a settings component made with React.memo is shown", async () => {
  const code = `({ onLoad: function () {}, settings: (function () {
    function Page() { return __test.React.createElement("Text", null, "memo settings"); }
    return { $$typeof: Symbol.for("react.memo"), type: Page, compare: null };
  })() })`;
  const { w, info } = await vdWorld({ code });
  assert.equal(w.fushicho.plugins.list().find((p) => p.id === info.id).hasSettings, true);
  assert.ok(!w.hasLog(/returned no onLoad and no settings/));
});
