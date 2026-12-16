import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, DEFAULT_NATIVE, repoRoot } from "./helpers/harness.mjs";
import { loadSrc } from "./helpers/unit.mjs";

const PLUGINS = "/data/user/0/com.discord/files/fushicho/plugins";
const DEADLINE = 30000;

function memLog() {
  const lines = [];
  const add = (level) => (...args) => lines.push(level + " " + args.map((a) => (a instanceof Error ? a.stack || String(a) : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  return { lines, log: { debug: add("D"), info: add("I"), warn: add("W"), error: add("E") } };
}

function errWithStack(message, frames) {
  const e = new Error(message);
  e.stack = "Error: " + message + "\n" + frames.map((f) => "    at " + f).join("\n");
  return e;
}

// ------------------------------------------------------------ the log itself
test("each rejection is logged once, with its stack and the plugin it came from", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  const r = createRejectionLog({ log: m.log, sourceOf: (s) => (/plugins\/a\.js/.test(s) ? { plugin: "Plugin A", file: "a.js" } : { plugin: null, file: null }) });
  const e = errWithStack("nope", ["start (" + PLUGINS + "/a.js:3:9)"]);
  r.unhandled(1, e);
  r.unhandled(1, e);
  assert.equal(m.lines.length, 1);
  assert.match(m.lines[0], /^W unhandled promise rejection in plugin Plugin A \(a\.js\): Error: nope\n {4}at start \(/);
  r.unhandled(2, "a plain string");
  assert.equal(m.lines[1], "W unhandled promise rejection: a plain string");
  r.unhandled(3, undefined);
  assert.equal(m.lines[2], "W unhandled promise rejection: undefined");
  assert.deepEqual({ ...r.stats(), flooding: [...r.stats().flooding] }, { logged: 3, repeats: 0, suppressed: 0, handledLater: 0, flooding: [] });
});

test("the same rejection again is counted, with a short line at 2, 10 and 100 times", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  let t = 0;
  const r = createRejectionLog({ log: m.log, now: () => t, sourceOf: () => ({ plugin: null, file: null }) });
  for (let i = 0; i < 100; i++) {
    t += 1000; // slow enough never to flood
    r.unhandled(i, new TypeError("x is undefined"));
  }
  assert.deepEqual(m.lines.map((l) => l.split("\n")[0]), [
    "W unhandled promise rejection: TypeError: x is undefined",
    "W unhandled promise rejection again (2 times so far): TypeError: x is undefined",
    "W unhandled promise rejection again (10 times so far): TypeError: x is undefined",
    "W unhandled promise rejection again (100 times so far): TypeError: x is undefined",
  ]);
  assert.equal(r.stats().repeats, 99);
});

test("a plugin with 20 rejections in 10 s is logged once as flooding; others are logged as before", async () => {
  const { createRejectionLog, FLOOD_LIMIT, FLOOD_WINDOW_MS } = await loadSrc("src/tweaks/rejections.ts");
  assert.equal(FLOOD_LIMIT, 20);
  assert.equal(FLOOD_WINDOW_MS, 10000);
  const m = memLog();
  let t = 0;
  const r = createRejectionLog({
    log: m.log, now: () => t,
    sourceOf: (s) => (/flood\.js/.test(s) ? { plugin: "Flood", file: "flood.js" } : { plugin: null, file: null }),
  });
  const frames = ["tick (" + PLUGINS + "/flood.js:1:1)"];
  for (let i = 0; i < 50; i++) {
    t += 100;
    r.unhandled("f" + i, errWithStack("bad " + i, frames));
  }
  const flood = m.lines.filter((l) => /flooding/.test(l));
  assert.equal(flood.length, 1);
  assert.equal(flood[0], "W plugin Flood (flood.js) is flooding unhandled promise rejections (20 within 10 s); its further rejections are only counted. Latest: Error: bad 19");
  assert.equal(m.lines.length, 20, "19 logged, then the flooding line, then nothing");
  // Code outside plugins is still logged.
  r.unhandled("other", new Error("elsewhere"));
  assert.match(m.lines[20], /^W unhandled promise rejection: Error: elsewhere/);
  const s = r.stats();
  assert.equal(s.suppressed, 31);
  assert.deepEqual([...s.flooding], ["Flood"]);
});

test("rejections spread over more than 10 s are not flooding", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  let t = 0;
  const r = createRejectionLog({ log: m.log, now: () => t, sourceOf: () => ({ plugin: "Slow", file: "slow.js" }) });
  for (let i = 0; i < 40; i++) {
    t += 600; // 600 ms apart: at most 17 within any 10 s
    r.unhandled(i, new Error("e" + i));
  }
  assert.equal(m.lines.filter((l) => /flooding/.test(l)).length, 0);
  assert.equal(m.lines.length, 40);
});

test("code outside plugins can flood too, logged once as such", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  const r = createRejectionLog({ log: m.log, now: () => 0, sourceOf: () => ({ plugin: null, file: null }) });
  for (let i = 0; i < 25; i++) r.unhandled(i, new Error("n" + i));
  assert.equal(m.lines.filter((l) => /^W code outside plugins is flooding/.test(l)).length, 1);
  assert.deepEqual([...r.stats().flooding], ["other code"]);
});

