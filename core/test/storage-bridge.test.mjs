import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, DEFAULT_NATIVE } from "./helpers/harness.mjs";

function withPlugin(worldOptions) {
  const w = createWorld(worldOptions).loadCore();
  let api;
  w.fushicho.plugins.register({ id: "store-test", start(a) { api = a; } });
  w.boot();
  return { w, api: () => api };
}

test("storage: per-plugin namespace, debounced single write through the bridge, survives a restart", async () => {
  const { w, api } = withPlugin();
  const s = api().storage;
  s.set("count", 1);
  s.set("count", 2);
  s.set("obj", { a: [1, 2], b: null });
  assert.equal(s.get("count"), 2);
  assert.equal(w.T.bridgeCalls.filter((c) => c.method === "config.set").length, 0, "debounced");
  w.tick(1000);
  await w.settle();
  const writes = w.T.bridgeCalls.filter((c) => c.method === "config.set");
  assert.equal(writes.length, 1);
  const saved = w.savedConfig();
  assert.deepEqual(saved.plugins.settings["store-test"], { count: 2, obj: { a: [1, 2], b: null } });
  // unknown config keys are kept
  assert.equal(saved.devCore, false);

  // next app start: loader passes the saved config back
  const w2 = createWorld({ native: { ...DEFAULT_NATIVE, config: saved } }).loadCore();
  let api2;
  w2.fushicho.plugins.register({ id: "store-test", start(a) { api2 = a; } });
  w2.boot();
  assert.equal(api2.storage.get("count"), 2);
  assert.deepEqual(JSON.parse(JSON.stringify(api2.storage.get("obj"))), { a: [1, 2], b: null });
});

test("storage: get returns copies, remove, keys, set(undefined) removes, bad values throw", () => {
  const { api } = withPlugin();
  const s = api().storage;
  s.set("o", { n: 1 });
  s.get("o").n = 99;
  assert.equal(s.get("o").n, 1, "mutating a returned value doesn't change storage");
  s.set("x", "y");
  assert.deepEqual([...s.keys()].sort(), ["o", "x"]);
  s.set("x", undefined);
  assert.equal(s.get("x"), undefined);
  s.remove("o");
  s.remove("never-there");
  assert.deepEqual([...s.keys()], []);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => s.set("c", cyclic), /not JSON-compatible/);
  assert.throws(() => s.set("f", () => 1), /not JSON-compatible/);
  assert.throws(() => s.set("", 1), /non-empty string/);
  assert.throws(() => s.get(5), /non-empty string/);
});

test("storage: plugins don't see each other's keys; global storage is separate", () => {
  const w = createWorld().loadCore();
  const apis = {};
  for (const id of ["a", "b"]) w.fushicho.plugins.register({ id, start(x) { apis[id] = x; } });
  w.boot();
  apis.a.storage.set("k", "from a");
  assert.equal(apis.b.storage.get("k"), undefined);
  w.fushicho.storage.set("k", "global");
  assert.equal(apis.a.storage.get("k"), "from a");
  assert.equal(w.fushicho.storage.get("k"), "global");
});

test("storage works in memory when the bridge is missing, and says so once", async () => {
  const native = { ...DEFAULT_NATIVE };
  delete native.bridge;
  const { w, api } = withPlugin({ native });
  const s = api().storage;
  s.set("a", 1);
  w.tick(1000);
  await w.settle();
  s.set("a", 2);
  w.tick(1000);
  await w.settle();
  assert.equal(s.get("a"), 2);
  const warnings = w.logs(2).filter((t) => /config was not saved/.test(t));
  assert.equal(warnings.length, 1, warnings.join("\n"));
  assert.match(warnings[0], /bridge unavailable/);
  assert.equal(await s.flush(), false);
});

test("config save failure (loader error) is reported and retried on flush", async () => {
  const { w, api } = withPlugin({ options: { bridgeMode: "fail-config" } });
  api().storage.set("a", 1);
  w.tick(1000);
  await w.settle();
  assert.ok(w.hasLog(/config was not saved.*disk full/, 2));
  w.T.options.bridgeMode = "ok";
  assert.equal(await api().storage.flush(), true);
  assert.equal(w.savedConfig().plugins.settings["store-test"].a, 1);
});

