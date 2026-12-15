import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { createWorld, DEFAULT_NATIVE, repoRoot } from "./helpers/harness.mjs";

test("ready = first zero-delay timer after the first global __r call", () => {
  const w = createWorld().loadCore();
  const order = [];
  w.fushicho.onReady(() => order.push("ready:" + w.T.mainRan));
  w.loadBundle();
  assert.equal(w.fushicho.ready, false, "not ready while the bundle still runs");
  assert.deepEqual(order, []);
  w.tick(0);
  assert.equal(w.fushicho.ready, true);
  assert.deepEqual(order, ["ready:true"], "main module had run before ready");
  // onReady after ready runs immediately; a throwing callback is isolated
  w.fushicho.onReady(() => order.push("late"));
  assert.doesNotThrow(() => w.fushicho.onReady(() => { throw new Error("cb"); }));
  assert.deepEqual(order, ["ready:true", "late"]);
  assert.throws(() => w.fushicho.onReady("nope"), /needs a function/);
});

test("boot.ok is sent about 10 s after ready, once", async () => {
  const w = createWorld().loadCore().boot();
  w.tick(9000);
  await w.settle();
  assert.equal(w.T.bootOk, 0);
  w.tick(1500);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
  w.tick(60000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
  assert.ok(w.hasLog(/boot\.ok sent/));
});

test("boot.ok failure (no bridge) is logged, not thrown", async () => {
  const native = { ...DEFAULT_NATIVE };
  delete native.bridge;
  const w = createWorld({ native }).loadCore().boot();
  w.tick(11000);
  await w.settle();
  assert.ok(w.hasLog(/boot\.ok failed/, 2));
});

test("crash-loop safe mode: toast, plugins and tweaks stay off, boot.ok still sent", async () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, safeModeReason: "crash-loop" } })
    .loadCore()
    .loadPlugin(join(repoRoot, "plugins", "hello.js"));
  w.boot();
  assert.equal(w.T.toasts.length, 1);
  assert.match(w.T.toasts[0], /kept crashing/);
  assert.equal(w.fushicho.plugins.list()[0].running, false);
  assert.equal(w.fushicho.app.safeMode, true);
  assert.equal(w.fushicho.app.safeModeReason, "crash-loop");
  assert.equal(w.fushicho.tweaks.list().find((t) => t.id === "noTrack").active, false);
  assert.equal(w.fushicho.plugins.start("hello"), false, "manual start refused in safe mode");
  w.tick(11000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);

  // the user turns safe mode off from settings: plugins and tweaks come on
  w.fushicho.app.setSafeMode(false);
  assert.equal(w.fushicho.plugins.list()[0].running, true);
  assert.equal(w.fushicho.tweaks.list().find((t) => t.id === "noTrack").active, true);
  w.tick(1000);
  await w.settle();
  // crash-loop safe mode lives in the payload only; config.safeMode was already false
  assert.equal(w.savedConfig(), undefined);
});

test("turning safe mode on stops plugins and tweaks and persists it", async () => {
  const target = { f: () => "orig" };
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "p", start(api) { api.patcher.instead(target, "f", () => "patched"); } });
  w.boot();
  assert.equal(target.f(), "patched");
  w.fushicho.app.setSafeMode(true);
  assert.equal(target.f(), "orig");
  assert.equal(w.fushicho.tweaks.list()[0].active, false);
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig().safeMode, true);
  assert.ok(w.T.toasts.some((t) => /safe mode on/.test(t)));
});

test("restart flushes config first, then asks the loader", async () => {
  const w = createWorld().loadCore().boot();
  w.fushicho.storage.set("x", 1);
  w.fushicho.app.restart();
  await w.settle();
  const methods = [...w.T.bridgeCalls].map((c) => c.method);
  assert.deepEqual(methods.slice(-2), ["config.set", "app.restart"]);
  assert.equal(w.T.restarts, 1);
});

test("restart failure shows a toast instead of throwing", async () => {
  const w = createWorld({ options: { bridgeMode: "unhooked" } }).loadCore().boot();
  assert.doesNotThrow(() => w.fushicho.app.restart());
  await w.settle();
  assert.ok(w.T.toasts.some((t) => /could not restart/.test(t)));
});

test("toast: before ready it waits, after ready it shows; never throws", () => {
  const w = createWorld().loadCore();
  assert.equal(w.fushicho.ui.toast("early"), true);
  assert.deepEqual([...w.T.toasts], []);
  w.boot();
  assert.deepEqual([...w.T.toasts], ["early"]);
  w.fushicho.ui.toast(42);
  assert.equal(w.T.toasts[1], "42");
});

test("toast falls back to the native ToastAndroid module", () => {
  const w = createWorld().loadCore().boot();
  w.T.toasts.length = 0;
  const shown = [];
  // React Native's ToastAndroid not usable; native module through nativeModuleProxy is
  w.run("__r(3).show = undefined;");
  w.context.nativeModuleProxy = { ToastAndroid: { show: (m, d) => shown.push([m, d]) } };
  assert.equal(w.fushicho.ui.toast("hi"), true);
  assert.deepEqual(shown, [["hi", 0]]);
  w.context.nativeModuleProxy = {};
  assert.equal(w.fushicho.ui.toast("lost"), false);
  assert.ok(w.hasLog(/no way to show a toast/));
});

test("a core failure at load leaves Discord's bundle working", () => {
  const w = createWorld();
  // make defineProperty on the global throw for Metro's globals: the core must survive it
  w.run(`Object.defineProperty(globalThis, "__d", { value: undefined, writable: true, configurable: false });`);
  w.loadCore();
  w.boot();
  assert.equal(w.T.mainRan, true);
  assert.ok(w.hasLog(/cannot watch global __d/));
});
