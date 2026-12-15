// The Vendetta compatibility layer (src/compat/): install-time conversion,
// the per-plugin `vendetta` object, finders and their cache, the patcher
// adapter, storage, update and uninstall, and the settings screens. Every
// plugin and module here is our own fixture; no third-party plugin is run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount } from "./helpers/harness.mjs";

const here = new URL(".", import.meta.url).pathname;
const COUNTER = readFileSync(join(here, "fixtures", "vendetta", "counter-plugin.js"), "utf8");
const BASE = "https://plugins.example.org/vd/counter/";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const plain = (v) => JSON.parse(JSON.stringify(v));

function manifestFor(code, extra = {}) {
  return { name: "Counter", description: "Counts its starts", authors: [{ name: "Tess", id: "123" }], main: "index.js", hash: sha(code), vendetta: { icon: "WrenchIcon" }, ...extra };
}

// Modules our fixture plugin and the finder tests look for. None is required
// by the fake bundle's main module, so finding them forces them to load.
const MODULES = [
  { id: 200, code: `__test.inits = (__test.inits || 0) + 1; module.exports = { vdGreet: function (n) { return "hi " + n; } };` },
  { id: 201, code: `module.exports = { vdLazyValue: 7 };` },
  { id: 202, code: `module.exports = { vdTwin: "first" };` },
  { id: 203, code: `module.exports = { vdTwin: "second" };` },
  { id: 204, code: `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = { vdInDefault: 1 }; exports.vdOnModule = 2;` },
  { id: 205, code: `Object.defineProperty(exports, "__esModule", { value: true }); function VdNamed() { return null; } exports.default = VdNamed; exports.extra = 3;` },
  // Throws like a broken module, after reporting through React Native's global handler as Metro would.
  { id: 150, code: `global.ErrorUtils && global.ErrorUtils.getGlobalHandler()(new Error("reported")); throw new Error("module 150 is broken");` },
];

function fetchFrom(served, log = []) {
  return (url) => {
    log.push(url);
    const body = served[url];
    return Promise.resolve(body === undefined
      ? { status: 404, url, text: () => Promise.resolve("not found") }
      : { status: 200, url, text: () => Promise.resolve(body) });
  };
}

async function pump(w, rounds = 8, ms = 50) {
  for (let i = 0; i < rounds; i++) {
    w.tick(ms);
    await w.settle();
  }
}

function withErrorUtils(w) {
  w.run(`globalThis.__reported = []; globalThis.ErrorUtils = (function () {
    var h = function (e) { __reported.push(String(e && e.message)); };
    return { getGlobalHandler: function () { return h; }, setGlobalHandler: function (f) { h = f; } };
  })();`);
}

/** A booted world with fetch serving `served`. */
async function installerWorld(served, options = {}) {
  const w = createWorld(options.native ? { native: options.native } : {}).loadCore();
  w.boot({ extraModules: MODULES });
  await w.settle();
  const fetched = [];
  w.context.fetch = fetchFrom(served, fetched);
  return { w, fetched };
}

/** Installs the counter plugin; returns its file name and text. */
async function installCounter(code = COUNTER, manifest = manifestFor(code)) {
  const { w } = await installerWorld({ [BASE + "manifest.json"]: JSON.stringify(manifest), [BASE + manifest.main]: code });
  let result;
  let error;
  w.fushicho.plugins.installVendetta(BASE).then((r) => { result = r; }, (e) => { error = e; });
  await pump(w);
  if (error) throw error;
  const file = Object.keys(w.T.fs).find((k) => k.startsWith("plugins/vd-"));
  return { w, result, file, text: w.T.fs[file] };
}

/** A new Discord start with these plugin files and files in the home folder. */
async function startWith(files, fs = {}, options = {}) {
  const w = createWorld(options.native ? { native: options.native } : {}).loadCore();
  Object.assign(w.T.fs, fs);
  if (options.errorUtils) withErrorUtils(w);
  for (const [name, text] of Object.entries(files)) w.run(text, name);
  w.boot({ extraModules: MODULES.concat(options.extraModules || []), guard: !!options.guard });
  await pump(w);
  return w;
}

// ---------------------------------------------------------------- install-time conversion

test("install: the plugin folder is fetched over https, checked and written as an ordinary plugin file", async () => {
  const { w, result, file, text } = await installCounter();
  assert.match(file, /^plugins\/vd-counter-[0-9a-f]{6}\.js$/);
  assert.equal(result.name, "Counter");
  assert.equal(result.source, BASE);
  assert.equal(result.hash, sha(COUNTER));
  assert.equal(result.restartNeeded, true, "it runs after a restart, not now");
  assert.equal(result.loaded, false);
  // the header the manager reads, then the wrapper
  assert.match(text, /^\/\/ @name Counter\n\/\/ @version [0-9a-f]{8}\n\/\/ @description Counts its starts \(Vendetta plugin\)\n\/\/ @id vd\.counter-[0-9a-f]{6}\n/);
  assert.ok(text.includes("fushicho.vendetta.define("));
  assert.ok(text.includes("sha256 " + sha(COUNTER)));
  // the plugin's code is inside, unchanged except for its leading comment lines
  assert.ok(text.includes(COUNTER.slice(COUNTER.indexOf("(function (exports"))));
  assert.equal(w.fushicho.plugins.list().length, 0, "nothing runs before the restart");
  assert.deepEqual(plain(w.fushicho.plugins.listVendetta().map((p) => [p.name, p.restartNeeded])), [["Counter", true]]);
});

test("install accepts the manifest's or the code's URL and a folder without the trailing slash", async () => {
  const served = { [BASE + "manifest.json"]: JSON.stringify(manifestFor(COUNTER)), [BASE + "index.js"]: COUNTER };
  const { w } = await installerWorld(served);
  const seen = [];
  for (const url of [BASE + "manifest.json", BASE + "index.js", BASE.slice(0, -1), "https://PLUGINS.example.org/vd/counter"]) {
    w.fushicho.vendetta.check(url).then((c) => seen.push(c.source), (e) => seen.push("error " + e.message));
  }
  await pump(w);
  assert.deepEqual(seen, [BASE, BASE, BASE, BASE]);
});

