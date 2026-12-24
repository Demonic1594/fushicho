// Containment of Vendetta-format plugins (src/compat/guard.ts,
// startGuard.ts, patcher.ts and the lifecycle in compat/index.ts): failing
// patch callbacks, render safety, start and stop failures, what a plugin
// leaves behind, crash-loop protection and the health lines. Every plugin and
// module here is our own fixture; no third-party plugin is run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { createWorld, DEFAULT_NATIVE, labelsOf, mount, textsOf } from "./helpers/harness.mjs";
import { installed, pump as pumpWorld } from "./helpers/vendetta.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const GUARD_FILE = "vendetta/start-guard.json";

const MODULES = [
  { id: 200, code: `module.exports = { vdGreet: function (n) { return "hi " + n; } };` },
  {
    id: 220,
    code: `module.exports = {
      vdCalc: true,
      add: function (a, b) { return a + b; },
      mul: function (a, b) { return a * b; },
      sub: function (a, b) { __test.subCalls = (__test.subCalls || 0) + 1; return a - b; },
      div: function (a, b) { __test.divCalls = (__test.divCalls || 0) + 1; return a / b; },
      fail: function () { throw new Error("discord's own error"); },
    };`,
  },
  // A Flux dispatcher like Discord's: methods on the prototype, state on the
  // instance, a Set of handlers per action type (subscribing twice is once).
  {
    id: 210,
    code: `function Dispatcher() { this._subs = {}; this._interceptors = []; }
      Dispatcher.prototype.subscribe = function (t, h) { (this._subs[t] = this._subs[t] || new Set()).add(h); };
      Dispatcher.prototype.unsubscribe = function (t, h) { var s = this._subs[t]; if (s) s.delete(h); };
      Dispatcher.prototype.dispatch = function (action) {
        for (var i = 0; i < this._interceptors.length; i++) if (this._interceptors[i](action)) return;
        Array.from(this._subs[action.type] || []).forEach(function (h) { h(action); });
      };
      Dispatcher.prototype.addInterceptor = function (f) { this._interceptors.push(f); };
      Dispatcher.prototype.register = function () {};
      module.exports = new Dispatcher();`,
  },
  // A Discord module that subscribes while it initialises (a finder may load it during a plugin's start).
  {
    id: 211,
    code: `require(210).subscribe("VD_EVT", function () { __test.discordHeard = (__test.discordHeard || 0) + 1; });
      module.exports = { vdOwnSub: true };`,
  },
  {
    id: 221,
    code: `module.exports = { VdRow: function VdRow(props) { return __test.React.createElement("Text", null, "row " + props.n); } };`,
  },
];

function manifestFor(code, name) {
  return { name: name, description: "Fixture", authors: [{ name: "Tess", id: "1" }], main: "index.js", hash: sha(code) };
}

