// Vendetta plugin storage (src/compat/storage.ts) on its own: the deep
// proxy's events, cached child proxies, and when a storage writes itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeTimers, loadSrc, memLog } from "./helpers/unit.mjs";

const { createProxy, createEmitter, fileBackend, loadStorage, emitterOf, rawOf } = await loadSrc("src/compat/storage.ts");

function countingBackend(data, cost = 0) {
  const b = {
    sets: 0,
    texts: [],
    get: () => data,
    set: (d) => {
      const until = performance.now() + cost;
      while (performance.now() < until) { /* a storage that takes long to serialise */ }
      b.sets++;
      b.texts.push(JSON.stringify(rawOf(d)));
      return Promise.resolve(true);
    },
  };
  return b;
}

const flushMicrotasks = () => new Promise((r) => setImmediate(r));

test("child proxies are made once; events carry the path also on later reads", () => {
  const { proxy, emitter } = createProxy({ a: { b: { c: 1 } }, list: [{ x: 1 }] });
  assert.equal(proxy.a, proxy.a);
  assert.equal(proxy.a.b, proxy.a.b);
  const seen = [];
  emitter.on("SET", (e, d) => seen.push(e + " " + d.path.join(".") + "=" + JSON.stringify(d.value)));
  emitter.on("DEL", (e, d) => seen.push(e + " " + d.path.join(".")));
  proxy.a.b.c = 2;
  proxy.a.b.c = 3;
  proxy.list[0].x = 5;
  delete proxy.a.b.c;
  assert.deepEqual(seen, ["SET a.b.c=2", "SET a.b.c=3", "SET list.0.x=5", "DEL a.b.c"]);
  assert.equal(emitterOf(proxy.a), emitter);
  // a proxy assigned back is stored as the plain object
  proxy.copy = proxy.a;
  assert.equal(rawOf(proxy).copy, rawOf(proxy.a));
});

test("listeners hear every set, also one that stores the same value; only real changes are saved", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const backend = countingBackend({ n: 1, s: "x", o: { k: 1 } });
  const stored = await loadStorage(backend, memLog());
  const p = stored.proxy;
  let heard = 0;
  emitterOf(p).on("SET", () => heard++);
  emitterOf(p).on("DEL", () => heard++);
  p.n = 1;
  p.s = "x";
  delete p.missing;
  assert.equal(heard, 3, "every set and delete is reported");
  timers.advance(3000);
  await flushMicrotasks();
  assert.equal(backend.sets, 0, "nothing changed, nothing saved");
  // NaN and -0 compare as values do
  p.z = -0;
  timers.advance(3000);
  await flushMicrotasks();
  assert.equal(backend.sets, 1);
  p.z = 0;
  timers.advance(3000);
  await flushMicrotasks();
  assert.equal(backend.sets, 2, "0 is not -0");
  // an object stored again may have been changed in place: it counts
  p.o = rawOf(p.o);
  timers.advance(3000);
  await flushMicrotasks();
  assert.equal(backend.sets, 3);
  // a listener that changes something while hearing an unchanged set still saves
  emitterOf(p).once("SET", () => { p.n = 99; });
  p.s = "x";
  timers.advance(3000);
  await flushMicrotasks();
  assert.equal(backend.sets, 4);
  assert.equal(JSON.parse(backend.texts[3]).n, 99);
});

test("a burst of sets is one save; steady changes are saved at least every 2 s; the last value always lands", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const backend = countingBackend({ n: 0 });
  const stored = await loadStorage(backend, memLog());
  for (let i = 0; i < 1000; i++) stored.proxy.n = i;
  await flushMicrotasks();
  timers.advance(399);
  assert.equal(backend.sets, 0);
  timers.advance(1);
  await flushMicrotasks();
  assert.equal(backend.sets, 1, "one save, 400 ms after the burst");
  assert.equal(JSON.parse(backend.texts[0]).n, 999);
  // a change every 100 ms for 6 s
  backend.sets = 0;
  for (let i = 0; i < 60; i++) {
    stored.proxy.n = 1000 + i;
    await flushMicrotasks();
    timers.advance(100);
    await flushMicrotasks();
  }
  assert.ok(backend.sets >= 2 && backend.sets <= 4, backend.sets + " saves");
  timers.advance(3000);
  await flushMicrotasks();
  assert.equal(JSON.parse(backend.texts[backend.texts.length - 1]).n, 1059);
});

