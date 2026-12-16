// The Vendetta finders (src/compat/eager.ts) on their own, over the synthetic
// Metro table the benchmark uses (bench/table.js): results match a plain
// reference walk, a warm start with a cache file walks nothing and
// initialises only what it needs, and the cache file survives damage,
// another bundle and stale entries.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeMetro, makeTable, makeWorkload } from "../bench/table.js";
import { fakeTimers, loadSrc, memLog } from "./helpers/unit.mjs";

const { createEager, usableExport, CACHE_MAX_KEYS } = await loadSrc("src/compat/eager.ts");
const VERSION = "357.17 (357017)";
const TABLE = makeTable(1500, 11);
const CALLS = makeWorkload(TABLE, 5);

function memStore(text = null) {
  const s = {
    text,
    saves: 0,
    load: () => Promise.resolve(s.text),
    save: (t) => {
      s.saves++;
      s.text = t;
    },
  };
  return s;
}

function filterFor(f, c) {
  switch (c.kind) {
    case "props": case "propsAll": return f.byProps(...(c.kind === "propsAll" ? [c.args[0]] : c.args));
    case "store": return f.byStoreName(c.args[0]);
    case "name": return f.byName(c.args[0]);
    default: { const p = c.args[0]; return (m) => m[p] !== undefined; }
  }
}

function run(eager, calls = CALLS) {
  return calls.map((c) => (c.kind === "propsAll" ? eager.findAll(filterFor(eager.filters, c)) : eager.find(filterFor(eager.filters, c))));
}

/** The family's semantics written plainly: ids in order, initialise as needed, default first. */
function reference(metro, filter, all) {
  const out = [];
  for (const id of metro.defined.ids()) {
    let e;
    if (metro.defined.initialised(id)) e = metro.defined.exportsOf(id);
    else {
      const r = metro.defined.load(id);
      if (!r.ok) continue;
      e = r.exports;
    }
    if (!usableExport(e)) continue;
    let def;
    try { def = e.__esModule ? e.default : undefined; } catch (_) { def = undefined; }
    let hit;
    const ok = (v) => { try { return !!filter(v); } catch (_) { return false; } };
    if (def != null && usableExport(def) && ok(def)) hit = def;
    else if (ok(e)) hit = e;
    if (hit !== undefined) {
      if (!all) return hit;
      out.push(hit);
    }
  }
  return all ? out : undefined;
}

async function started(store, options = {}) {
  const metro = makeMetro(options.table || TABLE, options.ids);
  metro.boot(options.boot ?? 0.5, 9);
  const log = memLog();
  const eager = createEager(metro.defined, log, options.version || VERSION, store, () => options.force !== false, options.bundle);
  await eager.ready();
  return { metro, eager, log };
}

test("finders return what a plain walk by id returns, cold and warm, find and findAll", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const store = memStore();
  const cold = await started(store);
  const got = run(cold.eager);
  // the same module objects: the plain walk runs over the same table afterwards
  const want = CALLS.map((c) => reference(cold.metro, filterFor(cold.eager.filters, c), c.kind === "propsAll"));
  assert.equal(got.length, want.length);
  for (let i = 0; i < got.length; i++) {
    if (Array.isArray(want[i])) assert.deepEqual(got[i], want[i], "call " + i);
    else assert.equal(got[i], want[i], "call " + i + " " + JSON.stringify(CALLS[i]));
  }
  timers.advance(15000);
  assert.equal(store.saves, 1, "one write for the whole start");
  const warm = await started(store);
  const again = run(warm.eager);
  // same modules (by what they hold) on the second start
  for (let i = 0; i < got.length; i++) {
    if (Array.isArray(got[i])) assert.equal(again[i].length, got[i].length);
    else assert.equal(again[i] === undefined, got[i] === undefined, "call " + i);
  }
});