function fetchFrom(served) {
  return (url) => {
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

/** Installs our fixture code as a Vendetta plugin; returns its file name and text. */
async function install(code, name = "Fixture", slug = "fixture") {
  const base = "https://plugins.example.org/vd/" + slug + "/";
  const manifest = manifestFor(code, name);
  const w = createWorld().loadCore();
  w.boot({ extraModules: MODULES });
  await w.settle();
  w.context.fetch = fetchFrom({ [base + "manifest.json"]: JSON.stringify(manifest), [base + "index.js"]: code });
  let error;
  w.fushicho.plugins.installVendetta(base).then(() => {}, (e) => { error = e; });
  await pump(w);
  if (error) throw error;
  const file = Object.keys(w.T.fs).find((k) => k.startsWith("plugins/vd-" + slug));
  return { file, text: w.T.fs[file] };
}

/** A new Discord start with these plugin files and files in the home folder. */
async function startWith(files, fs = {}, options = {}) {
  const w = createWorld(options.native ? { native: options.native } : {}).loadCore();
  Object.assign(w.T.fs, fs);
  if (options.before) options.before(w);
  for (const [name, text] of Object.entries(files)) w.run(text, name);
  w.boot({ extraModules: options.modules || MODULES });
  await pump(w);
  return w;
}

const vd = (w) => Array.from(w.fushicho.plugins.list()).filter((p) => p.kind === "vendetta");
const one = (w) => vd(w)[0];
const guardFile = (w) => (w.T.fs[GUARD_FILE] ? JSON.parse(w.T.fs[GUARD_FILE]) : null);
const countLogs = (w, re) => w.logs().filter((t) => re.test(t)).length;
/** The files a crashed start leaves for the next one, with its config as the loader would pass it. */
function afterCrash(w) {
  const fs = { ...w.T.fs };
  const config = w.savedConfig() || DEFAULT_NATIVE.config;
  return { fs, native: { ...DEFAULT_NATIVE, config } };
}

// ---------------------------------------------------------------- callbacks

const CALC = `(function (metro, patcher) {
  var m = metro.findByProps("vdCalc");
  return { onLoad: function () {
    patcher.before("add", m, function (args) { args[0] = 1000; throw new Error("before boom"); });
    patcher.after("mul", m, function () { throw new Error("after boom"); });
    patcher.instead("sub", m, function () { throw new Error("instead boom"); });
    patcher.instead("div", m, function (args, orig) { orig.apply(this, args); throw new Error("late boom"); });
    patcher.instead("fail", m, function (args, orig) { return orig.apply(this, args); });
  } };
})(vendetta.metro, vendetta.patcher)`;

test("a failing callback never breaks Discord's call: before, after and instead fall back; logged once per patch", async () => {
  const { file, text } = await install(CALC, "Calc");
  const w = await startWith({ [file]: text });
  assert.equal(one(w).running, true, one(w).error);
  const m = w.run(`__r(220)`);
  assert.equal(m.add(1, 2), 3, "before: the original ran with the arguments as they were");
  assert.equal(m.mul(2, 3), 6, "after: the original result");
  w.T.subCalls = 0;
  assert.equal(m.sub(5, 1), 4, "instead: the original ran");
  assert.equal(w.T.subCalls, 1);
  w.T.divCalls = 0;
  assert.equal(m.div(6, 2), 3, "instead that already called the original: its result, not a second call");
  assert.equal(w.T.divCalls, 1);
  assert.throws(() => m.fail(), /discord's own error/, "Discord's own error still reaches the caller");
  assert.ok(w.hasLog(/vendetta plugin Calc: its before callback on add failed/));
  assert.ok(w.hasLog(/its instead callback on div failed/));
  const h = w.fushicho.vendetta.health(one(w).id);
  assert.equal(h.errors, 4);
  assert.equal(h.patches, 5);
  assert.equal(one(w).hookErrors, 4, "counted on its row");
  assert.equal(one(w).running, true, "4 failures: still running");

  // A fifth failure within a minute, with several distinct patches failing, stops it and turns it off.
  assert.equal(m.add(1, 2), 3);
  assert.equal(countLogs(w, /before callback on add failed/), 1, "logged once per patch");
  await pump(w, 2);
  const info = one(w);
  assert.equal(info.running, false);
  assert.equal(info.enabled, false, "turned off");
  assert.match(info.error, /Turned off: 4 of its patches failed 5 times within 60 s \(last: before boom\)/);
  assert.equal(m.sub(5, 1), 4);
  assert.equal(w.T.subCalls, 2, "its patches are gone");
  assert.equal(w.fushicho.ready, true);
});

test("one patch that keeps failing is undone on its own; the plugin and its other patches keep running", async () => {
  const code = `(function (metro, patcher) {
    var calc = metro.findByProps("vdCalc");
    return { onLoad: function () {
      patcher.after("add", calc, function () { throw new Error("add boom"); });
      patcher.after("mul", calc, function (a, r) { return r * 10; });
    } };
  })(vendetta.metro, vendetta.patcher)`;
  const { file, text } = await install(code, "OneBad", "onebad");
  const w = await startWith({ [file]: text });
  const m = w.run(`__r(220)`);
  for (let i = 0; i < 4; i++) assert.equal(m.add(1, 2), 3);
  assert.equal(w.fushicho.vendetta.health(one(w).id).patches, 2);
  assert.equal(m.add(1, 2), 3, "the fifth failure: Discord's result");
  await pump(w, 2);
  assert.equal(one(w).running, true, "still running");
  assert.equal(one(w).enabled, true);
  const h = w.fushicho.vendetta.health(one(w).id);
  assert.equal(h.patches, 1, "only the failing patch is gone");
  assert.deepEqual(plain(h.undone), ["after callback on add"]);
  assert.ok(w.hasLog(/vendetta plugin OneBad: its after callback on add failed 5 times within 60 s; Fushicho undid that patch .*the plugin keeps running \(1 of 3 patches undone/));
  // the undone patch no longer runs (no new errors); the other one still works
  for (let i = 0; i < 10; i++) assert.equal(m.add(1, 2), 3);
  assert.equal(w.fushicho.vendetta.health(one(w).id).errors, 5);
  assert.equal(m.mul(2, 3), 60);
  // the page's row and the boot line say so
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const page = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + one(w).id } } }), w.T);
  assert.ok(labelsOf(page.tree).some((l) => /1 patch · 5 errors .* · Undid 1 patch that kept failing \(after callback on add\)$/.test(l)), labelsOf(page.tree).join(" | "));
  w.tick(10000);
  await w.settle();
  assert.ok(w.hasLog(/vendetta plugins: OneBad: running, started in \d+ ms, 1 patch, 5 errors, 1 failing patch undone/));
  // and the stop line
  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  assert.ok(w.hasLog(/OneBad stopped after \d+ s; Fushicho undid what it left: 1 patch; 5 callback errors this run .*; 1 patch undone earlier after repeated failures \(after callback on add\)/));
});

