"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeCore, pluginPath } = require("./harness");

test("hello shows a toast, logs the module count and patches nothing", () => {
  const core = createFakeCore();
  core.loadModule({ a: 1 });
  core.loadModule({ b: 2 });
  core.loadPluginFile(pluginPath("hello.js"));
  core.start("hello");
  assert.deepEqual(core.toasts, ["Fushicho is running"]);
  assert.ok(core.logs.some((l) => l.level === "info" && /seen so far: 2$/.test(l.text)));
  assert.equal(core.counters.patch, 0);
  core.stop("hello");
});

test("hello can be started again after stopping", () => {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("hello.js"));
  core.start("hello");
  core.stop("hello");
  core.start("hello");
  assert.equal(core.toasts.length, 2);
});

test("the test harness api, like the core's, includes bridge and app (plugins are not sandboxed)", async () => {
  const core = createFakeCore();
  let api;
  core.registered.set("probe", { id: "probe", start(a) { api = a; } });
  core.start("probe");
  assert.equal(api.id, "probe");
  assert.equal(await api.bridge.call("fs.exists", "x"), null);
  assert.deepEqual(core.bridgeCalls, [{ method: "fs.exists", args: ["x"] }]);
  assert.equal(typeof api.app.info, "function");
  assert.equal(api.app.info().safeMode, false);
  let stopped = 0;
  api.onStop(() => { stopped++; });
  core.stop("probe");
  assert.equal(stopped, 1);
});
