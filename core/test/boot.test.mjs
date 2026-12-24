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

test("restart asks the loader to close Discord when it can't reopen, and says so", async () => {
  const w = createWorld().loadCore().boot();
  w.fushicho.app.restart();
  await w.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(w.T.restartArgs)), [{ ifCannotReopen: "close" }]);
  assert.ok(w.hasLog(/restart: Discord is reopening/));
  w.T.restartBehavior = "closing";
  w.fushicho.app.restart();
  await w.settle();
  w.tick(10);
  assert.ok(w.T.toasts.some((t) => /Discord closes now and can't reopen by itself: open it again\./.test(t)), w.T.toasts.join(" | "));
});

test("restart with a loader from before reload existed: called again without options", async () => {
  const w = createWorld().loadCore().boot();
  w.T.restartBehavior = "old";
  w.fushicho.app.restart();
  await w.settle();
  assert.equal(w.T.restarts, 1);
  assert.deepEqual([...w.T.bridgeCalls].filter((c) => c.method === "app.restart").map((c) => (c.args || []).length), [1, 0]);
});

test("reload flushes config, then uses Discord's BundleUpdaterManager; without it, the loader's app.reload", async () => {
  const w = createWorld().loadCore().boot();
  w.fushicho.storage.set("x", 1);
  w.run(`globalThis.nativeModuleProxy = { BundleUpdaterManager: { reload: function () { __test.buReloads = (__test.buReloads || 0) + 1; } } };`);
  w.fushicho.app.reload();
  await w.settle();
  assert.equal(w.T.buReloads, 1);
  assert.equal(w.T.reloads, 0);
  assert.equal(w.T.restarts, 0);
  assert.deepEqual([...w.T.bridgeCalls].map((c) => c.method).slice(-2), ["config.set", "boot.ok"], "saved, and this run confirmed as booted, before the reload");
  assert.equal(w.T.bootOk, 1, "quick reloads don't add up to crash-loop safe mode");
  assert.ok(w.hasLog(/reload: using Discord's BundleUpdaterManager\.reload/));

  w.run(`globalThis.nativeModuleProxy = { BundleUpdaterManager: null };`);
  w.fushicho.app.reload();
  await w.settle();
  assert.equal(w.T.reloads, 1);
  assert.equal(w.T.bootOk, 1, "boot.ok once per run");
  assert.ok(w.hasLog(/reload: the loader started it \(ReactHost\.reload via Application\.getReactHost\)/));

  w.T.reloadBehavior = "fails";
  w.fushicho.app.reload();
  await w.settle();
  w.tick(10);
  assert.ok(w.T.toasts.some((t) => /could not reload Discord\. Close Discord and open it again/.test(t)), w.T.toasts.join(" | "));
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

test("crash-loop safe mode is never written to config.json by unrelated saves", async () => {
  // the loader passes the stored config; only safeModeReason says "crash-loop"
  const stored = { devCore: false, tweaks: {}, plugins: { disabled: [], settings: {} } }; // no safeMode key
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: stored, safeModeReason: "crash-loop" } }).loadCore().boot();
  assert.equal(w.fushicho.app.safeMode, true);
  w.fushicho.tweaks.setEnabled("noTrack", false);
  w.fushicho.storage.set("k", 1);
  w.tick(1000);
  await w.settle();
  const saved = w.savedConfig();
  assert.equal(saved.tweaks.noTrack, false, "the change was saved");
  assert.notEqual(saved.safeMode, true, "effective safe mode not persisted");
  assert.equal(w.fushicho.app.safeMode, true, "still in safe mode for this boot");
});

test("crash-loop + stored safeMode true: the stored value is what's written back", async () => {
  const stored = { ...DEFAULT_NATIVE.config, safeMode: true };
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: stored, safeModeReason: "crash-loop" } }).loadCore().boot();
  w.fushicho.tweaks.setEnabled("noTrack", false);
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig().safeMode, true);
  // only app.setSafeMode changes it
  w.fushicho.app.setSafeMode(false);
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig().safeMode, false);
  assert.equal(w.fushicho.app.safeMode, false);
});

test("safe mode toast says where to turn it off", () => {
  const w = createWorld().loadCore().boot();
  w.fushicho.app.setSafeMode(true);
  const msg = w.T.toasts.find((t) => /safe mode on/.test(t));
  assert.match(msg, /Settings > Fushicho/);
  assert.doesNotMatch(msg, /Fushicho app/);
});