test("three patches that each keep failing turn the plugin off", async () => {
  const code = `(function (metro, patcher) {
    var calc = metro.findByProps("vdCalc");
    return { onLoad: function () {
      ["add", "mul", "sub"].forEach(function (k) { patcher.after(k, calc, function () { throw new Error(k + " boom"); }); });
    } };
  })(vendetta.metro, vendetta.patcher)`;
  const { file, text } = await install(code, "ThreeBad", "threebad");
  // spread out so no minute holds failures of three patches: only each patch's own count matters
  const w = await startWith({ [file]: text }, {}, { before: (w0) => w0.run(`globalThis.nativePerformanceNow = function () { return __test.now; };`) });
  const m = w.run(`__r(220)`);
  for (const k of ["add", "mul"]) {
    for (let i = 0; i < 5; i++) m[k](4, 2);
    w.tick(61000);
    await w.settle();
  }
  assert.equal(one(w).running, true);
  assert.deepEqual(plain(w.fushicho.vendetta.health(one(w).id).undone), ["after callback on add", "after callback on mul"]);
  for (let i = 0; i < 5; i++) m.sub(4, 2);
  await pump(w, 2);
  assert.equal(one(w).running, false);
  assert.equal(one(w).enabled, false);
  assert.match(one(w).error, /Turned off: 3 of its patches kept failing and were undone \(last: sub boom\)/);
});

test("a timer that keeps failing still turns the plugin off after 5 failures", async () => {
  const code = `({ onLoad: function () { setInterval(function () { throw new Error("tick boom"); }, 100); } })`;
  const { file, text } = await install(code, "BadTimer", "badtimer");
  const w = await startWith({ [file]: text });
  await pump(w, 8, 100);
  assert.equal(one(w).running, false);
  assert.match(one(w).error, /Turned off: its code failed 5 times within 60 s \(last: tick boom\)/);
});

test("failures spread out over more than a minute don't stop the plugin", async () => {
  const code = `({ onLoad: function () { vendetta.patcher.after("vdGreet", vendetta.metro.findByProps("vdGreet"), function () { throw new Error("now and then"); }); } })`;
  const { file, text } = await install(code, "Flaky", "flaky");
  // The guard's clock follows the test's fake time.
  const w = await startWith({ [file]: text }, {}, { before: (w0) => w0.run(`globalThis.nativePerformanceNow = function () { return __test.now; };`) });
  const greet = w.run(`__r(200)`);
  for (let i = 0; i < 8; i++) {
    assert.equal(greet.vdGreet("x"), "hi x");
    w.tick(20000);
    await w.settle();
  }
  assert.equal(one(w).running, true);
  assert.equal(w.fushicho.vendetta.health(one(w).id).errors, 8);
});

test("render safety: a throwing callback on a component renders Discord's output; a throwing settings page shows its error", async () => {
  const code = `({
    onLoad: function () {
      var m = vendetta.metro.findByProps("VdRow");
      vendetta.patcher.after("VdRow", m, function (args, ret) { React.useState(0); throw new Error("render boom"); });
    },
    settings: function () { throw new Error("settings boom"); },
  })`;
  const { file, text } = await install(code, "Render", "render");
  const w = await startWith({ [file]: text });
  const m = w.run(`__r(221)`);
  const tree = mount(w.T.React.createElement(m.VdRow, { n: 1 }), w.T).tree;
  assert.deepEqual(textsOf(tree), ["row 1"]);
  assert.ok(w.hasLog(/vendetta plugin Render: its after callback on VdRow failed/));
  // its settings page renders the error instead of breaking the screen
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const page = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + one(w).id } } }), w.T);
  assert.ok(textsOf(page.tree).concat(labelsOf(page.tree)).some((t) => /settings boom/.test(t)), textsOf(page.tree).join(" | "));
});

test("a thrown promise (Suspense) is passed over without counting as a failure", async () => {
  const code = `({ onLoad: function () { vendetta.patcher.after("vdGreet", vendetta.metro.findByProps("vdGreet"), function () { throw Promise.resolve(); }); } })`;
  const { file, text } = await install(code, "Suspends", "susp");
  const w = await startWith({ [file]: text });
  assert.equal(w.run(`__r(200)`).vdGreet("x"), "hi x");
  assert.equal(w.fushicho.vendetta.health(one(w).id).errors, 0);
});