test("a reported rejection handled later gets one line; an unknown id gets none", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  const r = createRejectionLog({ log: m.log, sourceOf: () => ({ plugin: null, file: null }) });
  r.handled(7);
  assert.equal(m.lines.length, 0);
  r.unhandled(7, new Error("late"));
  r.handled(7);
  assert.equal(m.lines[1], "I promise rejection 7 was handled after all");
  assert.equal(r.stats().handledLater, 1);
});

test("a hostile rejection value (throwing getters) is still logged", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  const r = createRejectionLog({ log: m.log, sourceOf: () => { throw new Error("broken"); } });
  const hostile = {};
  Object.defineProperty(hostile, "stack", { get() { throw new Error("no"); } });
  Object.defineProperty(hostile, "message", { get() { throw new Error("no"); } });
  r.unhandled(1, hostile);
  assert.equal(m.lines.length, 1);
});

// ------------------------------------------------------------ which plugin
test("the plugin is the first stack frame in a plugins folder (Hermes, V8 and Windows-style frames)", async () => {
  const { pluginFromStack, idsForFile } = await loadSrc("src/tweaks/rejections.ts");
  const names = { hello: "Hello", "vd.cool-thing-a1b2c3": "Cool thing" };
  const nameOf = (file) => {
    for (const id of idsForFile(file)) if (names[id]) return names[id];
    return null;
  };
  assert.deepEqual(idsForFile("vd-cool-thing-a1b2c3.js"), ["vd.cool-thing-a1b2c3", "vd-cool-thing-a1b2c3"]);
  assert.deepEqual(idsForFile("hello.js"), ["hello"]);
  const s = (...frames) => "Error: x\n" + frames.map((f) => "    at " + f).join("\n");
  // Hermes: core frames first, then the plugin's.
  assert.deepEqual({ ...pluginFromStack(s("after (/data/user/0/com.discord/files/fushicho/fushicho.js:2:1234)", "start (" + PLUGINS + "/hello.js:30:5)"), nameOf) }, { plugin: "Hello", file: "hello.js" });
  // A Vendetta wrapper file is named by the plugin's name.
  assert.deepEqual({ ...pluginFromStack(s("anonymous (" + PLUGINS + "/vd-cool-thing-a1b2c3.js:9:20)"), nameOf) }, { plugin: "Cool thing", file: "vd-cool-thing-a1b2c3.js" });
  // V8 style without a function name, and a file not registered as a plugin: the file name.
  assert.deepEqual({ ...pluginFromStack(s(PLUGINS + "/unknown.js:1:2"), nameOf) }, { plugin: "unknown.js", file: "unknown.js" });
  assert.deepEqual({ ...pluginFromStack(s("f (C:\\fushicho\\plugins\\hello.js:1:1)"), nameOf) }, { plugin: "Hello", file: "hello.js" });
  // Discord's bundle, Hermes internals, the core: no plugin.
  assert.deepEqual({ ...pluginFromStack(s("anonymous (address at index.android.bundle:1:5)", "tryCallOne (InternalBytecode.js:53:16)", "x (/h/fushicho.js:2:1)"), nameOf) }, { plugin: null, file: null });
  assert.deepEqual({ ...pluginFromStack("", nameOf) }, { plugin: null, file: null });
  // A folder that only ends in "plugins" doesn't count.
  assert.deepEqual({ ...pluginFromStack(s("f (/x/myplugins/hello.js:1:1)"), nameOf) }, { plugin: null, file: null });
});

// ------------------------------------------------------------ the tweak in the core
function world(options = { hermesTracker: true }, native = DEFAULT_NATIVE) {
  return createWorld({ native, options });
}

function tweak(w) {
  return w.fushicho.tweaks.list().find((t) => t.id === "rejections");
}

test("the tweak turns Hermes' tracker on before Discord's bundle and names the plugin in the log", () => {
  const w = world().loadCore();
  assert.equal(w.T.trackerCalls, 1, "on at core start");
  assert.equal(w.T.rejectionTracker.allRejections, true);
  w.loadPlugin(join(repoRoot, "plugins", "hello.js")).boot();
  // A rejection whose stack is in the plugin's file, as Hermes reports one.
  const e = w.run("(function start() { return new Error('async failure'); })()", PLUGINS + "/hello.js");
  w.T.rejectionTracker.onUnhandled(0, e);
  assert.ok(w.hasLog(/\[Fushicho:tweak:rejections\] unhandled promise rejection in plugin Hello \(hello\.js\): Error: async failure/, 2), w.logs().join("\n"));
  w.T.rejectionTracker.onUnhandled(1, w.run("new Error('core side')", "/h/fushicho.js"));
  assert.ok(w.hasLog(/\] unhandled promise rejection: Error: core side/, 2));
  w.tick(DEADLINE + 5);
  const t = tweak(w);
  assert.equal(t.state, "active", t.stateText);
  assert.deepEqual([...t.found], ["rejection tracker"]);
  assert.equal(t.status, "2 logged");
});