test("app.info() returns the info object; its fields are also readable on the function", () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, safeModeReason: "crash-loop" } }).loadCore().boot();
  const info = w.fushicho.app.info;
  assert.equal(typeof info, "function");
  const got = info();
  assert.equal(got.version, w.fushicho.version);
  assert.equal(got.loaderVersion, "0.1.0");
  assert.equal(got.discordVersionName, "300.0");
  assert.equal(got.discordVersionCode, 300000);
  assert.equal(got.home, DEFAULT_NATIVE.paths.home);
  assert.equal(got.plugins, DEFAULT_NATIVE.paths.plugins);
  assert.equal(got.safeMode, true);
  assert.equal(got.safeModeReason, "crash-loop");
  got.loaderVersion = "changed";
  assert.equal(info().loaderVersion, "0.1.0", "a fresh copy each call");
  assert.equal(info.loaderVersion, "0.1.0", "older property access still works");
  assert.ok(Object.isFrozen(info));
});

test("config-unreadable safe mode: toast explains it, plugins off, nothing written, safe mode stays on", async () => {
  // The loader could not read config.json: the payload has the defaults and the reason.
  const w = createWorld({ native: { ...DEFAULT_NATIVE, safeModeReason: "config-unreadable" } })
    .loadCore()
    .loadPlugin(join(repoRoot, "plugins", "hello.js"));
  w.boot();
  assert.equal(w.fushicho.app.safeMode, true);
  assert.equal(w.fushicho.app.safeModeReason, "config-unreadable");
  assert.equal(w.T.toasts.length, 1);
  assert.match(w.T.toasts[0], /config file \(config\.json\) could not be read/);
  assert.match(w.T.toasts[0], /Restart Discord/);
  assert.equal(w.fushicho.plugins.list()[0].running, false);
  assert.equal(w.fushicho.tweaks.list().find((t) => t.id === "noTrack").active, false);

  // Changes stay in memory; config.set is never sent (it would write the defaults over the real file).
  w.fushicho.tweaks.setEnabled("noTrack", false);
  w.fushicho.storage.set("k", 1);
  assert.equal(w.fushicho.storage.get("k"), 1);
  w.tick(1000);
  await w.settle();
  assert.equal(await w.fushicho.storage.flush(), false);
  assert.equal(w.T.bridgeCalls.filter((c) => c.method === "config.set").length, 0);
  assert.equal(w.savedConfig(), undefined);
  assert.equal(w.logs(2).filter((t) => /could not be read when Discord started/.test(t)).length, 1, "warned once");

  // Safe mode can't be turned off in this boot, and turning it "on" writes nothing either.
  w.fushicho.app.setSafeMode(false);
  assert.equal(w.fushicho.app.safeMode, true);
  assert.equal(w.fushicho.plugins.list()[0].running, false);
  assert.match(w.T.toasts[w.T.toasts.length - 1], /can't turn safe mode off/);
  w.fushicho.app.setSafeMode(true);
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig(), undefined);

  // boot.ok is still sent and restart still works (the unsaved config is only logged).
  w.tick(11000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
  w.fushicho.app.restart();
  await w.settle();
  assert.equal(w.T.restarts, 1);
  assert.ok(w.hasLog(/restarting although the config could not be saved/, 2));
  assert.equal(w.T.bridgeCalls.filter((c) => c.method === "config.set").length, 0);
});

test("a config.set the loader refuses is logged, not thrown; changes stay in memory", async () => {
  // What the loader answers while config.json can't be read, if a core still tried to save.
  const w = createWorld({ options: { bridgeMode: "fail-config" } }).loadCore().boot();
  assert.doesNotThrow(() => w.fushicho.tweaks.setEnabled("noTrack", false));
  w.tick(1000);
  await w.settle();
  assert.ok(w.hasLog(/config was not saved/, 2));
  assert.equal(w.fushicho.tweaks.list().find((t) => t.id === "noTrack").enabled, false);
  assert.equal(w.savedConfig(), undefined);
});

test("any non-null safeModeReason from the loader means safe mode", () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, safeModeReason: "something-new" } }).loadCore().boot();
  assert.equal(w.fushicho.app.safeMode, true);
  assert.equal(w.fushicho.app.safeModeReason, "something-new");
  assert.match(w.T.toasts[0], /safe mode is on/);
});

test("start notice: on by default, one toast once Discord is ready", () => {
  const native = { ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, tweaks: {} } };
  const w = createWorld({ native }).loadCore();
  assert.deepEqual([...w.T.toasts], []);
  w.boot();
  assert.equal(w.T.toasts.length, 1);
  assert.match(w.T.toasts[0], new RegExp("^Fushicho " + w.fushicho.version.replace(/\./g, "\\.") + " loaded\\. \\(\\d+ Discord modules\\)$"));
  w.tick(60000);
  assert.equal(w.T.toasts.length, 1);
});