// ---------------------------------------------------------------- lifecycle

test("top-level throw: patches made before it are undone and the reason is shown", async () => {
  const code = `(function () {
    vendetta.patcher.instead("vdGreet", vendetta.metro.findByProps("vdGreet"), function () { return "stuck"; });
    throw new Error("top level");
  })()`;
  const { file, text } = await install(code, "Top", "top");
  const w = await startWith({ [file]: text });
  assert.match(one(w).error, /the plugin's code failed to run: top level/);
  assert.equal(w.run(`__r(200)`).vdGreet("a"), "hi a");
  assert.equal(guardFile(w).pending[one(w).id], undefined, "a contained failure is no crash");
});

test("async onLoad that rejects: its onUnload runs, patches and subscriptions are undone", async () => {
  const code = `({
    onLoad: function () {
      vendetta.patcher.instead("vdGreet", vendetta.metro.findByProps("vdGreet"), function () { return "stuck"; });
      vendetta.metro.common.FluxDispatcher.subscribe("VD_EVT", function () { __test.pluginHeard = (__test.pluginHeard || 0) + 1; });
      return Promise.reject(new Error("async boom"));
    },
    onUnload: function () { __test.unloaded = true; },
  })`;
  const { file, text } = await install(code, "Rejects", "rejects");
  const w = await startWith({ [file]: text });
  assert.match(one(w).error, /onLoad failed: async boom/);
  assert.equal(w.T.unloaded, true);
  assert.equal(w.run(`__r(200)`).vdGreet("a"), "hi a");
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.pluginHeard, undefined, "its subscription was removed");
});