test("malformed config from the loader falls back to defaults without crashing", () => {
  for (const config of [null, "nope", 5, [], { tweaks: "x", plugins: { disabled: "y", settings: [] } }, { plugins: { disabled: [1, "a", "a"], settings: { p: 3 } } }]) {
    const w = createWorld({ native: { ...DEFAULT_NATIVE, config } }).loadCore().boot();
    assert.equal(w.fushicho.ready, true);
    assert.ok(Array.isArray(w.fushicho.tweaks.list()));
  }
});

test("bridge: calls go through FileReaderModule.readAsDataURL with a fushicho payload", async () => {
  const w = createWorld().loadCore().boot();
  assert.equal(w.fushicho.bridge.available, true);
  assert.deepEqual(JSON.parse(JSON.stringify(await w.fushicho.bridge.call("bridge.info"))), { version: 1, loaderVersion: "0.1.0" });
  assert.equal(await w.fushicho.bridge.call("fs.write", "notes/a.txt", "hi"), true);
  assert.equal(await w.fushicho.bridge.call("fs.read", "notes/a.txt"), "hi");
  assert.equal(await w.fushicho.bridge.call("fs.read", "missing.txt"), null);
  await assert.rejects(w.fushicho.bridge.call("fs.read", "../etc/passwd"), /invalid path/);
  await assert.rejects(w.fushicho.bridge.call("no.such.method"), /unknown method/);
  await assert.rejects(w.fushicho.bridge.call(""), /needs a method name/);
  const cyclic = {};
  cyclic.self = cyclic;
  await assert.rejects(w.fushicho.bridge.call("config.set", cyclic), /not JSON-compatible/);
});

for (const location of ["proxy", "turbo"]) {
  test("bridge finds FileReaderModule via " + location, async () => {
    const w = createWorld({ options: { nativeModuleLocation: location } }).loadCore().boot();
    assert.equal(await w.fushicho.bridge.call("fs.exists", "x"), false);
  });
}

test("bridge errors are clear: no payload, wrong version, unhooked, throwing, timeout", async () => {
  const noPayload = createWorld({ native: null }).loadCore().boot();
  await assert.rejects(noPayload.fushicho.bridge.call("bridge.info"), /native payload .* missing/);
  assert.equal(noPayload.fushicho.bridge.available, false);

  const wrongVersion = createWorld({ native: { ...DEFAULT_NATIVE, bridge: { version: 2 } } }).loadCore().boot();
  await assert.rejects(wrongVersion.fushicho.bridge.call("bridge.info"), /bridge version 2/);

  const unhooked = createWorld({ options: { bridgeMode: "unhooked" } }).loadCore().boot();
  await assert.rejects(unhooked.fushicho.bridge.call("bridge.info"), /did not answer/);

  const throwing = createWorld({ options: { bridgeMode: "throws" } }).loadCore().boot();
  await assert.rejects(throwing.fushicho.bridge.call("bridge.info"), /native module exploded/);

  const hang = createWorld({ options: { bridgeMode: "hang" } }).loadCore().boot();
  const p = hang.fushicho.bridge.call("bridge.info");
  hang.tick(16000);
  await assert.rejects(p, /timed out/);

  const missing = createWorld({ options: { nativeModuleLocation: "nowhere" } }).loadCore().boot();
  await assert.rejects(missing.fushicho.bridge.call("bridge.info"), /FileReaderModule native module was not found/);
});