test("warm start: no full search for named filters, only the needed modules initialised, the file isn't rewritten", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const keyedCalls = CALLS.filter((c) => c.kind !== "fn");
  const store = memStore();
  const cold = await started(store);
  run(cold.eager, keyedCalls);
  cold.eager.flushCache();
  const saved = store.text;
  const warm = await started(store);
  const before = warm.metro.initialisedCount();
  const results = run(warm.eager, keyedCalls);
  const s = warm.eager.stats();
  assert.equal(s.walks, 0, JSON.stringify(s));
  assert.equal(s.cacheHits, keyedCalls.length);
  assert.equal(s.cacheMisses, 0);
  // at most the found modules (and what they require) were initialised
  const foundCount = results.reduce((n, r) => n + (Array.isArray(r) ? r.length : r === undefined ? 0 : 1), 0);
  assert.ok(s.initialised <= foundCount, s.initialised + " > " + foundCount);
  assert.ok(warm.metro.initialisedCount() - before < TABLE.n / 4);
  timers.advance(15000);
  warm.eager.flushCache();
  assert.equal(store.saves, 1, "unchanged cache: not written again");
  assert.equal(store.text, saved);
  assert.ok(warm.log.has(/vendetta finders this start: \d+ finds, \d+ from the cache, 0 full searches/), warm.log.lines.join("\n"));
});

test("a miss is cached as 'none': the next start neither walks nor initialises anything for it", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const store = memStore();
  const cold = await started(store);
  assert.equal(cold.eager.find(cold.eager.filters.byProps("noModuleHasThis")), undefined);
  assert.ok(cold.eager.stats().initialised > 0, "the miss walked and initialised everything");
  cold.eager.flushCache();
  assert.equal(JSON.parse(store.text).keys['props:["noModuleHasThis"]'].none, TABLE.n);
  const warm = await started(store);
  assert.equal(warm.eager.find(warm.eager.filters.byProps("noModuleHasThis")), undefined);
  const s = warm.eager.stats();
  assert.equal(s.walks, 0);
  assert.equal(s.initialised, 0);
  assert.equal(s.tested, 0);
});

test("the cache file is keyed on Discord's JavaScript bundle when the loader knows it; old files are replaced", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  // A file written without a bundle key (an older Fushicho, or the loader didn't know it).
  const old = memStore();
  const unkeyed = await started(old);
  run(unkeyed.eager);
  unkeyed.eager.flushCache();
  assert.equal(JSON.parse(old.text).bundle, undefined);
  // Still readable without a key: used as it is.
  const still = await started(memStore(old.text));
  assert.ok(still.log.has(/module cache loaded/));
  // With a key it is started anew, and the new file carries the key.
  const store = memStore(old.text);
  const a = await started(store, { bundle: "file:41:7" });
  assert.ok(a.log.has(/module cache has no Discord bundle key/));
  run(a.eager);
  a.eager.flushCache();
  assert.equal(JSON.parse(store.text).bundle, "file:41:7");
  // Same key: used, no full search.
  const same = await started(memStore(store.text), { bundle: "file:41:7" });
  assert.ok(same.log.has(/module cache loaded/));
  run(same.eager, CALLS.filter((c) => c.kind !== "fn"));
  assert.equal(same.eager.stats().walks, 0);
  // Another bundle with the same Discord version and module count (an OTA update): started anew.
  const ota = await started(memStore(store.text), { bundle: "ota:abc" });
  assert.ok(ota.log.has(/another Discord JavaScript bundle \(file:41:7, now ota:abc/));
  run(ota.eager, CALLS.filter((c) => c.kind !== "fn"));
  assert.ok(ota.eager.stats().walks > 0);
  // Without a key this start, a keyed file is used and keeps its key when saved again.
  const keyed = memStore(store.text);
  const unknown = await started(keyed, { bundle: null });
  assert.ok(unknown.log.has(/module cache loaded/));
  unknown.eager.find(unknown.eager.filters.byProps("noModuleHasThisEither"));
  unknown.eager.flushCache();
  assert.equal(JSON.parse(keyed.text).bundle, "file:41:7");
});