test("async onLoad that never settles: after the time limit it counts as started; a late rejection stops it", async () => {
  const code = `({ onLoad: function () {
    vendetta.patcher.instead("vdGreet", vendetta.metro.findByProps("vdGreet"), function () { return "patched"; });
    return new Promise(function (res, rej) { globalThis.__failLate = rej; });
  } })`;
  const { file, text } = await install(code, "Slow", "slow");
  const w = await startWith({ [file]: text });
  assert.equal(w.fushicho.vendetta.health(one(w).id).state, "starting");
  w.tick(15000);
  await w.settle();
  assert.ok(w.hasLog(/its onLoad hasn't finished after 15 s; Fushicho stops waiting for it/));
  const h = w.fushicho.vendetta.health(one(w).id);
  assert.equal(h.state, "running");
  assert.equal(typeof h.startMs, "number");
  assert.equal(one(w).running, true);
  w.tick(10000);
  await w.settle();
  assert.equal(w.T.bootOk, 1, "boot.ok was not held back beyond the limit");
  w.context.__failLate(new Error("too late"));
  await pump(w, 2);
  assert.equal(one(w).running, false);
  assert.match(one(w).error, /onLoad failed after Fushicho stopped waiting for it: too late/);
  assert.equal(w.run(`__r(200)`).vdGreet("a"), "hi a");
});

test("onUnload that throws: everything is undone anyway and the reason is shown on its page", async () => {
  const code = `({
    onLoad: function () { vendetta.patcher.instead("vdGreet", vendetta.metro.findByProps("vdGreet"), function () { return "patched"; }); },
    onUnload: function () { throw new Error("unload boom"); },
  })`;
  const { file, text } = await install(code, "BadStop", "badstop");
  const w = await startWith({ [file]: text });
  assert.equal(w.run(`__r(200)`).vdGreet("a"), "patched");
  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  assert.equal(w.run(`__r(200)`).vdGreet("a"), "hi a");
  assert.match(one(w).error, /its onUnload failed \(Fushicho undid its patches anyway\): unload boom/);
  assert.ok(w.hasLog(/BadStop stopped after \d+ s; Fushicho undid what it left: 1 patch/));
  // turning it on again clears the message
  w.fushicho.plugins.setEnabled(one(w).id, true);
  await pump(w);
  assert.equal(one(w).error, null);
  assert.equal(one(w).running, true);
});

// ---------------------------------------------------------------- leaks

const LEAKY = `({
  onLoad: function () {
    var F = vendetta.metro.common.FluxDispatcher;
    globalThis.__sameFlux = F === __test.flux;
    F.subscribe("VD_EVT", function () { __test.pluginHeard = (__test.pluginHeard || 0) + 1; });
    F.subscribe("VD_BAD", function () { throw new Error("flux boom"); });
    F.addInterceptor(function (a) { __test.intercepted = (__test.intercepted || 0) + 1; return false; });
    vendetta.patcher.before("dispatch", F, function (args) { __test.dispatchSeen = (__test.dispatchSeen || 0) + 1; });
    vendetta.metro.findByProps("vdOwnSub");
    setInterval(function () { __test.ticks = (__test.ticks || 0) + 1; }, 1000);
    setTimeout(function () { __test.late = true; }, 30000);
    setTimeout(function () { throw new Error("timer boom"); }, 10);
    globalThis.vdExisting = "mine";
  },
})`;

test("leaks: Flux subscriptions and interceptors, timers and replaced globals are undone when the plugin stops", async () => {
  const { file, text } = await install(LEAKY, "Leaky", "leaky");
  const w = await startWith({ [file]: text }, {}, {
    before: (w0) => w0.run(`globalThis.vdExisting = "orig";`),
  });
  // the plugin got Discord's real dispatcher: identity and patches hold
  w.T.flux = w.run(`__r(210)`);
  assert.equal(one(w).running, true, one(w).error);
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.pluginHeard, 1);
  assert.equal(w.T.discordHeard, 1, "Discord's own subscription, made while a finder loaded its module");
  assert.equal(w.T.dispatchSeen, 1, "a patch on dispatch reaches Discord's own object");
  assert.equal(w.T.intercepted, 1);
  assert.equal(w.context.vdExisting, "mine");
  w.tick(2500);
  await w.settle();
  assert.equal(w.T.ticks, 2);
  assert.ok(w.hasLog(/vendetta plugin Leaky: its timer failed/), "a throwing timer is contained");
  w.run(`__r(210).dispatch({ type: "VD_BAD" })`);
  assert.ok(w.hasLog(/vendetta plugin Leaky: its Flux handler for VD_BAD failed/), "a throwing Flux handler is contained");

  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.pluginHeard, 1, "its subscription was removed");
  assert.equal(w.T.discordHeard, 2, "Discord's own subscription stays");
  assert.equal(w.T.dispatchSeen, 2, "its patch on dispatch is gone (2 dispatches before the stop)");
  assert.equal(w.T.intercepted, 2, "its interceptor was removed");
  w.tick(40000);
  await w.settle();
  assert.equal(w.T.ticks, 2, "its interval was cleared");
  assert.equal(w.T.late, undefined, "its timeout was cleared");
  assert.equal(w.context.vdExisting, "orig", "the global it replaced is put back");
  assert.ok(w.hasLog(/Leaky stopped after \d+ s; Fushicho undid what it left: 1 patch, 3 Flux subscriptions, 2 timers, 1 global; 2 callback errors/),
    w.logs().filter((l) => /Leaky stopped/.test(l)).join("\n"));
});

test("a plugin that sets timers after it stopped (a polling loop waiting on a request) doesn't keep running", async () => {
  const code = `({
    onLoad: function () {
      function poll() {
        __test.polls = (__test.polls || 0) + 1;
        return new Promise(function (resolve) { __test.answer = resolve; }).then(function () {
          setTimeout(poll, 1000);
          setInterval(function () { __test.lateTicks = (__test.lateTicks || 0) + 1; }, 1000);
        });
      }
      poll();
    },
  })`;
  const { file, text } = await install(code, "Poller", "poller");
  const w = await startWith({ [file]: text });
  assert.equal(one(w).running, true, one(w).error);
  assert.equal(w.T.polls, 1);
  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  w.T.answer(); // the request it was waiting for ends after the stop
  await w.settle();
  w.tick(5000);
  await w.settle();
  assert.equal(w.T.polls, 1, "its loop ended with it");
  assert.equal(w.T.lateTicks, undefined, "no interval either");
  // Turned on again, one loop runs, not two.
  w.fushicho.plugins.setEnabled(one(w).id, true);
  await pump(w);
  assert.equal(w.T.polls, 2);
  w.T.answer();
  await w.settle();
  w.tick(1000);
  await w.settle();
  assert.equal(w.T.polls, 3);
});