test("install refuses bad URLs, bad manifests, oversized files, a hash mismatch and code that isn't a plugin bundle", async () => {
  const good = manifestFor(COUNTER);
  const cases = [
    ["http://plugins.example.org/vd/counter/", {}, /https/],
    ["https://plugins.example.org/vd/counter/?x=1", {}, /query|#/],
    ["https://user@plugins.example.org/vd/x/", {}, /./],
    ["https://localhost/vd/x/", {}, /./],
    ["https://192.168.1.20/vd/x/", {}, /IP address/],
    ["https://plugins.example.org:8443/../x/", {}, /path/],
    ["https://plugins.example.org/vd/%2e%2e/x/", {}, /path/],
    ["https://plugins.example.org/vd/%2E%2E%2Fx/", {}, /path/],
    ["https://plugins.example.org/vd\\..\\x/", {}, /path/],
    ["https://plugins.example.org/vd/../x/", {}, /./],
    ["not a url", {}, /./],
    [BASE, { manifest: "{ not json" }, /not valid JSON/],
    [BASE, { manifest: JSON.stringify({ ...good, name: "" }) }, /name/],
    [BASE, { manifest: JSON.stringify({ ...good, main: "https://evil.example/x.js" }) }, /main/],
    [BASE, { manifest: JSON.stringify({ ...good, main: "../x.js" }) }, /main/],
    [BASE, { manifest: JSON.stringify({ ...good, authors: "me" }) }, /authors/],
    [BASE, { manifest: JSON.stringify({ ...good, hash: "abc" }) }, /hash/],
    [BASE, { manifest: JSON.stringify({ ...good, hash: sha("something else") }) }, /doesn't match the hash/],
    [BASE, { code: "x".repeat(2 * 1024 * 1024 + 1), hashless: true }, /larger than/],
    [BASE, { manifest: " ".repeat(64 * 1024 + 1) }, /larger than/],
    [BASE, { code: "})(); stealEverything(); (function(){", hashless: true }, /can't be read as a Vendetta plugin/],
    [BASE, { code: "   \n// only a comment\n", hashless: true }, /empty/],
    [BASE, { noCode: true }, /404/],
  ];
  for (const [url, o, expected] of cases) {
    const code = o.code !== undefined ? o.code : COUNTER;
    const manifest = o.manifest !== undefined ? o.manifest : JSON.stringify(o.hashless ? { ...good, hash: undefined } : good);
    const served = { [BASE + "manifest.json"]: manifest };
    if (!o.noCode) served[BASE + "index.js"] = code;
    const { w } = await installerWorld(served);
    let error;
    w.fushicho.plugins.installVendetta(url).then(() => {}, (e) => { error = e; });
    await pump(w, 4);
    assert.ok(error, "refused: " + url + " " + JSON.stringify(o).slice(0, 80));
    assert.match(error.message, expected, url + " -> " + error.message);
    assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/")).length, 0, "nothing written");
  }
});

test("install from the confirmation writes only the code that was shown: changed code since the check is refused", async () => {
  const served = { [BASE + "manifest.json"]: JSON.stringify({ ...manifestFor(COUNTER), hash: undefined }), [BASE + "index.js"]: COUNTER };
  const { w } = await installerWorld(served);
  let c;
  w.fushicho.vendetta.check(BASE).then((x) => { c = x; });
  await pump(w, 3);
  served[BASE + "index.js"] = COUNTER.replace("Counter", "Swapped");
  let error;
  w.fushicho.vendetta.install(c).then(() => {}, (e) => { error = e; });
  await pump(w);
  assert.match(String(error && error.message), /changed since you checked it/);
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/")).length, 0, "nothing written");
  // checked again, the new code installs
  w.fushicho.vendetta.check(BASE).then((x) => w.fushicho.vendetta.install(x)).then(() => {}, (e) => { error = e; });
  await pump(w);
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/vd-")).length, 1);
});

test("the compile check warns when this engine can't confirm the code stays inside its wrapper", async () => {
  // An engine whose Function() compiles "(function anonymous(...) {" + body + "})" as a whole.
  const served = { [BASE + "manifest.json"]: JSON.stringify(manifestFor(COUNTER)), [BASE + "index.js"]: COUNTER };
  const { w } = await installerWorld(served);
  let c;
  w.fushicho.vendetta.check(BASE).then((x) => { c = x; });
  await pump(w, 3);
  assert.deepEqual(plain(c.warnings), [], "V8 parses a body on its own: no warning");

  const loose = createWorld().loadCore();
  loose.run(`globalThis.Function = function () {
    var a = Array.prototype.slice.call(arguments); var body = a.pop();
    return (0, eval)("(function anonymous(" + a.join(",") + "\\n) {\\n" + body + "\\n})");
  };`);
  loose.boot({ extraModules: MODULES });
  await loose.settle();
  loose.context.fetch = fetchFrom(served);
  let c2;
  loose.fushicho.vendetta.check(BASE).then((x) => { c2 = x; }, (e) => { c2 = e; });
  await pump(loose, 3);
  assert.match(c2.warnings.join(" "), /can't compile the plugin's code ahead of time/);
});

test("boot.ok waits for a Vendetta plugin that is still starting (bounded), so a crash then counts towards safe mode", async () => {
  const slow = await installCounter(`({ onLoad: function () { return new Promise(function (r) { globalThis.__finishStart = r; }); } })`);
  const w = await startWith({ [slow.file]: slow.text });
  w.tick(10500);
  await w.settle();
  assert.equal(w.T.bootOk, 0, "still starting");
  w.context.__finishStart();
  await w.settle();
  w.tick(10);
  await w.settle();
  assert.equal(w.T.bootOk, 1, "sent once the start settled");

  const stuck = await installCounter(`({ onLoad: function () { return new Promise(function () {}); } })`);
  const w2 = await startWith({ [stuck.file]: stuck.text });
  w2.tick(10500);
  await w2.settle();
  assert.equal(w2.T.bootOk, 0);
  w2.tick(20000);
  await w2.settle();
  assert.equal(w2.T.bootOk, 1, "not more than 20 s longer");
});

test("safe mode never runs a Vendetta plugin file", async () => {
  const { file, text } = await installCounter();
  const w = await startWith({ [file]: text }, {}, { native: { ...DEFAULT_NATIVE, safeModeReason: "user" } });
  const info = w.fushicho.plugins.list().find((p) => p.kind === "vendetta");
  assert.equal(info.running, false);
  assert.equal(w.context.__vdSample, undefined, "onLoad never ran");
  assert.equal(w.fushicho.vendetta.stats().finds, 0, "no finder ran");
  assert.equal(w.fushicho.plugins.start(info.id), false, "manual start refused in safe mode");
});

test("a manifest without a hash installs with a warning; installing twice is refused", async () => {
  const manifest = { ...manifestFor(COUNTER), hash: undefined };
  const { w } = await installerWorld({ [BASE + "manifest.json"]: JSON.stringify(manifest), [BASE + "index.js"]: COUNTER });
  let c;
  w.fushicho.vendetta.check(BASE).then((x) => { c = x; });
  await pump(w, 3);
  assert.match(c.warnings.join(" "), /no hash/);
  let again;
  w.fushicho.plugins.installVendetta(BASE).then(() => w.fushicho.plugins.installVendetta(BASE)).then(() => {}, (e) => { again = e; });
  await pump(w);
  assert.match(again.message, /already installed/);
});

// ---------------------------------------------------------------- running a converted plugin

test("after a restart the plugin runs with its own vendetta object: finders, patcher, storage, settings page", async () => {
  const { file, text } = await installCounter();
  const w = await startWith({ [file]: text });
  const info = w.fushicho.plugins.list().find((p) => p.kind === "vendetta");
  assert.ok(info, "registered as a Vendetta plugin");
  assert.equal(info.running, true, info.error);
  assert.equal(info.name, "Counter");
  assert.deepEqual(plain(info.authors), ["Tess"]);
  assert.equal(info.hasSettings, true);
  assert.deepEqual(plain(w.context.__vdSample), { lazyValue: 7, id: BASE, name: "Counter" });
  // its patches work, with the Vendetta argument order
  const greet = w.run(`__r(200)`);
  assert.equal(greet.vdGreet("you"), "hi you!");
  assert.equal(greet.vdGreet("swap"), "hi swapped!", "before() returning an array replaces the arguments");
  assert.equal(w.context.React, w.T.React, "global React for plugins that use it");
  // storage is a file of its own
  w.tick(1000);
  await w.settle();
  const storageFile = Object.keys(w.T.fs).find((k) => k.startsWith("vendetta/storage/"));
  assert.deepEqual(JSON.parse(w.T.fs[storageFile]), { count: 1 });
  // stopping undoes its patches and calls onUnload
  w.fushicho.plugins.setEnabled(info.id, false);
  await pump(w, 2);
  assert.equal(w.context.__vdSample.unloaded, true);
  assert.equal(greet.vdGreet("you"), "hi you");
});

test("storage survives a restart and the settings component re-renders when a value changes", async () => {
  const { file, text } = await installCounter();
  const w1 = await startWith({ [file]: text });
  w1.tick(1000);
  await w1.settle();
  const saved = Object.fromEntries(Object.entries(w1.T.fs).filter(([k]) => k.startsWith("vendetta/")));
  const w = await startWith({ [file]: text }, saved);
  const id = w.fushicho.plugins.list().find((p) => p.kind === "vendetta").id;
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const m = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + id } } }), w.T);
  let labels = labelsOf(m.tree);
  assert.ok(labels.includes("Started 2 times"), labels.join(" | "));
  assert.ok(labels.includes("Vendetta plugin · Version " + sha(COUNTER).slice(0, 8) + " · By Tess"), labels.join(" | "));
  assert.ok(labels.includes("Check for update") && labels.includes("Uninstall"));
  // flip the plugin's own switch (drawn with Fushicho's form rows when Discord has none)
  const sw = collectElements(m.tree).find((e) => e.props && e.props.label === "Shout" && typeof e.props.onValueChange === "function");
  assert.ok(sw, "the Shout switch is drawn");
  sw.props.onValueChange(true);
  m.rerender();
  const sw2 = collectElements(m.tree).find((e) => e.props && e.props.label === "Shout" && typeof e.props.onValueChange === "function");
  assert.equal(sw2.props.value, true, "useProxy re-rendered with the new value");
  assert.equal(w.run(`__r(200)`).vdGreet("you"), "HI YOU");
  w.tick(1000);
  await w.settle();
  const storageFile = Object.keys(w.T.fs).find((k) => k.startsWith("vendetta/storage/"));
  assert.deepEqual(JSON.parse(w.T.fs[storageFile]), { count: 2, shout: true });
});

