import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeTimers, loadSrc, memLog } from "./helpers/unit.mjs";

const PLUGIN_STACK = "TypeError: x is undefined\n    at render (address at /data/user/0/com.discord/files/fushicho/plugins/vd-better-chat.js:1:2345)\n    at renderWithHooks (address at index.android.bundle:1:999)";

test("pluginFromStack names the first plugin file in the stack, else null", async () => {
  const { pluginFromStack } = await loadSrc("src/crashes.ts");
  assert.equal(pluginFromStack(PLUGIN_STACK), "vd-better-chat.js");
  assert.equal(pluginFromStack("at f (/data/data/com.discord/files/fushicho/plugins/hello.js:3:4)"), "hello.js");
  assert.equal(pluginFromStack("at f (index.android.bundle:1:2)\n at g (/data/user/0/com.discord/files/fushicho/fushicho.js:1:1)"), null);
  assert.equal(pluginFromStack(undefined), null);
  assert.equal(pluginFromStack(""), null);
});

test("reactErrorCode reads the number of a minified React error", async () => {
  const { reactErrorCode, reactErrorNote } = await loadSrc("src/crashes.ts");
  assert.equal(reactErrorCode("Error: Minified React error #185; visit https://react.dev/errors/185 for the full message"), 185);
  assert.equal(reactErrorCode("TypeError: nope"), null);
  assert.equal(reactErrorCode(42), null);
  assert.match(reactErrorNote(185), /React error #185\b.*react\.dev\/errors\/185$/);
});

function fakeBridge(files = {}, available = true) {
  const writes = [];
  return {
    files,
    writes,
    available,
    call(method, path, text) {
      if (method === "fs.read") return Promise.resolve(Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null);
      if (method === "fs.write") { files[path] = text; writes.push(path); return Promise.resolve(true); }
      return Promise.reject(new Error("unexpected " + method));
    },
  };
}

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

test("history keeps earlier starts' crashes, newest first, at most 20, and saves only after reading", async () => {
  const { createCrashHistory, MAX_CRASHES, CRASHES_FILE } = await loadSrc("src/crashes.ts");
  const timers = fakeTimers();
  try {
    const old = Array.from({ length: 19 }, (_, i) => ({ at: i, message: "old " + i, stack: "", plugin: null, reactError: null, discord: null }));
    const bridge = fakeBridge({ [CRASHES_FILE]: JSON.stringify(old.concat([{ bogus: true }])) });
    const h = createCrashHistory(bridge, memLog());
    // A crash before the file was read: it is kept after the old ones, and nothing is written yet.
    const e = h.record("Error: Minified React error #31", PLUGIN_STACK, "357.17");
    assert.equal(e.plugin, "vd-better-chat.js");
    assert.equal(e.reactError, 31);
    timers.advance(1000);
    assert.equal(bridge.writes.length, 0);
    await settle();
    timers.advance(1000);
    await settle();
    const saved = JSON.parse(bridge.files[CRASHES_FILE]);
    assert.equal(saved.length, 20);
    assert.equal(saved.at(-1).message, "Error: Minified React error #31");
    h.record("Error: two", "", null);
    timers.advance(1000);
    await settle();
    const list = h.list();
    assert.equal(list.length, MAX_CRASHES);
    assert.equal(list[0].message, "Error: two");
    assert.equal(list.at(-1).message, "old 1", "the oldest fell off");
    h.clear();
    timers.advance(1000);
    await settle();
    assert.deepEqual(JSON.parse(bridge.files[CRASHES_FILE]), []);
    assert.deepEqual(h.list(), []);
  } finally {
    timers.restore();
  }
});

test("history: a broken file starts a new list; no bridge keeps crashes in memory", async () => {
  const { createCrashHistory, CRASHES_FILE } = await loadSrc("src/crashes.ts");
  const timers = fakeTimers();
  try {
    const log = memLog();
    const bridge = fakeBridge({ [CRASHES_FILE]: "{not json" });
    const h = createCrashHistory(bridge, log);
    h.load();
    await settle();
    h.record("Error: x", "", null);
    timers.advance(1000);
    await settle();
    assert.equal(JSON.parse(bridge.files[CRASHES_FILE]).length, 1);
    assert.ok(log.lines.some((l) => /not valid JSON/.test(l)));

    const none = createCrashHistory(fakeBridge({}, false), memLog());
    none.record("Error: y", "", null);
    timers.advance(1000);
    assert.equal(none.list().length, 1);
  } finally {
    timers.restore();
  }
});

test("history: a read that fails (not a missing file) never overwrites the file; clearing still does", async () => {
  const { createCrashHistory, CRASHES_FILE } = await loadSrc("src/crashes.ts");
  const timers = fakeTimers();
  try {
    const log = memLog();
    const bridge = fakeBridge({ [CRASHES_FILE]: JSON.stringify([{ at: 1, message: "earlier", stack: "", plugin: null, reactError: null, discord: null }]) });
    const realCall = bridge.call;
    bridge.call = (method, ...rest) => (method === "fs.read" ? Promise.reject(new Error("bridge call timed out")) : realCall(method, ...rest));
    const h = createCrashHistory(bridge, log);
    h.record("Error: now", "", null);
    await settle();
    timers.advance(1000);
    await settle();
    assert.equal(bridge.writes.length, 0, "the earlier crash in the file is kept");
    assert.equal(h.list().length, 1);
    assert.ok(log.lines.some((l) => /could not read crashes\.json; this start's crashes are kept in memory only/.test(l)));
    h.clear();
    timers.advance(1000);
    await settle();
    assert.deepEqual(JSON.parse(bridge.files[CRASHES_FILE]), []);
  } finally {
    timers.restore();
  }
});

test("history: entries from the file get fields of the right type (the Crashes page reads them as such)", async () => {
  const { createCrashHistory, CRASHES_FILE } = await loadSrc("src/crashes.ts");
  const bridge = fakeBridge({ [CRASHES_FILE]: JSON.stringify([{ at: 5, message: "odd", stack: 12, plugin: 3, discord: {} }]) });
  const h = createCrashHistory(bridge, memLog());
  h.load();
  await settle();
  assert.deepEqual({ ...h.list()[0] }, { at: 5, message: "odd", stack: "", plugin: null, reactError: null, discord: null });
});

test("crashes that keep coming are saved while they do, not only once they stop", async () => {
  const { createCrashHistory, CRASHES_FILE } = await loadSrc("src/crashes.ts");
  const timers = fakeTimers();
  try {
    const bridge = fakeBridge();
    const h = createCrashHistory(bridge, memLog());
    h.load();
    await settle();
    for (let i = 0; i < 6; i++) { // Discord may close at any moment of a crash loop
      h.record("Error: crash " + i, "", null);
      timers.advance(300);
    }
    assert.ok(bridge.writes.length >= 1, "written within the first 1.8 s");
    timers.advance(1000);
    assert.equal(JSON.parse(bridge.files[CRASHES_FILE]).at(-1).message, "Error: crash 5");
  } finally {
    timers.restore();
  }
});