test("a FluxDispatcher Discord starts only after the plugin started is still followed", async () => {
  const dispatcher = MODULES.find((m) => m.id === 210);
  const modules = MODULES.filter((m) => m.id !== 210 && m.id !== 211).concat([{ id: 900, code: dispatcher.code }]);
  // Finders don't start modules here, so the dispatcher isn't there when the plugin starts.
  const config = { ...DEFAULT_NATIVE.config, plugins: { disabled: [], settings: { _vendetta: { forceModuleLoading: false } } } };
  const code = `({ onLoad: function () {
    setTimeout(function () {
      vendetta.metro.findByProps("dispatch", "subscribe").subscribe("VD_EVT", function () { __test.lateHeard = (__test.lateHeard || 0) + 1; });
    }, 1000);
  } })`;
  const { file, text } = await install(code, "Late", "late");
  const w = await startWith({ [file]: text }, {}, { modules, native: { ...DEFAULT_NATIVE, config } });
  assert.equal(one(w).running, true, one(w).error);
  assert.ok(w.hasLog(/FluxDispatcher not started yet; Flux subscriptions are followed once it is/));
  w.run(`__r(900)`); // Discord starts it
  w.tick(1000);
  await w.settle();
  w.run(`__r(900).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.lateHeard, 1);
  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  w.run(`__r(900).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.lateHeard, 1, "its subscription was removed");
});

test("a plugin that unsubscribes itself with its own handler leaves nothing to clean up", async () => {
  const code = `(function () {
    var F = vendetta.metro.common.FluxDispatcher;
    var h = function () { __test.tidyHeard = (__test.tidyHeard || 0) + 1; };
    return { onLoad: function () { F.subscribe("VD_EVT", h); }, onUnload: function () { F.unsubscribe("VD_EVT", h); } };
  })()`;
  const { file, text } = await install(code, "Tidy", "tidy");
  const w = await startWith({ [file]: text });
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.tidyHeard, 1);
  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.tidyHeard, 1, "its own unsubscribe worked");
  assert.ok(w.hasLog(/vendetta plugin Tidy stopped after \d+ s$/), w.logs().filter((l) => /Tidy stopped/.test(l)).join("\n"));
});

test("a handler subscribed twice is held once, as Discord's dispatcher does, and one unsubscribe removes it", async () => {
  const code = `(function () {
    var F = vendetta.metro.common.FluxDispatcher;
    var h = function () { __test.twiceHeard = (__test.twiceHeard || 0) + 1; };
    globalThis.__twiceUnsub = function () { F.unsubscribe("VD_EVT", h); };
    return { onLoad: function () { F.subscribe("VD_EVT", h); F.subscribe("VD_EVT", h); } };
  })()`;
  const { file, text } = await install(code, "Twice", "twice");
  const w = await startWith({ [file]: text });
  assert.equal(one(w).running, true, one(w).error);
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.twiceHeard, 1, "called once per event");
  w.run(`__twiceUnsub()`);
  w.run(`__r(210).dispatch({ type: "VD_EVT" })`);
  assert.equal(w.T.twiceHeard, 1, "one unsubscribe removed it");
  w.fushicho.plugins.setEnabled(one(w).id, false);
  await pump(w, 2);
  assert.ok(w.hasLog(/vendetta plugin Twice stopped after \d+ s$/), w.logs().filter((l) => /Twice stopped/.test(l)).join("\n"));
});

test("a file written before the timer parameters existed still runs (its timers just aren't tracked)", async () => {
  const code = `({ onLoad: function () { globalThis.__oldRan = typeof setTimeout; } })`;
  const { file, text } = await install(code, "Old", "old");
  const old = text.replace(/function \(vendetta, setTimeout, setInterval, clearTimeout, clearInterval\)/, "function (vendetta)");
  assert.notEqual(old, text);
  const w = await startWith({ [file]: old });
  assert.equal(one(w).running, true, one(w).error);
  assert.equal(w.context.__oldRan, "function");
});

// ---------------------------------------------------------------- crash-loop protection

const PLAIN = `({ onLoad: function () { globalThis.__guardAtLoad = (globalThis.__guardAtLoad || []).concat([__test.fs["vendetta/start-guard.json"]]); } })`;