test("a plugin that throws in onLoad is contained: error shown, its patches undone, Discord keeps going", async () => {
  const code = `(function (exports, metro, patcher) {
    exports.default = { onLoad: function () { patcher.instead("vdGreet", metro.findByProps("vdGreet"), function () { return "patched"; }); throw new Error("boom in onLoad"); } };
    return exports;
  })({}, vendetta.metro, vendetta.patcher);`;
  const { file, text } = await installCounter(code);
  const w = await startWith({ [file]: text });
  const info = w.fushicho.plugins.list().find((p) => p.kind === "vendetta");
  assert.equal(info.running, false);
  assert.match(info.error, /boom in onLoad/);
  assert.equal(w.run(`__r(200)`).vdGreet("you"), "hi you", "its patch was undone");
  assert.equal(w.fushicho.ready, true);
});

test("a bundle whose code fails at the top level reports it; one that returns nothing is warned about", async () => {
  const bad = await installCounter(`(function () { throw new Error("top level"); })()`);
  const w = await startWith({ [bad.file]: bad.text });
  assert.match(w.fushicho.plugins.list()[0].error, /the plugin's code failed to run: top level/);

  const empty = await installCounter(`(function () {})()`);
  const w2 = await startWith({ [empty.file]: empty.text });
  assert.equal(w2.fushicho.plugins.list()[0].running, true);
  assert.ok(w2.hasLog(/returned no onLoad and no settings/));
});

test("a wrapper file with damaged metadata is refused without breaking other plugins", async () => {
  const { file, text } = await installCounter();
  const damaged = text.replace(/"source":"https:/, '"source":"http:');
  const w = await startWith({ "plugins/other.js": `fushicho.plugins.register({ id: "other", start() { globalThis.__otherRan = true; } });`, [file]: damaged });
  assert.equal(w.context.__otherRan, true);
  assert.ok(w.hasLog(/bad metadata/));
  assert.equal(w.fushicho.plugins.list().filter((p) => p.kind === "vendetta").length, 0);
});

// ---------------------------------------------------------------- finders

// Our own probe plugin: it does nothing but hand its vendetta object to the test.
const PROBE = `(function () { globalThis.__vd = vendetta; return { onLoad: function () {} }; })()`;
let probeInstall = null;

/** A start with the probe plugin running (finders force modules only while a Vendetta plugin runs). */
async function sharedMetro(options = {}) {
  if (!probeInstall) probeInstall = await installCounter(PROBE);
  const w = await startWith({ [probeInstall.file]: probeInstall.text }, options.fs || {}, { errorUtils: true, native: options.native, guard: options.guard });
  assert.equal(w.fushicho.plugins.list().find((p) => p.kind === "vendetta").running, true);
  return { w, m: w.context.__vd.metro };
}

test("finders load modules that haven't run, return the first match by id, and look in default exports first", async () => {
  const { w, m } = await sharedMetro();
  // (the probe's start already looked up React and React Native, which walks past module 200 in this fake bundle)
  assert.ok(w.fushicho.vendetta.stats().initialised > 0, "modules Discord never required were initialised");
  assert.equal(typeof m.findByProps("vdGreet").vdGreet, "function");
  assert.equal(w.T.inits, 1);
  assert.equal(m.findByProps("vdTwin").vdTwin, "first");
  assert.deepEqual(plain(m.findByPropsAll("vdTwin").map((x) => x.vdTwin)), ["first", "second"]);
  assert.deepEqual(plain(m.findByProps("vdInDefault")), { vdInDefault: 1 }, "the default export, not the module");
  assert.equal(m.findByProps("vdOnModule").vdOnModule, 2);
  assert.equal(m.findByName("VdNamed").name, "VdNamed", "default export by name");
  assert.equal(m.findByName("VdNamed", false).extra, 3, "defaultExp false returns the whole module");
  assert.equal(m.findByStoreName("UserStore").getName(), "UserStore");
  assert.equal(m.findByProps("vdNothingHasThis"), undefined);
  assert.equal(m.find((x) => x.vdLazyValue === 7).vdLazyValue, 7);
  assert.equal(m.common.React, w.T.React);
  // a module is never run twice, also when found again
  m.findByProps("vdGreet");
  m.findAll(() => false);
  assert.equal(w.T.inits, 1);
});

test("forced loading happens only while a Vendetta plugin runs and its switch is on; never at boot", async () => {
  // no Vendetta plugin: the shared finders only see modules Discord initialised, and the cache isn't written
  const plainStart = createWorld().loadCore();
  plainStart.boot({ extraModules: MODULES });
  await pump(plainStart);
  const shared = plainStart.fushicho.vendetta.shared.metro;
  assert.equal(shared.findByProps("vdGreet"), undefined);
  assert.equal(plainStart.T.inits, undefined, "module 200 was not run");
  assert.equal(plainStart.fushicho.vendetta.stats().initialised, 0);
  assert.ok(plainStart.fushicho.vendetta.stats().unforced >= 1);
  plainStart.tick(5000);
  await plainStart.settle();
  assert.equal(plainStart.T.fs["vendetta/metro-cache.json"], undefined, "a partial search is never cached");
  assert.equal(plainStart.fushicho.vendetta.forceLoading, true, "on by default");

  // a Vendetta plugin is running: its finders force; after it stops they don't
  const { w, m } = await sharedMetro();
  assert.equal(typeof m.findByProps("vdGreet").vdGreet, "function");
  const id = w.fushicho.plugins.list().find((p) => p.kind === "vendetta").id;
  w.fushicho.plugins.setEnabled(id, false);
  await pump(w, 2);
  // (in this fake bundle the probe's start already initialised every module, so count the finds that may not force)
  const before = w.fushicho.vendetta.stats().unforced;
  m.findByProps("vdNothingHasThis");
  assert.equal(w.fushicho.vendetta.stats().unforced, before + 1, "no forcing once no Vendetta plugin runs");

  // the switch, saved in config.json, turns it off also while one runs
  const off = await sharedMetro();
  const plugins = openPage(off.w, "plugins");
  const sw = byKey(plugins.tree, "vd-force");
  assert.equal(sw.props.label, "Load modules for Vendetta plugins");
  sw.props.onValueChange(false);
  assert.equal(off.w.fushicho.vendetta.forceLoading, false);
  const n = off.w.fushicho.vendetta.stats().unforced;
  off.m.findByProps("vdNothingHasThis");
  assert.equal(off.w.fushicho.vendetta.stats().unforced, n + 1, "no forcing with the switch off");
  off.w.tick(2000);
  await off.w.settle();
  assert.equal(off.w.savedConfig().plugins.settings._vendetta.forceModuleLoading, false);
});

test("with production Metro's guarded require, a module that throws while forced is still skipped and never retried", async () => {
  const { w, m } = await sharedMetro({ guard: true });
  const handler = w.context.ErrorUtils.getGlobalHandler();
  assert.equal(m.findByProps("vdGreet").vdGreet("x"), "hi x");
  assert.deepEqual(plain(w.context.__reported), [], "muted while loading");
  assert.equal(w.context.ErrorUtils.getGlobalHandler(), handler, "handler put back");
  const failed = w.fushicho.vendetta.stats().failed;
  assert.ok(failed >= 1, "the swallowed error counts as a failure");
  m.findAll(() => false);
  assert.equal(w.fushicho.vendetta.stats().failed, failed, "not tried again");
  assert.deepEqual(plain(w.context.__reported), []);
});

test("a module that throws while forced is skipped from then on, and React Native's error handler never sees it", async () => {
  const { w, m } = await sharedMetro();
  const handler = w.context.ErrorUtils.getGlobalHandler();
  m.findByProps("vdGreet");
  assert.deepEqual(plain(w.context.__reported), [], "muted while loading");
  assert.equal(w.context.ErrorUtils.getGlobalHandler(), handler, "handler put back");
  const failed = w.fushicho.vendetta.stats().failed;
  assert.ok(failed >= 1);
  m.findByProps("vdTwin");
  m.findAll(() => false);
  assert.equal(w.fushicho.vendetta.stats().failed, failed, "not tried again");
});

test("lazy finders resolve on first use and say clearly when nothing matches", async () => {
  const { w, m } = await sharedMetro();
  const lazy = m.findByPropsLazy("vdLazyValue");
  const missing = m.findByPropsLazy("vdNothingHasThis");
  const finds = w.fushicho.vendetta.stats().finds;
  m.findByPropsLazy("vdLazyValue");
  assert.equal(w.fushicho.vendetta.stats().finds, finds, "nothing searched yet");
  assert.equal(lazy.vdLazyValue, 7);
  assert.equal("vdLazyValue" in lazy, true);
  assert.deepEqual(Object.keys(lazy), ["vdLazyValue"]);
  assert.throws(() => missing.anything, /vdNothingHasThis.*not found/);
});

test("finder results are cached per Discord version: hits skip the search, stale entries and other versions are ignored", async () => {
  const first = await sharedMetro();
  first.w.fushicho.vendetta.shared.metro; // shared object built
  // the cache is read when a plugin starts; force it here through a plugin start
  const { file, text } = await installCounter();
  const w1 = await startWith({ [file]: text });
  w1.tick(2500);
  await w1.settle();
  const cache = JSON.parse(w1.T.fs["vendetta/metro-cache.json"]);
  assert.equal(cache.discord, "300.0 (300000)");
  assert.ok(Object.values(cache.keys).some((e) => e.id === 200), JSON.stringify(cache));

  const w2 = await startWith({ [file]: text }, { "vendetta/metro-cache.json": JSON.stringify(cache) });
  const s2 = w2.fushicho.vendetta.stats();
  assert.ok(s2.cacheHits >= 2, JSON.stringify(s2));
  assert.equal(s2.walks, 0, "no full search");
  assert.ok(w2.hasLog(/module cache loaded/));

  // another Discord version: the cache is not used and is replaced
  const other = { ...DEFAULT_NATIVE, discord: { versionName: "301.0", versionCode: 301000 } };
  const w3 = await startWith({ [file]: text }, { "vendetta/metro-cache.json": JSON.stringify(cache) }, { native: other });
  assert.equal(w3.fushicho.vendetta.stats().cacheHits, 0);
  assert.ok(w3.hasLog(/another Discord version/));
  w3.tick(2500);
  await w3.settle();
  assert.equal(JSON.parse(w3.T.fs["vendetta/metro-cache.json"]).discord, "301.0 (301000)");

  // a stale entry (the module moved) misses and is searched again
  const stale = JSON.parse(JSON.stringify(cache));
  for (const k of Object.keys(stale.keys)) if (stale.keys[k].id === 200) stale.keys[k] = { id: 202 };
  const w4 = await startWith({ [file]: text }, { "vendetta/metro-cache.json": JSON.stringify(stale) });
  assert.equal(w4.fushicho.plugins.list()[0].running, true);
  assert.ok(w4.fushicho.vendetta.stats().cacheMisses >= 1);
  assert.equal(w4.run(`__r(200)`).vdGreet("x"), "hi x!", "found and patched anyway");
});

// ---------------------------------------------------------------- patcher adapter

test("patcher adapter: Vendetta argument order and return values, instead, oneTime, unpatch", async () => {
  const { w } = await sharedMetro();
  const p = w.fushicho.vendetta.shared.patcher;
  const obj = w.run(`({ add: function (a, b) { return a + b; } })`);
  const calls = [];
  const u1 = p.before("add", obj, (args) => { calls.push(["before", ...args]); return [args[0] * 10, args[1]]; });
  const u2 = p.after("add", obj, (args, ret) => { calls.push(["after", ret]); return null; });
  assert.equal(obj.add(1, 2), 12, "after returning null keeps the result");
  const u3 = p.after("add", obj, (args, ret) => ret + 1);
  assert.equal(obj.add(1, 2), 13);
  const u4 = p.instead("add", obj, (args, orig) => orig(...args) * 2);
  assert.equal(obj.add(1, 2), 25, "instead gets the original with spread arguments");
  [u1, u2, u3, u4].forEach((u) => u());
  assert.equal(obj.add(1, 2), 3);
  let n = 0;
  p.after("add", obj, () => { n++; }, true);
  obj.add(1, 1);
  obj.add(1, 1);
  assert.equal(n, 1, "oneTime");
  assert.throws(() => p.after("nope", obj, () => {}), (e) => e.name === "TypeError");
  assert.equal(calls[0][0], "before");
});

// ---------------------------------------------------------------- update and uninstall

test("update: a check only reports; nothing is written until update(), which needs that check", async () => {
  const served = { [BASE + "manifest.json"]: JSON.stringify(manifestFor(COUNTER, { version: "1.0.0" })), [BASE + "index.js"]: COUNTER };
  const { w } = await installerWorld(served);
  let id;
  w.fushicho.plugins.installVendetta(BASE).then((r) => { id = r.id; });
  await pump(w);
  const file = Object.keys(w.T.fs).find((k) => k.startsWith("plugins/vd-"));
  const before = w.T.fs[file];

  let refused;
  w.fushicho.plugins.updateVendetta(id).then(() => {}, (e) => { refused = e; });
  await pump(w, 2);
  assert.match(refused.message, /Check for an update first/);

  let none = "unset";
  w.fushicho.plugins.checkVendettaUpdate(id).then((u) => { none = u; });
  await pump(w, 3);
  assert.equal(none, null, "same hash: no update");

  const v2 = COUNTER.replace("Counter", "Counter2");
  served[BASE + "manifest.json"] = JSON.stringify(manifestFor(v2, { version: "1.1.0" }));
  served[BASE + "index.js"] = v2;
  let u;
  w.fushicho.plugins.checkVendettaUpdate(id).then((x) => { u = x; });
  await pump(w, 3);
  assert.deepEqual(plain({ old: u.oldVersion, next: u.newVersion, size: u.newSize }), { old: "1.0.0", next: "1.1.0", size: Buffer.byteLength(v2) });
  assert.equal(w.T.fs[file], before, "a check writes nothing");
  assert.equal(w.fushicho.plugins.listVendetta()[0].update.newVersion, "1.1.0");

  w.fushicho.plugins.updateVendetta(id);
  await pump(w, 3);
  assert.notEqual(w.T.fs[file], before);
  assert.ok(w.T.fs[file].includes("// @version 1.1.0"));
  assert.ok(w.T.fs[file].includes("sha256 " + sha(v2)));
  assert.equal(w.fushicho.plugins.listVendetta()[0].restartNeeded, true);
});

test("update applies only the update the user looked at: a newer check with different code is refused", async () => {
  const served = { [BASE + "manifest.json"]: JSON.stringify(manifestFor(COUNTER)), [BASE + "index.js"]: COUNTER };
  const { w } = await installerWorld(served);
  let id;
  w.fushicho.plugins.installVendetta(BASE).then((r) => { id = r.id; });
  await pump(w);
  const file = Object.keys(w.T.fs).find((k) => k.startsWith("plugins/vd-"));
  const installed = w.T.fs[file];
  const v2 = COUNTER.replace("Counter", "Counter2");
  served[BASE + "manifest.json"] = JSON.stringify(manifestFor(v2));
  served[BASE + "index.js"] = v2;
  let seen;
  w.fushicho.plugins.checkVendettaUpdate(id).then((u) => { seen = u; });
  await pump(w, 3);
  const v3 = COUNTER.replace("Counter", "Counter3");
  served[BASE + "manifest.json"] = JSON.stringify(manifestFor(v3));
  served[BASE + "index.js"] = v3;
  w.fushicho.plugins.checkVendettaUpdate(id);
  await pump(w, 3);
  let error;
  w.fushicho.plugins.updateVendetta(id, seen.newHash).then(() => {}, (e) => { error = e; });
  await pump(w, 3);
  assert.match(String(error && error.message), /different code/);
  assert.equal(w.T.fs[file], installed, "nothing written");
});

test("uninstall deletes exactly the plugin's file and storage; a pending save never brings the storage back", async () => {
  const { file, text } = await installCounter(PROBE);
  const others = {
    "plugins/vd-other-abcdef.js": "// another plugin",
    "plugins/mine.js": "// a Fushicho plugin",
    "vendetta/storage/other-abcdef.json": "{}",
    "vendetta/mmkv/store.json": "{}",
  };
  const w = await startWith({ [file]: text }, others);
  w.T.fs[file] = text;
  const store = w.context.__vd.plugin.storage;
  store.saved = 1;
  w.tick(1000);
  await w.settle();
  const storageFile = Object.keys(w.T.fs).find((k) => k.startsWith("vendetta/storage/") && !k.includes("other"));
  assert.deepEqual(JSON.parse(w.T.fs[storageFile]), { saved: 1 });
  w.T.fs[storageFile + ".corrupt"] = "not json";
  const id = w.fushicho.plugins.list().find((p) => p.kind === "vendetta").id;
  const keep = (k) => k !== file && !k.startsWith(storageFile) && !k.startsWith("logs/") && k !== "config.json" && k !== "vendetta/metro-cache.json";
  const before = Object.keys(w.T.fs).filter(keep).sort();
  store.pending = 2; // a change still waiting to be saved
  w.fushicho.plugins.uninstallVendetta(id);
  await pump(w, 3);
  store.later = 3; // and one made after (a leftover timer of the plugin)
  w.tick(5000);
  await w.settle();
  assert.equal(w.T.fs[file], undefined);
  assert.equal(w.T.fs[storageFile], undefined, "not written back after the delete");
  assert.equal(w.T.fs[storageFile + ".corrupt"], undefined);
  assert.deepEqual(Object.keys(w.T.fs).filter(keep).sort(), before, "nothing else deleted or written");
  for (const k of Object.keys(others)) assert.equal(w.T.fs[k], others[k], k);
});

test("uninstall stops the plugin and deletes its file and its storage", async () => {
  const { file, text } = await installCounter();
  const w = await startWith({ [file]: text });
  w.tick(1000);
  await w.settle();
  w.T.fs[file] = text; // the file the loader ran
  const id = w.fushicho.plugins.list()[0].id;
  assert.ok(Object.keys(w.T.fs).some((k) => k.startsWith("vendetta/storage/")));
  let ok;
  w.fushicho.plugins.uninstallVendetta(id).then((r) => { ok = r; });
  await pump(w, 3);
  assert.equal(ok, true);
  assert.equal(w.T.fs[file], undefined);
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("vendetta/storage/")).length, 0);
  assert.equal(w.context.__vdSample.unloaded, true);
  assert.equal(w.fushicho.plugins.list()[0].running, false);
  const listed = w.fushicho.plugins.listVendetta()[0];
  assert.equal(listed.removed, true);
  // it can't be started again this session
  w.fushicho.plugins.setEnabled(id, true);
  await pump(w, 2);
  assert.match(String(w.fushicho.plugins.list()[0].error), /uninstalled/);
  let refused;
  w.fushicho.plugins.uninstallVendetta("other").then(() => {}, (e) => { refused = e; });
  await pump(w, 2);
  assert.match(refused.message, /No installed Vendetta plugin/);
});