test("storage: inherited names never leak; '__proto__' is stored as a plain key", async () => {
  const w = createWorld().loadCore();
  const apis = {};
  for (const id of ["constructor", "toString", "hasOwnProperty"]) w.fushicho.plugins.register({ id, start(x) { apis[id] = x; } });
  w.boot();
  const s = apis.constructor.storage;
  assert.equal(s.get("name"), undefined, "no Object.name through the 'constructor' namespace");
  assert.deepEqual([...s.keys()], []);
  assert.equal(apis.toString.storage.get("call"), undefined);
  assert.equal(w.fushicho.storage.get("constructor"), undefined, "inherited key");
  assert.equal(w.fushicho.storage.get("toString"), undefined);
  s.set("a", 1);
  assert.equal(s.get("a"), 1);
  apis.hasOwnProperty.storage.set("x", 2);
  assert.equal(apis.hasOwnProperty.storage.get("x"), 2);

  const g = w.fushicho.storage;
  g.set("__proto__", { polluted: true });
  assert.deepEqual({ ...g.get("__proto__") }, { polluted: true });
  assert.deepEqual([...g.keys()], ["__proto__"]);
  assert.equal(g.get("polluted"), undefined, "the bag's prototype was not replaced");
  assert.equal({}.polluted, undefined);
  w.tick(1000);
  await w.settle();
  const saved = w.savedConfig();
  assert.deepEqual(saved.plugins.settings.constructor, { a: 1 });
  assert.deepEqual(saved.plugins.settings.hasOwnProperty, { x: 2 });
  assert.ok(Object.prototype.hasOwnProperty.call(saved.plugins.settings._shared, "__proto__"));
  assert.deepEqual({ ...saved.plugins.settings._shared["__proto__"] }, { polluted: true });
  g.remove("__proto__");
  assert.deepEqual([...g.keys()], []);

  // and it survives a restart when the payload keeps it as an own key (JSON.parse
  // does; a "__proto__" key written inside a JS object literal would not)
  const w2 = createWorld({ native: null });
  w2.run(`globalThis.__fushicho_native = JSON.parse(${JSON.stringify(JSON.stringify({ ...DEFAULT_NATIVE, config: saved }))});`);
  w2.loadCore();
  assert.deepEqual({ ...w2.fushicho.storage.get("__proto__") }, { polluted: true });
});

test("a plugin that saves all the time doesn't keep config.json from being written", async () => {
  const { w, api } = withPlugin();
  w.fushicho.plugins.setEnabled("other", false);
  for (let i = 0; i < 25; i++) { // every 200 ms, for 5 s
    api().storage.set("n", i);
    w.tick(200);
    await w.settle(1);
  }
  const saved = w.savedConfig();
  assert.ok(saved, "written while the changes go on");
  assert.deepEqual(saved.plugins.disabled, ["other"], "with what the user changed");
  const writes = w.T.bridgeCalls.filter((c) => c.method === "config.set").length;
  assert.ok(writes >= 2 && writes <= 3, "every 2 s, not on every change: " + writes);
  w.tick(3000);
  await w.settle();
  assert.equal(w.savedConfig().plugins.settings["store-test"].n, 24, "and the last value once it's quiet");
});

test("storing the value that is there already writes nothing", async () => {
  const { w, api } = withPlugin();
  for (const [k, v] of [["on", true], ["n", 3], ["t", "x"], ["none", null]]) {
    for (let i = 0; i < 5; i++) {
      api().storage.set(k, v);
      w.tick(400);
      await w.settle(1);
    }
  }
  assert.equal(w.T.bridgeCalls.filter((c) => c.method === "config.set").length, 4, "one write per real change");
  assert.deepEqual(w.savedConfig().plugins.settings["store-test"], { on: true, n: 3, t: "x", none: null });
});

test("a change is written at once when Discord goes to the background, where timers stop", async () => {
  const { w } = withPlugin();
  assert.equal((w.T.appStateHandlers || []).length, 0, "not listened for at boot");
  w.fushicho.plugins.setEnabled("other", false);
  w.fushicho.plugins.setEnabled("another", false);
  assert.equal(w.T.appStateHandlers.length, 1, "one listener");
  assert.equal(w.savedConfig(), undefined);
  w.T.appStateHandlers[0][1]("background");
  await w.settle(); // no timer runs
  assert.deepEqual(w.savedConfig().plugins.disabled, ["other", "another"]);
});