test("core.log: recent log lines are written to logs/core.log after a short delay", async () => {
  const w = createWorld().loadCore().boot(); // the bridge needs Discord's modules
  await w.settle();
  w.tick(2500);
  await w.settle();
  delete w.T.fs["logs/core.log"];
  w.fushicho.log.info("hello from the test");
  assert.equal(w.T.fs["logs/core.log"], undefined, "not written at once");
  w.tick(2500);
  await w.settle();
  const text = w.T.fs["logs/core.log"];
  assert.ok(typeof text === "string" && text.startsWith("Fushicho core " + w.fushicho.version + " log, Discord 300.0\n"));
  assert.match(text, /\d\d:\d\d:\d\d\.\d{3} I .*hello from the test/);
});

test("core.log: nothing is scheduled without a bridge", () => {
  const w = createWorld({ native: null }).loadCore();
  w.tick(0);
  w.tick(5000);
  assert.equal(Object.keys(w.T.fs).length, 0);
});

test("loader.log: the core's lines are copied to the loader's log", async () => {
  const w = createWorld().loadCore().boot();
  await w.settle();
  w.tick(500);
  await w.settle();
  assert.ok(w.T.loaderLog.some((l) => /^\d\d:\d\d:\d\d\.\d{3} I .*Discord finished booting; \d+ modules seen/.test(l)), w.T.loaderLog.join("\n"));
  const count = w.T.loaderLog.length;
  w.fushicho.log.info("after boot");
  w.fushicho.log.debug("debug stays out");
  w.tick(500);
  await w.settle();
  const added = w.T.loaderLog.slice(count);
  assert.equal(added.filter((l) => /after boot/.test(l)).length, 1);
  assert.ok(!added.some((l) => /debug stays out/.test(l)));
  // nothing is sent twice
  w.tick(5000);
  await w.settle();
  assert.equal(w.T.loaderLog.filter((l) => /after boot/.test(l)).length, 1);
});

test("loader.log: a loader without log.write gives one toast, then forwarding stops", async () => {
  const w = createWorld({ options: { noLogWrite: true } }).loadCore().boot();
  await w.settle();
  w.tick(500);
  await w.settle();
  w.fushicho.log.info("more");
  w.tick(5000);
  await w.settle();
  const toasts = w.T.toasts.filter((t) => /can't reach its loader/.test(t));
  assert.equal(toasts.length, 1, w.T.toasts.join("|"));
  assert.match(toasts[0], /unknown method log\.write/);
});

test("start notice: a broken link to the loader is named", () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, tweaks: {} }, bridge: { version: 99 } } }).loadCore().boot();
  assert.match(w.T.toasts[0], /Its link to the loader isn't working: the loader offers bridge version 99/);
});

// The loader takes the core's first call as proof that the precompiled core runs (architecture.md section 1).
for (const nativeModuleLocation of ["proxy", "legacy", "turbo", "rn"]) {
  test("the core calls the loader within 2.5 s of loading, long before boot.ok (native modules: " + nativeModuleLocation + ")", async () => {
    const w = createWorld({ options: { nativeModuleLocation } }).loadCore();
    if (nativeModuleLocation === "proxy") assert.equal(w.T.bridgeCalls.length, 1, "at once where the bridge can be reached before Discord's bundle");
    w.boot();
    w.tick(2500);
    await w.settle();
    const methods = [...w.T.bridgeCalls].map((c) => c.method);
    assert.ok(methods.length > 0, "a call");
    assert.ok(!methods.includes("boot.ok"));
  });
}

test("loader.log: more lines than the loader takes at once go in several calls, in order", async () => {
  const w = createWorld().loadCore().boot();
  w.tick(1000);
  await w.settle();
  w.T.bridgeCalls.length = 0;
  for (let i = 0; i < 100; i++) w.fushicho.log.warn("line " + i + ": " + "x".repeat(1500));
  w.tick(1000);
  await w.settle();
  const calls = w.T.bridgeCalls.filter((c) => c.method === "log.write").map((c) => c.args[0]);
  assert.equal(calls.length, 3);
  for (const text of calls) assert.ok(text.length <= 64000, "the loader drops what is over 64 000 characters: " + text.length);
  const seen = [...calls.join("\n").matchAll(/line (\d+):/g)].map((m) => Number(m[1]));
  assert.deepEqual(seen, Array.from({ length: 100 }, (_, i) => i), "every line once");
});

test("leaving safe mode after a start in safe mode says that installed plugins need a reload", () => {
  const native = (config) => ({ ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, ...config } });
  // The loader runs no plugin file in such a start, so there is nothing the core could start.
  const w = createWorld({ native: native({ safeMode: true }) }).loadCore().boot();
  w.fushicho.app.setSafeMode(false);
  assert.match(w.T.toasts.at(-1), /safe mode off: tweaks are on\. Reload Discord to load your plugins\./);
  // Switched on and off within a normal start, the plugins are there and start again.
  const ok = createWorld().loadCore().boot();
  ok.fushicho.app.setSafeMode(true);
  ok.fushicho.app.setSafeMode(false);
  assert.match(ok.T.toasts.at(-1), /safe mode off: plugins and tweaks are on\./);
});