// ---------------------------------------------------------------- settings screens

function openPage(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: page ? { fushichoPage: page } : undefined } }), w.T);
}

test("Plugins page: an Add Vendetta plugin row; the add page checks the URL, shows what it installs and a warning, installs on tap", async () => {
  const served = { [BASE + "manifest.json"]: JSON.stringify(manifestFor(COUNTER)), [BASE + "index.js"]: COUNTER };
  const { w, fetched } = await installerWorld(served);
  const plugins = openPage(w, "plugins");
  const add = byKey(plugins.tree, "vd-add");
  assert.ok(add, labelsOf(plugins.tree).join(" | "));
  assert.equal(add.props.label, "Add Vendetta plugin");
  add.props.onPress();
  assert.ok(w.T.navigation.pushes.some((p) => JSON.stringify(p.params).includes("compat:vendetta-add")));

  const m = openPage(w, "compat:vendetta-add");
  assert.ok(labelsOf(m.tree).includes("Plugin URL"));
  const field = collectElements(m.tree).find((e) => e.props && e.props.label === "Plugin URL" && typeof e.props.onChange === "function");
  field.props.onChange(BASE);
  m.rerender();
  byKey(m.tree, "check").props.onPress();
  m.rerender();
  await pump(w, 3);
  m.rerender();
  const labels = labelsOf(m.tree);
  for (const t of ["Install this plugin?", "Counter", "Counts its starts", "Tess", BASE, "Install"]) assert.ok(labels.includes(t), "missing " + t + ": " + labels.join(" | "));
  assert.ok(labels.some((t) => /runs inside Discord with your account/.test(t)), "warning shown");
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/")).length, 0, "nothing written before Install");
  assert.deepEqual(fetched, [BASE + "manifest.json", BASE + "index.js"]);

  byKey(m.tree, "install").props.onPress();
  m.rerender();
  await pump(w, 3);
  m.rerender();
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/vd-")).length, 1);
  assert.ok(labelsOf(m.tree).includes("Restart Discord"));
  const after = openPage(w, "plugins");
  assert.ok(labelsOf(after.tree).includes("Counter"), "listed until the restart");
});