test("without Hermes' tracker the tweak is not found, with one line saying why; nothing throws", () => {
  const w = world({}).loadCore().boot();
  w.tick(DEADLINE + 5);
  const t = tweak(w);
  assert.equal(t.state, "notFound");
  const lines = w.logs().filter((l) => /rejection tracker not found/.test(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /this engine has no HermesInternal; unhandled promise rejections are not logged/);
  assert.equal(w.logs(3).filter((l) => /rejection/i.test(l)).length, 0, "no errors");
});

test("a Promise that isn't Hermes' own (React Native's polyfill) counts as not found", () => {
  const w = world({ hermesTracker: "polyfill" }).loadCore().boot();
  w.tick(DEADLINE + 5);
  assert.equal(w.T.trackerCalls, 0);
  assert.equal(tweak(w).state, "notFound");
  assert.ok(w.hasLog(/promises don't come from Hermes here/));
});

test("another tracker turned on later is reported once and left alone", () => {
  const w = world().loadCore();
  const ours = w.T.rejectionTracker;
  // Discord's error reporting turns on its own tracker while the bundle runs.
  w.boot({ mainExtra: "HermesInternal.enablePromiseRejectionTracker({ allRejections: true, onUnhandled: function () {} });" });
  assert.notEqual(w.T.rejectionTracker, ours);
  w.tick(DEADLINE + 5);
  const t = tweak(w);
  assert.equal(t.state, "partial");
  assert.match(t.stateText, /Another promise rejection tracker replaced Fushicho's/);
  assert.equal(w.logs().filter((l) => /tweak rejections: Another promise rejection tracker/.test(l)).length, 1);
  // Turning the tweak off leaves the other tracker's hooks in place.
  const hook = w.run("Promise.__fakeOnReject");
  w.fushicho.tweaks.setEnabled("rejections", false);
  assert.equal(w.run("Promise.__fakeOnReject"), hook);
});

test("turned off, the tracker's hooks go back and late callbacks log nothing; on again, it is turned on again", () => {
  const w = world().loadCore().boot();
  const ours = w.T.rejectionTracker;
  assert.equal(typeof w.run("Promise.__fakeOnReject"), "function");
  w.fushicho.tweaks.setEnabled("rejections", false);
  assert.equal(w.run("Promise.__fakeOnReject"), null);
  assert.equal(w.run("Promise.__fakeOnHandle"), null);
  ours.onUnhandled(5, new Error("after off"));
  assert.ok(!w.hasLog(/after off/));
  w.fushicho.tweaks.setEnabled("rejections", true);
  assert.equal(w.T.trackerCalls, 2);
  w.T.rejectionTracker.onUnhandled(6, new Error("on again"));
  assert.ok(w.hasLog(/unhandled promise rejection: Error: on again/));
});

test("safe mode leaves the tracker off", () => {
  const w = world({ hermesTracker: true }, { ...DEFAULT_NATIVE, safeModeReason: "crash-loop" }).loadCore().boot();
  assert.equal(w.T.trackerCalls, 0);
});

test("a tracker callback never throws into the engine, even when the log fails", () => {
  const w = world().loadCore().boot();
  w.run("globalThis.nativeLoggingHook = function () { throw new Error('log broke'); }");
  assert.doesNotThrow(() => w.T.rejectionTracker.onUnhandled(9, new Error("x")));
  assert.doesNotThrow(() => w.T.rejectionTracker.onHandled(9));
});

test("turned on again while another tracker holds the hooks, the tweak leaves that tracker in place", () => {
  const w = world().loadCore();
  w.boot({ mainExtra: "HermesInternal.enablePromiseRejectionTracker({ allRejections: true, onUnhandled: function () {} });" });
  const theirs = w.T.rejectionTracker;
  const hook = w.run("Promise.__fakeOnReject");
  w.fushicho.tweaks.setEnabled("rejections", false);
  w.fushicho.tweaks.setEnabled("rejections", true);
  assert.equal(w.T.trackerCalls, 2, "Fushicho's first call and the other tracker's; none after");
  assert.equal(w.T.rejectionTracker, theirs);
  assert.equal(w.run("Promise.__fakeOnReject"), hook);
  const t = tweak(w);
  assert.equal(t.state, "notFound");
  assert.ok(w.hasLog(/rejection tracker not found.*another promise rejection tracker is on/), w.logs().join("\n"));
});

test("ids kept for 'handled after all' are bounded during a long flood", async () => {
  const { createRejectionLog } = await loadSrc("src/tweaks/rejections.ts");
  const m = memLog();
  const r = createRejectionLog({ log: m.log, now: () => 0, sourceOf: () => ({ plugin: null, file: null }) });
  for (let i = 0; i < 5000; i++) r.unhandled(i, new Error("e"));
  // The newest ids are still known; the oldest were let go (no line for them).
  r.handled(4999);
  r.handled(0);
  assert.equal(r.stats().handledLater, 1);
});