test("crash protection: the plugin is written down before its code runs; Discord dying just after its start turns it off", async () => {
  const { file, text } = await install(PLAIN, "Crashy", "crashy");
  const w1 = await startWith({ [file]: text });
  const id = one(w1).id;
  const seen = JSON.parse(w1.context.__guardAtLoad[0]);
  assert.equal(seen.pending[id].phase, "running", "on disk before its code ran");
  assert.equal(guardFile(w1).pending[id].phase, "after");

  // Discord dies now (within the few seconds after the start): the next start skips it.
  const crash = afterCrash(w1);
  const w2 = await startWith({ [file]: text }, crash.fs, { native: crash.native });
  let info = one(w2);
  assert.equal(info.running, false);
  assert.equal(info.enabled, false);
  assert.match(info.error, /Turned off after a crash: Discord closed just after Crashy was starting/);
  assert.equal(w2.context.__guardAtLoad, undefined, "its code didn't run");
  assert.ok(w2.hasLog(/Discord closed within 8 s after Crashy \(vd\.crashy-[0-9a-f]+\) was starting, so it is turned off after a crash/));

  // The next start keeps it off and still says why.
  const later = afterCrash(w2);
  // Turning it on in this same session tries again at once.
  w2.fushicho.plugins.setEnabled(id, true);
  await pump(w2);
  assert.equal(one(w2).running, true, one(w2).error);
  assert.equal(w2.context.__guardAtLoad.length, 1, "its code ran");
  const w3 = await startWith({ [file]: text }, later.fs, { native: later.native });
  info = one(w3);
  assert.equal(info.enabled, false);
  assert.match(info.error, /Turned off after a crash/);
  // Turning it on tries again and clears the note.
  w3.fushicho.plugins.setEnabled(id, true);
  await pump(w3);
  assert.equal(one(w3).running, true);
  assert.equal(one(w3).error, null);
  w3.tick(9000);
  await w3.settle();
  assert.deepEqual(guardFile(w3), { pending: {}, strikes: {}, off: {} });
});

test("crash protection: Discord dying while onLoad still runs turns that plugin off; a clean start counts nothing", async () => {
  const slow = `({ onLoad: function () { return new Promise(function () {}); } })`;
  const a = await install(slow, "Hangs", "hangs");
  const b = await install(PLAIN, "Fine", "fine");
  const w1 = await startWith({ [a.file]: a.text, [b.file]: b.text });
  const ids = Object.fromEntries(vd(w1).map((p) => [p.name, p.id]));
  // Plugins' code runs one at a time: Fine saw Hangs still running and itself running.
  const seenByFine = JSON.parse(w1.context.__guardAtLoad[0]);
  assert.deepEqual(Object.keys(seenByFine.pending).sort(), [ids.Hangs, ids.Fine].sort());
  assert.equal(seenByFine.pending[ids.Hangs].phase, "running");
  const crash = afterCrash(w1);
  const w2 = await startWith({ [a.file]: a.text, [b.file]: b.text }, crash.fs, { native: crash.native });
  const byName = Object.fromEntries(vd(w2).map((p) => [p.name, p]));
  assert.equal(byName.Hangs.enabled, false, "the one still running is blamed");
  assert.match(byName.Hangs.error, /Discord closed while Hangs was starting/);
  assert.equal(byName.Fine.running, true, "the one that had finished is not");

  // A clean start: after the few seconds nothing is left written down.
  w2.tick(25000);
  await w2.settle();
  assert.deepEqual(guardFile(w2).pending, {});
});

test("crash protection: with several plugins just started, each gets a strike; two crashes in a row turn them off", async () => {
  const a = await install(PLAIN, "One", "one");
  const b = await install(PLAIN, "Two", "two");
  const files = { [a.file]: a.text, [b.file]: b.text };
  const w1 = await startWith(files);
  let crash = afterCrash(w1);
  const w2 = await startWith(files, crash.fs, { native: crash.native });
  assert.deepEqual(plain(vd(w2).map((p) => p.running)), [true, true], "one strike each: both start");
  assert.ok(w2.hasLog(/gets a strike \(1 of 2\)/));
  crash = afterCrash(w2);
  const w3 = await startWith(files, crash.fs, { native: crash.native });
  assert.deepEqual(plain(vd(w3).map((p) => [p.enabled, p.running])), [[false, false], [false, false]]);
  // A clean start clears strikes.
  const w4 = await startWith(files, w2.T.fs, { native: crash.native });
  w4.tick(9000);
  await w4.settle();
  assert.deepEqual(guardFile(w4).strikes, {});
});

test("crash protection: Reload Discord, or leaving Discord, just after a start is no crash", async () => {
  const { file, text } = await install(PLAIN, "Innocent", "innocent");
  for (const leave of [
    async (w) => { w.fushicho.app.reload(); await pump(w); },
    async (w) => { w.T.appStateHandlers.forEach(([, fn]) => fn("background")); await w.settle(); },
  ]) {
    const w1 = await startWith({ [file]: text });
    assert.equal(guardFile(w1).pending[one(w1).id].phase, "after");
    await leave(w1);
    assert.deepEqual(guardFile(w1).pending, {});
    const next = afterCrash(w1);
    const w2 = await startWith({ [file]: text }, next.fs, { native: next.native });
    assert.equal(one(w2).running, true, one(w2).error);
  }
  // A plugin that closes Discord with its own start is still caught.
  const hangs = await install(`({ onLoad: function () { return new Promise(function () {}); } })`, "Loops", "loops");
  const w = await startWith({ [hangs.file]: hangs.text });
  w.fushicho.app.reload();
  await pump(w);
  const next = afterCrash(w);
  const w3 = await startWith({ [hangs.file]: hangs.text }, next.fs, { native: next.native });
  assert.equal(one(w3).enabled, false);
});