test("a Vendetta plugin's page: update needs a check and a confirmation; uninstall needs a confirmation", async () => {
  const { file, text } = await installCounter(COUNTER, manifestFor(COUNTER, { version: "1.0.0" }));
  const w = await startWith({ [file]: text });
  const v2 = COUNTER.replace("Counter", "Counter2");
  w.context.fetch = fetchFrom({ [BASE + "manifest.json"]: JSON.stringify(manifestFor(v2, { version: "2.0.0" })), [BASE + "index.js"]: v2 });
  const id = w.fushicho.plugins.list()[0].id;
  const m = openPage(w, "plugin:" + id);
  assert.equal(byKey(m.tree, "update"), undefined);
  byKey(m.tree, "check").props.onPress();
  await pump(w, 3);
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("An update is available"));
  const upd = byKey(m.tree, "update");
  assert.equal(upd.props.label, "Update to 2.0.0");
  const writesBefore = w.T.bridgeCalls.filter((c) => c.method === "fs.write" && c.args && String(c.args[0]).startsWith("plugins/")).length;
  upd.props.onPress();
  const alert = w.T.alerts[w.T.alerts.length - 1];
  assert.match(alert.title, /Update Counter/);
  assert.match(alert.message, /1\.0\.0 → 2\.0\.0/);
  assert.equal(w.T.bridgeCalls.filter((c) => c.method === "fs.write" && c.args && String(c.args[0]).startsWith("plugins/")).length, writesBefore, "not before confirming");
  alert.buttons.find((b) => b.text === "Update").onPress();
  await pump(w, 3);
  assert.ok(w.T.fs[file].includes("// @version 2.0.0"));
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Restart Discord"));

  byKey(m.tree, "uninstall").props.onPress();
  const un = w.T.alerts[w.T.alerts.length - 1];
  assert.match(un.title, /Uninstall/);
  un.buttons.find((b) => b.text === "Uninstall").onPress();
  await pump(w, 3);
  assert.equal(w.T.fs[file], undefined);
});