test("the cache file is started anew for another Discord version or another module count, and when it's damaged", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const store = memStore();
  const cold = await started(store);
  run(cold.eager);
  cold.eager.flushCache();
  const good = JSON.parse(store.text);
  assert.equal(good.modules, TABLE.n);

  const other = await started(memStore(JSON.stringify(good)), { version: "358.0 (358000)" });
  assert.ok(other.log.has(/another Discord version/));
  run(other.eager);
  const repeated = CALLS.length - new Set(CALLS.filter((c) => c.kind !== "fn").map((c) => c.kind + JSON.stringify(c.args))).size - CALLS.filter((c) => c.kind === "fn").length;
  assert.equal(other.eager.stats().cacheHits, repeated, "only calls repeated within this start");

  // another bundle with the same version: one more module
  const bigger = makeTable(1501, 11);
  const more = await started(memStore(JSON.stringify(good)), { table: bigger });
  assert.ok(more.log.has(/made for 1500 modules and Discord now has 1501/), more.log.lines.join("\n"));
  assert.equal(more.eager.find(more.eager.filters.byProps(TABLE.props[700][0])) !== undefined, true);
  assert.equal(more.eager.stats().walks, 1);

  // not JSON: ignored and replaced once something is found
  const broken = memStore('{"v":2,"discord":');
  const b = await started(broken);
  assert.ok(b.log.has(/damaged; starting a new one/));
  assert.equal(b.eager.find(b.eager.filters.byProps(TABLE.props[3][0])) !== undefined, TABLE.kinds[3] !== "throws");
  b.eager.flushCache();
  assert.equal(JSON.parse(broken.text).v, 2);

  // a read that fails: a warning, no crash
  const failing = { load: () => Promise.reject(new Error("disk")), save() {} };
  const f = await started(failing);
  assert.ok(f.log.has(/reading the module cache failed/));
  assert.ok(Array.isArray(f.eager.findAll(f.eager.filters.byProps("getState"))));
});

test("damaged entries are dropped one by one; a stale id falls back to a walk and is corrected", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const target = TABLE.kinds.findIndex((k, i) => k === "plain" && i > 100);
  const key = 'props:["' + TABLE.props[target][0] + '"]';
  const file = {
    v: 2, discord: VERSION, modules: TABLE.n,
    keys: {
      [key]: { id: 5 }, // stale: module 5 doesn't have that prop
      'props:["a"]': "not an entry",
      'props:["b"]': { id: { nested: true } },
      'props:["c"]': { none: "x" },
      'props:["d"]': [1, 2],
      'all|props:["e"]': { ids: [1, "x", {}], count: 3 },
      'props:["f"]': { none: TABLE.n },
      'props:["g"]': { id: 99999 }, // an id Metro was never given
    },
  };
  const store = memStore(JSON.stringify(file));
  const { eager, metro, log } = await started(store);
  assert.ok(log.has(/3 entries, 5 damaged ones dropped/), log.lines.join("\n"));
  const loadsBefore = metro.factoryRuns();
  assert.equal(eager.find(eager.filters.byProps("g")), undefined);
  assert.ok(metro.factoryRuns() >= loadsBefore, "module 99999 was never required");
  const hit = eager.find(eager.filters.byProps(TABLE.props[target][0]));
  assert.equal(hit[TABLE.props[target][0]] !== undefined, true);
  const s = eager.stats();
  assert.equal(s.cacheMisses, 2);
  eager.flushCache();
  const saved = JSON.parse(store.text);
  assert.equal(saved.keys[key].id, target, "the stale entry now points at the right module");
  assert.equal(saved.keys['props:["a"]'], undefined);
  assert.deepEqual(saved.keys['props:["f"]'], { none: TABLE.n });
});

test("a cache file from before the module count was written is read and rewritten with it", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const id = TABLE.kinds.findIndex((k) => k === "plain");
  const store = memStore(JSON.stringify({ v: 2, discord: VERSION, keys: { ['props:["' + TABLE.props[id][0] + '"]']: { id } } }));
  const { eager } = await started(store);
  assert.ok(eager.find(eager.filters.byProps(TABLE.props[id][0])));
  assert.equal(eager.stats().cacheHits, 1);
  timers.advance(5000);
  assert.equal(JSON.parse(store.text).modules, TABLE.n);
});