test("crash protection: back in Discord within the first seconds, a crash there is still noticed", async () => {
  const { file, text } = await install(PLAIN, "Late crasher", "late-crasher");
  const id = (w) => one(w).id;
  const state = async (w, s) => { w.T.appStateHandlers.forEach(([, fn]) => fn(s)); await w.settle(); };
  const w1 = await startWith({ [file]: text });
  // For example a question for a permission, which covers Discord for a moment.
  await state(w1, "background");
  assert.deepEqual(guardFile(w1).pending, {});
  await state(w1, "active");
  assert.equal(guardFile(w1).pending[id(w1)].phase, "after", "watched again");
  const next = afterCrash(w1);
  const w2 = await startWith({ [file]: text }, next.fs, { native: next.native });
  assert.equal(one(w2).enabled, false);
  // Without a crash it is taken out when its time is over, however often the user looks elsewhere.
  const w3 = await startWith({ [file]: text });
  await state(w3, "background");
  await state(w3, "active");
  await state(w3, "background");
  await state(w3, "active");
  w3.tick(8000);
  await w3.settle();
  assert.deepEqual(guardFile(w3).pending, {});
  await state(w3, "background");
  await state(w3, "active");
  assert.deepEqual(guardFile(w3).pending, {}, "and stays out");
  // One turned off while Discord was away isn't written down again.
  const w4 = await startWith({ [file]: text });
  await state(w4, "background");
  w4.fushicho.plugins.setEnabled(id(w4), false);
  await state(w4, "active");
  assert.deepEqual(guardFile(w4).pending, {});
});

// ---------------------------------------------------------------- health

test("health: a start line with its time and patches, and one line per plugin when boot.ok is sent", async () => {
  const code = `({ onLoad: function () { vendetta.patcher.after("vdGreet", vendetta.metro.findByProps("vdGreet"), function (a, r) { return r + "!"; }); } })`;
  const { file, text } = await install(code, "Healthy", "healthy");
  const w = await startWith({ [file]: text });
  assert.ok(w.hasLog(/vendetta plugin Healthy started in \d+ ms \(1 patch; finders: \d+ finds/));
  w.tick(10000);
  await w.settle();
  assert.ok(w.hasLog(/vendetta plugins: Healthy: running, started in \d+ ms, 1 patch, 0 errors/));
  const h = w.fushicho.vendetta.health(one(w).id);
  assert.equal(h.state, "running");
  assert.equal(h.patches, 1);
  // and on its page
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const page = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + one(w).id } } }), w.T);
  const labels = labelsOf(page.tree);
  assert.ok(labels.includes("This session"), labels.join(" | "));
  assert.ok(labels.some((l) => /^Started in \d+ ms · 1 patch · No errors$/.test(l)), labels.join(" | "));
});

test("the shared vendetta.patcher (no plugin) contains failures too, and never stops anything", async () => {
  const w = createWorld().loadCore();
  w.boot({ extraModules: MODULES });
  await pump(w);
  const p = w.fushicho.vendetta.shared.patcher;
  const obj = w.run(`({ f: function (x) { return x * 2; } })`);
  p.after("f", obj, () => { throw new Error("console boom"); });
  for (let i = 0; i < 10; i++) assert.equal(obj.f(2), 4);
  assert.equal(countLogs(w, /shared vendetta\.patcher failed/), 1);
});

test("a plugin that fails to start is logged with its own call stack, not only Fushicho's", async () => {
  const cases = {
    "its code": `(function () { function brokenHelper() { return undefined.boom; } brokenHelper(); return {}; })()`,
    "onLoad": `(function () { function brokenHelper() { return undefined.boom; } return { onLoad: function () { brokenHelper(); } }; })()`,
    "async onLoad": `(function () { function brokenHelper() { return undefined.boom; } return { onLoad: function () { return Promise.resolve().then(brokenHelper); } }; })()`,
  };
  for (const [where, code] of Object.entries(cases)) {
    const plugin = await installed(code);
    const w = createWorld().loadCore();
    w.run(plugin.text, plugin.file);
    w.boot({});
    await pumpWorld(w);
    const line = w.T.logs.map((l) => l.text).find((t) => /failed to start/.test(t));
    assert.ok(line, where);
    assert.match(line, /failed to start: Error: (the plugin's code failed to run|onLoad failed): /, where);
    assert.match(line, /brokenHelper/, where + ": " + line);
  }
});