// ---------------------------------------------------------------- the rest of the vendetta object

test("ui, utils, storage and the other parts of the vendetta object, with fallbacks where Discord has no module", async () => {
  const { w } = await sharedMetro();
  const vd = w.fushicho.vendetta.shared;
  for (const k of ["metro", "constants", "utils", "debug", "ui", "plugins", "themes", "commands", "storage", "settings", "loader", "logger", "patcher", "version"]) assert.ok(k in vd, k);
  assert.equal(w.context.vendetta, vd, "the global is set once a Vendetta plugin starts");

  // ui
  assert.equal(typeof vd.ui.assets.getAssetIDByName("WrenchIcon"), "number");
  assert.equal(vd.ui.assets.getAssetByID(vd.ui.assets.getAssetIDByName("WrenchIcon")).type, "svg", "svg preferred");
  assert.equal(vd.ui.assets.getAssetIDByName("NoSuchIcon"), undefined);
  vd.ui.toasts.showToast("Saved", vd.ui.assets.getAssetIDByName("WrenchIcon"));
  w.tick(10);
  assert.ok(w.T.toasts.includes("Saved"), "Android toast when Discord's toasts aren't there");
  let confirmed = 0;
  vd.ui.alerts.showConfirmationAlert({ title: "Sure?", content: "Really", confirmText: "Yes", onConfirm: () => confirmed++ });
  const alert = w.T.alerts[w.T.alerts.length - 1];
  assert.equal(alert.title, "Sure?");
  assert.equal(alert.message, "Really");
  alert.buttons.find((b) => b.text === "Yes").onPress();
  assert.equal(confirmed, 1);
  assert.throws(() => vd.ui.alerts.showInputAlert({}), /not supported/);
  const Forms = vd.ui.components.Forms;
  for (const c of ["FormRow", "FormSection", "FormSwitchRow", "FormInput", "FormDivider", "FormText", "FormIcon", "FormArrow"]) assert.equal(typeof Forms[c], "function", c);
  assert.equal(typeof vd.ui.components.ErrorBoundary, "function");

  // utils
  const tree = w.run(`({ props: { children: [{ props: { id: "a" } }, { props: { children: { props: { id: "deep", hit: true } } } }] } })`);
  assert.equal(vd.utils.findInReactTree(tree, (n) => n && n.hit).id, "deep");
  const cyclic = w.run(`(function () { var a = { x: 1 }; a.self = a; return a; })()`);
  assert.equal(vd.utils.findInTree(cyclic, (n) => n && n.nope), undefined, "cycles don't loop");
  assert.deepEqual(plain(vd.utils.without({ a: 1, b: 2, c: 3 }, "b")), { a: 1, c: 3 });
  assert.match("see https://example.org/x", vd.constants.HTTP_REGEX_MULTI);

  // storage helpers
  const { proxy, emitter } = vd.storage.createProxy({ a: { b: 1 } });
  const events = [];
  assert.equal(proxy[w.run(`Symbol.for("vendetta.storage.emitter")`)], emitter);
  // listeners get (event, data), as Vendetta's emitter calls them
  emitter.on("SET", (ev, d) => events.push([ev, plain(d.path), d.value]));
  emitter.on("DEL", (ev, d) => events.push([ev, plain(d.path)]));
  proxy.a.b = 2;
  delete proxy.a;
  assert.deepEqual(events, [["SET", ["a", "b"], 2], ["DEL", ["a"]]]);
  const synced = vd.storage.wrapSync(Promise.resolve({ ready: true }));
  assert.equal(synced.ready, undefined, "not loaded yet");
  await w.settle();
  assert.equal(synced.ready, true);
  const mmkv = vd.storage.createMMKVBackend("vd-test");
  mmkv.set({ n: 1 });
  await w.settle();
  assert.deepEqual(JSON.parse(w.T.fs["vendetta/mmkv/vd-test.json"]), { n: 1 });
  vd.storage.purgeStorage("vd-test");
  await w.settle();
  assert.equal(w.T.fs["vendetta/mmkv/vd-test.json"], undefined);

  // what Fushicho doesn't do
  let themeError;
  vd.themes.installTheme("https://example.org/t.json").then(() => {}, (e) => { themeError = e; });
  let pluginError;
  vd.plugins.installPlugin("https://example.org/p/").then(() => {}, (e) => { pluginError = e; });
  await w.settle();
  assert.match(themeError.message, /Themes aren't supported/);
  assert.match(pluginError.message, /Settings > Fushicho > Plugins/);
  assert.equal(vd.debug.getDebugInfo().discord.version, "300.0");
  assert.equal(vd.loader.identity.type, "fushicho");
});

test("commands: a plugin's slash command is added to Discord's built-in list and removed when it stops", async () => {
  const code = `(function (exports, commands) {
    var off;
    exports.default = {
      onLoad: function () { off = commands.registerCommand({ name: "vdhello", description: "Says hello", options: [], execute: function () { return { content: "hello" }; } }); },
      onUnload: function () { off(); },
    };
    return exports;
  })({}, vendetta.commands);`;
  const { file, text } = await installCounter(code);
  const cmds = { id: 300, code: `module.exports = { getBuiltInCommands: function (types) { return [{ id: "-1", name: "shrug" }]; } };` };
  const sendMod = { id: 301, code: `module.exports = { sendMessage: function (ch, msg) { (__test.sent = __test.sent || []).push([ch, msg]); }, receiveMessage: function () {} };` };
  const w = await startWith({ [file]: text }, {}, { extraModules: [cmds, sendMod] });
  assert.equal(w.fushicho.plugins.list()[0].running, true, w.fushicho.plugins.list()[0].error);
  const list = w.run(`__r(300)`).getBuiltInCommands([1], true, false);
  const mine = list.find((c) => c.name === "vdhello");
  assert.ok(mine, JSON.stringify(list));
  assert.equal(mine.applicationId, "-1");
  await mine.execute([], { channel: { id: "42" } });
  await w.settle();
  assert.deepEqual(plain(w.T.sent), [["42", { content: "hello" }]]);
  w.fushicho.plugins.setEnabled(w.fushicho.plugins.list()[0].id, false);
  await pump(w, 2);
  assert.equal(w.run(`__r(300)`).getBuiltInCommands([1], true, false).find((c) => c.name === "vdhello"), undefined);
});

test("the hash is checked over the code's UTF-8 bytes, also with characters outside ASCII", async () => {
  const code = `(function (exports) { exports.default = { onLoad: function () { globalThis.__vdText = "héllo 🔥 ✓"; } }; return exports; })({});`;
  const { result, file, text } = await installCounter(code);
  assert.equal(result.hash, sha(code));
  assert.equal(result.size, Buffer.byteLength(code));
  const w = await startWith({ [file]: text });
  assert.equal(w.context.__vdText, "héllo 🔥 ✓");
});
