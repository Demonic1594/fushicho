import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { IDS } from "./helpers/bundle.mjs";
import { createWorld, DEFAULT_NATIVE, repoRoot } from "./helpers/harness.mjs";

function nativeWith(config, extra = {}) {
  return { ...DEFAULT_NATIVE, ...extra, config: { ...DEFAULT_NATIVE.config, ...config } };
}

test("plugins/hello.js registers, starts after boot and shows a toast", () => {
  const w = createWorld().loadCore().loadPlugin(join(repoRoot, "plugins", "hello.js"));
  const list = w.fushicho.plugins.list();
  assert.deepEqual(Array.from(list).filter((p) => !p.builtIn).map((p) => p.id), ["hello"]);
  assert.equal(list[0].running, false, "not started before Discord booted");
  w.boot();
  assert.equal(w.fushicho.plugins.list()[0].running, true);
  assert.deepEqual([...w.T.toasts], ["Fushicho is running"]);
  assert.ok(w.hasLog(/hello from a plugin; Discord modules seen so far: \d+/));
});

test("scoped api: patches and waits are undone on stop, then redone on start", () => {
  const w = createWorld().loadCore();
  const target = { f: () => "orig" };
  w.context.target = target;
  let waited = 0;
  w.fushicho.plugins.register({
    id: "scoped",
    start(api) {
      api.patcher.instead(target, "f", () => "patched");
      api.metro.waitFor(api.metro.filters.byProps("lazyThing"), () => { waited++; });
      api.onStop(() => { target.stopped = (target.stopped || 0) + 1; });
    },
  });
  w.boot();
  assert.equal(target.f(), "patched");
  assert.equal(w.fushicho.plugins.stop("scoped"), true);
  assert.equal(w.fushicho.plugins.stop("scoped"), false, "already stopped");
  assert.equal(target.f(), "orig");
  assert.equal(target.stopped, 1);
  w.run(`__r(${IDS.lazy})`);
  assert.equal(waited, 0, "pending wait was cancelled");
  assert.equal(w.fushicho.plugins.start("scoped"), true);
  assert.equal(target.f(), "patched");
  assert.equal(waited, 1, "module already loaded: immediate");
});

test("start that throws half way: cleaned up, error recorded, Discord unaffected", () => {
  const w = createWorld().loadCore();
  const target = { f: () => "orig" };
  w.fushicho.plugins.register({
    id: "broken",
    start(api) {
      api.patcher.instead(target, "f", () => "patched");
      throw new Error("start exploded");
    },
  });
  w.boot();
  const info = w.fushicho.plugins.list()[0];
  assert.equal(info.running, false);
  assert.equal(info.error, "start exploded");
  assert.equal(target.f(), "orig", "patch made before the throw was undone");
  assert.ok(w.hasLog(/plugin broken failed to start/, 3));
});

test("async start rejection stops the plugin and undoes its work", async () => {
  const w = createWorld().loadCore();
  const target = { f: () => "orig" };
  w.fushicho.plugins.register({
    id: "async-broken",
    start(api) {
      api.patcher.instead(target, "f", () => "patched");
      return Promise.reject(new Error("later"));
    },
  });
  w.boot();
  await w.settle();
  const info = w.fushicho.plugins.list()[0];
  assert.equal(info.running, false);
  assert.equal(info.error, "later");
  assert.equal(target.f(), "orig");
});

test("stop that throws still undoes patches", () => {
  const w = createWorld().loadCore();
  const target = { f: () => "orig" };
  w.fushicho.plugins.register({
    id: "bad-stop",
    start(api) { api.patcher.instead(target, "f", () => "patched"); },
    stop() { throw new Error("stop exploded"); },
  });
  w.boot();
  w.fushicho.plugins.stop("bad-stop");
  assert.equal(target.f(), "orig");
  assert.ok(w.hasLog(/failed to stop cleanly/));
});

test("duplicate ids keep the first copy; invalid definitions throw", () => {
  const w = createWorld().loadCore();
  const P = w.fushicho.plugins;
  assert.equal(P.register({ id: "dup", start() {} }), true);
  assert.equal(P.register({ id: "dup", name: "second", start() {} }), false);
  assert.deepEqual(Array.from(P.list()).filter((p) => p.id === "dup").map((p) => p.name), ["dup"]);
  assert.throws(() => P.register(null), /needs a plugin object/);
  assert.throws(() => P.register({ id: "", start() {} }), /plugin id/);
  assert.throws(() => P.register({ id: "../evil", start() {} }), /plugin id/);
  assert.throws(() => P.register({ id: "_shared", start() {} }), /plugin id/);
  assert.throws(() => P.register({ id: "nostart" }), /needs a start/);
  assert.throws(() => P.register({ id: "badstop", start() {}, stop: 5 }), /stop must be a function/);
  assert.equal(P.count, 1);
});

test("disabled plugins (from config) don't start; setEnabled persists and starts/stops", async () => {
  const w = createWorld({ native: nativeWith({ plugins: { disabled: ["off"], settings: {} } }) }).loadCore();
  let started = 0;
  w.fushicho.plugins.register({ id: "off", start() { started++; } });
  w.fushicho.plugins.register({ id: "on", start() {} });
  w.boot();
  assert.equal(started, 0);
  const byId = () => Object.fromEntries(w.fushicho.plugins.list().map((p) => [p.id, p]));
  assert.equal(byId().off.enabled, false);
  assert.equal(byId().on.running, true);
  w.fushicho.plugins.setEnabled("off", true);
  assert.equal(started, 1);
  w.fushicho.plugins.setEnabled("on", false);
  assert.equal(byId().on.running, false);
  w.tick(1000); // debounced save
  await w.settle();
  assert.deepEqual(w.savedConfig().plugins.disabled, ["on"]);
  // setEnabled for an unknown (not installed) plugin just records it
  w.fushicho.plugins.setEnabled("not-installed", false);
  w.tick(1000);
  await w.settle();
  assert.deepEqual(w.savedConfig().plugins.disabled, ["on", "not-installed"]);
});