test("a storage that takes long to save waits longer between saves", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const backend = countingBackend({ n: 0 }, 70);
  const stored = await loadStorage(backend, memLog());
  stored.proxy.n = 1;
  await flushMicrotasks();
  timers.advance(400);
  await flushMicrotasks();
  assert.equal(backend.sets, 1);
  stored.proxy.n = 2;
  await flushMicrotasks();
  timers.advance(400);
  await flushMicrotasks();
  assert.equal(backend.sets, 1, "not yet: the last save took about 70 ms");
  timers.advance(400);
  await flushMicrotasks();
  assert.equal(backend.sets, 2);
});

test("flush saves now; close drops a pending save for good", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const backend = countingBackend({});
  const stored = await loadStorage(backend, memLog());
  stored.proxy.a = 1;
  await stored.flush();
  assert.equal(backend.sets, 1);
  await stored.flush();
  assert.equal(backend.sets, 1, "nothing pending");
  stored.proxy.b = 2;
  stored.close();
  stored.proxy.c = 3;
  timers.advance(20000);
  await stored.flush();
  assert.equal(backend.sets, 1);
});

test("a file backend doesn't write text the file already holds", async () => {
  const files = { "s.json": '{"a":1}' };
  let writes = 0;
  const io = {
    read: (p) => Promise.resolve(files[p] ?? null),
    write: (p, text) => { writes++; files[p] = text; return Promise.resolve(true); },
  };
  const b = fileBackend(io, "s.json", memLog());
  const data = await b.get();
  await b.set(data);
  assert.equal(writes, 0, "same as read");
  data.a = 2;
  await b.set(data);
  assert.equal(writes, 1);
  await b.set(data);
  assert.equal(writes, 1, "same as last written");
  assert.equal(files["s.json"], '{"a":2}');
  // a damaged file is kept aside and written over on the first save
  files["bad.json"] = "{nope";
  const bad = fileBackend(io, "bad.json", memLog());
  const empty = await bad.get();
  assert.deepEqual(empty, {});
  await bad.set(empty);
  assert.equal(files["bad.json"], "{}");
  assert.equal(files["bad.json.corrupt"], "{nope");
});

test("a file that couldn't be read is not written over: its settings stay in memory", async () => {
  const files = { "s.json": '{"keep":"me"}' };
  let failing = true;
  const io = {
    read: (p) => (failing ? Promise.reject(new Error("fs.read timed out after 15000 ms")) : Promise.resolve(files[p] ?? null)),
    write: (p, text) => { files[p] = text; return Promise.resolve(true); },
  };
  const log = memLog();
  const b = fileBackend(io, "s.json", log);
  const stored = await loadStorage(b, log);
  assert.deepEqual(rawOf(stored.proxy), {}, "the plugin still gets a storage to work with");
  stored.proxy.fresh = 1;
  await stored.flush();
  assert.equal(files["s.json"], '{"keep":"me"}', "the real file is untouched");
  assert.ok(log.lines.some((l) => /reading s\.json failed .*timed out.*not saved/.test(l)), log.lines.join("\n"));
  // Read again (the plugin was turned off and on): saving works again.
  failing = false;
  const again = await loadStorage(b, log);
  assert.equal(again.proxy.keep, "me");
  again.proxy.fresh = 2;
  await again.flush();
  assert.equal(files["s.json"], '{"keep":"me","fresh":2}');
});

test("a value set back while an older write is still under way is written", async () => {
  const written = [];
  const pending = [];
  const io = {
    read: () => Promise.resolve(null),
    write: (_p, text) => new Promise((resolve) => { pending.push(() => { written.push(text); resolve(true); }); }),
  };
  const b = fileBackend(io, "s.json", memLog());
  await b.get();
  b.set({ a: 1 });
  b.set({ a: 2 });
  pending.shift()(); // the first write ends while the second is under way
  await flushMicrotasks();
  b.set({ a: 1 });
  while (pending.length) pending.shift()();
  await flushMicrotasks();
  assert.equal(written[written.length - 1], '{"a":1}', "the file ends with the last value set");
});

test("the emitter: a listener that removes itself or another while hearing doesn't disturb the others", () => {
  const e = createEmitter();
  const calls = [];
  const b = () => calls.push("b");
  const a = () => { calls.push("a"); e.off("SET", a); e.off("SET", b); };
  e.on("SET", a);
  e.on("SET", b);
  e.on("SET", a); // added once only
  e.once("SET", () => calls.push("once"));
  e.emit("SET", { path: [], value: 1 });
  e.emit("SET", { path: [], value: 2 });
  assert.deepEqual(calls, ["a", "b", "once"]);
});