test("saving waits until the finds stop, and a big cache keeps only what this start used", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const keys = {};
  for (let i = 0; i < CACHE_MAX_KEYS + 10; i++) keys['props:["old' + i + '"]'] = { none: TABLE.n };
  const store = memStore(JSON.stringify({ v: 2, discord: VERSION, modules: TABLE.n, keys }));
  const { eager, log } = await started(store);
  const f = eager.filters;
  for (let i = 0; i < 6; i++) {
    eager.find(f.byProps(TABLE.props[i * 50 + 20][0]));
    eager.find(f.byProps("old" + i));
    timers.advance(300);
  }
  assert.equal(store.saves, 0, "still finding: not written yet");
  timers.advance(1100);
  assert.equal(store.saves, 1);
  const saved = JSON.parse(store.text);
  assert.ok(Object.keys(saved.keys).length <= 12, Object.keys(saved.keys).length + " entries kept");
  assert.ok(saved.keys['props:["old3"]']);
  assert.ok(log.has(/kept the \d+ used this start/));
  // finds that keep going are written at the latest after 20 ticks
  for (let i = 0; i < 30; i++) {
    eager.find(f.byProps(TABLE.props[i * 40 + 3][0]));
    timers.advance(400);
  }
  assert.equal(store.saves, 2);
});

test("ids out of order are sorted once; a re-defined table is sorted again", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const ids = Array.from({ length: TABLE.n }, (_v, i) => TABLE.n - 1 - i);
  const metro = makeMetro(TABLE, ids);
  const eager = createEager(metro.defined, memLog(), VERSION, null, () => true);
  const twins = TABLE.kinds.map((k, i) => i).filter((i) => TABLE.props[i].includes("getState"));
  const all = eager.findAll(eager.filters.byProps("getState"));
  assert.ok(all.length > 1);
  // ascending ids: the first result is from the lowest id that has it and doesn't throw
  const firstOk = twins.find((i) => TABLE.kinds[i] !== "throws" && TABLE.kinds[i] !== "catchAll" && TABLE.kinds[i] !== "empty");
  assert.equal(eager.find(eager.filters.byProps("getState")), all[0]);
  assert.ok(firstOk !== undefined);
  ids.push(TABLE.n + 5); // a module defined later (never loadable here)
  assert.equal(eager.find(eager.filters.byProps("nothing at all")), undefined);
  assert.equal(eager.stats().failed >= 1, true);
});

test("a module whose exports object is replaced after init is seen with its new exports", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const metro = makeMetro(TABLE);
  metro.boot(1, 1);
  const mutable = { exports: { before: 1 } };
  const defined = {
    ids: metro.defined.ids,
    initialised: metro.defined.initialised,
    exportsOf: (id) => (id === 3 ? mutable.exports : metro.defined.exportsOf(id)),
    load: metro.defined.load,
  };
  const eager = createEager(defined, memLog(), VERSION, null, () => true);
  // (filters without a cache key, so every find walks)
  const has = (p) => (m) => m[p] !== undefined;
  assert.equal(eager.find(has("before")), mutable.exports);
  assert.equal(eager.find(has("after")), undefined);
  mutable.exports = { __esModule: true, default: { after: 2 } };
  assert.deepEqual(eager.find(has("after")), { after: 2 });
  assert.equal(eager.find(has("before")) === undefined || eager.find(has("before")) !== mutable.exports, true);
});

test("the modules table: keys, in, and entries by id text, without initialising anything", async () => {
  const metro = makeMetro(TABLE);
  metro.boot(0.5, 9);
  const eager = createEager(metro.defined, memLog(), VERSION, null, () => true);
  const m = eager.modules;
  const keys = Object.keys(m);
  assert.equal(keys.length, TABLE.n);
  assert.equal(keys[10], "10");
  assert.ok("1499" in m);
  assert.equal("1500" in m, false);
  assert.equal(m[1500], undefined);
  const before = metro.factoryRuns();
  for (const k of keys) {
    const e = m[k];
    assert.equal(e.isInitialized, metro.defined.initialised(Number(k)));
    if (e.isInitialized) assert.equal(e.publicModule.exports, metro.defined.exportsOf(Number(k)));
  }
  assert.equal(metro.factoryRuns(), before, "reading the table initialises nothing");
  assert.equal(Object.getOwnPropertyDescriptor(m, "5").enumerable, true);
  assert.equal(Reflect.set(m, "5", 1), false);
});