test("plugin registered after boot starts immediately", () => {
  const w = createWorld().loadCore().boot();
  let started = false;
  w.fushicho.plugins.register({ id: "late", start() { started = true; } });
  assert.equal(started, true);
});

test("scoped api object is frozen and mirrors the global API", () => {
  const w = createWorld().loadCore();
  let api;
  w.fushicho.plugins.register({ id: "inspect", start(a) { api = a; } });
  w.boot();
  assert.ok(Object.isFrozen(api));
  assert.equal(api.id, "inspect");
  assert.equal(api.ready, true);
  for (const k of ["log", "metro", "patcher", "plugins", "tweaks", "storage", "bridge", "ui", "app"]) assert.ok(api[k], k);
  assert.equal(typeof api.metro.moduleCount, "number");
  assert.equal(api.plugins.count, 1);
  assert.ok(Object.isFrozen(w.fushicho));
  assert.throws(() => { "use strict"; w.fushicho.version = "x"; });
});

test("a stale api after stop: new patches, waits and stop callbacks are undone at once, with a warning", () => {
  const w = createWorld().loadCore();
  const target = { f: () => "orig" };
  let api;
  w.fushicho.plugins.register({ id: "stale", start(a) { api = a; } });
  w.boot();
  w.fushicho.plugins.stop("stale");
  const unpatch = api.patcher.instead(target, "f", () => "patched");
  assert.equal(target.f(), "orig", "patch through a stopped plugin's api is undone immediately");
  assert.equal(typeof unpatch, "function");
  assert.doesNotThrow(() => unpatch());
  let called = 0;
  const cancel = api.metro.waitFor(api.metro.filters.byProps("lazyThing"), () => { called++; });
  api.metro.onEach(api.metro.filters.byProps("lazyThing"), () => { called++; });
  w.run(`__r(${IDS.lazy})`);
  assert.equal(called, 0, "waits through a stale api never call back");
  assert.doesNotThrow(() => cancel());
  let stopped = 0;
  api.onStop(() => { stopped++; });
  assert.equal(stopped, 1, "a stop callback added after stop runs at once");
  assert.ok(w.hasLog(/plugin stale is stopped: undoing a patch made through its old api/, 2));
  // a restart gets a fresh, working scope
  w.fushicho.plugins.start("stale");
  api.patcher.instead(target, "f", () => "patched");
  assert.equal(target.f(), "patched");
});

test("plugins are not sandboxed: the scoped api has the global bridge and app", () => {
  const w = createWorld().loadCore();
  let api;
  w.fushicho.plugins.register({ id: "full", start(a) { api = a; } });
  w.boot();
  assert.equal(api.bridge, w.fushicho.bridge);
  assert.equal(api.app, w.fushicho.app);
  assert.equal(typeof api.app.info, "function");
});

test("turnOffAll from the native recovery dialog turns off every plugin, late ones too, then clears itself", async () => {
  const w = createWorld({ native: nativeWith({ plugins: { disabled: ["already"], settings: {}, turnOffAll: true } }) }).loadCore();
  let started = 0;
  for (const id of ["a", "b", "already"]) w.fushicho.plugins.register({ id, start() { started++; } });
  w.boot();
  assert.equal(started, 0, "no plugin starts");
  w.fushicho.plugins.register({ id: "late", start() { started++; } });
  assert.equal(started, 0, "a plugin registered later in the same session is turned off too");
  assert.ok(w.hasLog(/recovery: turned off 2 plugin\(s\)/));
  w.tick(1000);
  await w.settle();
  const saved = w.savedConfig().plugins;
  assert.deepEqual(saved.disabled, ["already", "a", "b", "late"]);
  assert.equal("turnOffAll" in saved, false, "the request is used once");
  // Turning one back on works as usual.
  w.fushicho.plugins.setEnabled("a", true);
  assert.equal(started, 1);
});

test("turnOffAll waits for a start that loads plugins: safe mode keeps the request", async () => {
  const w = createWorld({ native: nativeWith({ safeMode: true, plugins: { disabled: [], settings: {}, turnOffAll: true } }) }).loadCore();
  w.boot();
  w.fushicho.app.setSafeMode(false); // leaving safe mode in this session starts no plugin files
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig().plugins.turnOffAll, true);
});

test("a plugin that stops itself in an onEach callback gets no further matches", () => {
  const w = createWorld().loadCore();
  w.boot();
  w.run(`
    [9001, 9002, 9003].forEach(function (id) { __d(function (g, r, d, a, m) { m.exports = { several: id }; }, id, []); __r(id); });
    __test.hits = [];
    fushicho.plugins.register({ id: "p", start: function (api) {
      api.metro.onEach(api.metro.filters.byProps("several"), function (e) { __test.hits.push(e.several); fushicho.plugins.stop("p"); });
    } });
  `);
  assert.deepEqual([...w.T.hits], [9001]);
});