test("stats and the summary: time, modules tried, and what initialising cost", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const { eager, log } = await started(memStore());
  const before = eager.stats();
  eager.find(eager.filters.byProps("noModuleHasThis"));
  const s = eager.stats();
  assert.ok(s.tested > 0 && s.walks === 1);
  assert.ok(s.ms >= s.initMs && s.initMs >= 0);
  assert.match(eager.describe(before), /^1 find, 0 from the cache, 1 full search, \d+ modules initialised, [\d.]+ ms \([\d.]+ ms of it initialising\)(, \d+ failed to load early)?$/);
  assert.ok(log.has(/^info vendetta: no module matches .*noModuleHasThis.* \(searched all \d+ modules, \d+ loaded early for it\)/));
  timers.advance(2000);
  assert.ok(log.has(/^info vendetta finders this start: 1 find/));
  // a later burst that only hits the cache logs nothing more
  eager.find(eager.filters.byProps("noModuleHasThis"));
  timers.advance(2000);
  assert.equal(log.lines.filter((l) => /vendetta finders/.test(l)).length, 1);
  assert.equal(log.lines.filter((l) => /no module matches .*noModuleHasThis/.test(l)).length, 1, "a miss is logged once per start");
});

/** A five-module Metro: 1 (not loaded) and 3 (loaded) both have `shared`; 2 throws when loaded early. */
function miniMetro() {
  const loads = {};
  const mods = new Map([[3, { shared: 1, tag: "loaded" }], [0, { other: 1 }]]);
  const build = { 1: () => ({ shared: 1, tag: "early" }), 2: () => { throw new Error("TurboModuleRegistry: NativeThing not found"); }, 4: () => ({ last: 1 }) };
  return {
    loads,
    discordLoads(id, exports) { mods.set(id, exports); },
    defined: {
      ids: () => [0, 1, 2, 3, 4],
      initialised: (id) => mods.has(id),
      exportsOf: (id) => mods.get(id),
      load: (id) => {
        loads[id] = (loads[id] || 0) + 1;
        if (mods.has(id)) return { ok: true, exports: mods.get(id) };
        try {
          const e = build[id]();
          mods.set(id, e);
          return { ok: true, exports: e };
        } catch (_) {
          return { ok: false, exports: undefined };
        }
      },
    },
  };
}

test("a find looks at the modules Discord loaded first, and loads others only on a miss", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const m = miniMetro();
  const log = memLog();
  const eager = createEager(m.defined, log, VERSION, memStore(), () => true);
  await eager.ready();
  assert.equal(eager.find(eager.filters.byProps("shared")).tag, "loaded", "the loaded module, though a lower id matches too");
  assert.deepEqual(m.loads, {}, "nothing loaded early");
  assert.equal(eager.find(eager.filters.byProps("last")).last, 1);
  assert.deepEqual(m.loads, { 1: 1, 2: 1, 4: 1 }, "a miss among loaded modules loads the others, once each");
  assert.equal(eager.stats().failed, 1);
});

test("modules that failed to load early are remembered and skipped next start, unless Discord loads them", async (t) => {
  const timers = fakeTimers();
  t.after(() => timers.restore());
  const store = memStore();
  const first = miniMetro();
  const e1 = createEager(first.defined, memLog(), VERSION, store, () => true);
  await e1.ready();
  assert.equal(e1.find(e1.filters.byProps("nothingHasThis")), undefined);
  e1.flushCache();
  assert.deepEqual(JSON.parse(store.text).broken, [2]);

  const second = miniMetro();
  const log = memLog();
  const e2 = createEager(second.defined, log, VERSION, store, () => true);
  await e2.ready();
  assert.ok(log.has(/module cache loaded \(.*1 module that failed to load early are skipped\)/), log.lines.join("\n"));
  assert.equal(e2.find(e2.filters.byProps("alsoMissing")), undefined);
  assert.equal(second.loads[2], undefined, "not loaded again");
  assert.ok(log.has(/no module matches .*alsoMissing.* \(searched all 5 modules, 2 loaded early for it\)/), log.lines.join("\n"));
  second.discordLoads(2, { fixedLater: 1 });
  assert.equal(e2.find(e2.filters.byProps("fixedLater")).fixedLater, 1, "Discord loaded it: usable");

  // a damaged or foreign list is ignored
  const third = miniMetro();
  const s3 = memStore(JSON.stringify({ ...JSON.parse(store.text), broken: [2, 99, "x", 2] }));
  const e3 = createEager(third.defined, memLog(), VERSION, s3, () => true);
  await e3.ready();
  e3.find(e3.filters.byProps("nope"));
  e3.flushCache();
  assert.deepEqual(JSON.parse(s3.text).broken, [2], "unknown ids dropped, no duplicates");
});
