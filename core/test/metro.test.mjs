import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { createWorld } from "./helpers/harness.mjs";

function booted(bundleOptions) {
  return createWorld().loadCore().boot(bundleOptions);
}

test("tracks modules Discord initialises and boots normally", () => {
  const w = booted();
  assert.equal(w.T.mainRan, true);
  assert.equal(w.fushicho.ready, true);
  // every module main required, minus the one that throws and the excluded lazy/segment ones
  assert.ok(w.fushicho.metro.moduleCount >= 17, "moduleCount " + w.fushicho.metro.moduleCount);
  assert.equal(typeof w.fushicho.metro.moduleCount, "number");
});

test("Metro's own behaviour is unchanged: throwing module still throws, require helpers still there", () => {
  const w = booted();
  assert.equal(w.T.throwingModuleError, "module 11 is broken");
  // requiring it again rethrows the stored error, like Metro
  assert.throws(() => w.run(`__r(${IDS.throwing})`), /module 11 is broken/);
  // properties Metro set on metroRequire after publishing it are reachable through our wrapper
  assert.equal(typeof w.context.__r.importDefault, "function");
  assert.equal(w.run(`__r.importDefault(${IDS.esmComponent}).name`), "UserProfile");
  // the throwing module is not tracked
  assert.equal(w.fushicho.metro.find((e) => e && e.message === "module 11 is broken"), undefined);
});

test("filters: byProps, byName (incl. ES default), byStoreName", () => {
  const w = booted();
  const m = w.fushicho.metro;
  const rn = m.findByProps("ToastAndroid", "NativeModules");
  assert.ok(rn && "ToastAndroid" in rn);
  assert.equal(m.findByProps("ToastAndroid", "doesNotExist"), undefined);
  assert.equal(m.findByProps(), undefined, "no props never matches");
  assert.equal(m.findByName("UserProfile").name, "UserProfile");
  assert.equal(m.findModule(m.filters.byName("UserProfile")).helper, 1, "findModule returns the module's exports");
  assert.equal(m.findByStoreName("UserStore").getCurrentUser().id, "1");
  assert.equal(m.findByStoreName("NoSuchStore"), undefined);
  // the filter is cached and still verified
  assert.equal(m.findByStoreName("UserStore"), m.findByStoreName("UserStore"));
});

test("unusual exports: primitives, null, throwing Proxy, the global object", () => {
  const w = booted();
  const m = w.fushicho.metro;
  // custom filters see primitives
  assert.equal(m.find((e) => e === 42), 42);
  // the hostile proxy and the global-object export never crash a search
  assert.doesNotThrow(() => m.findAll(m.filters.byProps("anything")));
  assert.equal(m.findByProps("setTimeout"), undefined, "a module exporting globalThis must not match");
  const all = m.findAll(() => true);
  assert.ok(!all.includes(w.context), "global object is never returned");
  // a filter that throws counts as no match
  assert.equal(m.find(() => { throw new Error("bad filter"); }), undefined);
  assert.throws(() => m.find("not a function"), { name: "TypeError" });
});

test("a module whose exports throw on every read (hostile Proxy) is tracked without an error line", () => {
  // Looking for Discord's import tracker reads a property of each module's exports; a
  // throwing get trap used to escape and log "module tracking failed" at error level.
  const w = booted();
  assert.equal(w.logs(3).length, 0, w.logs(3).join("\n"));
  assert.ok(!w.hasLog(/module tracking failed/));
  assert.ok(w.fushicho.metro.moduleCount >= 17);
});

test("waitFor: immediate when loaded, lazy otherwise, once, cancellable", () => {
  const w = booted();
  const m = w.fushicho.metro;
  const seen = [];
  m.waitFor(m.filters.byProps("ToastAndroid"), (rn) => seen.push("now:" + typeof rn));
  assert.deepEqual(seen, ["now:object"]);

  const lazy = [];
  const cancelLazy = m.waitFor(m.filters.byProps("lazyThing"), (e) => lazy.push(e.lazyThing));
  const cancelled = [];
  const cancel = m.waitFor(m.filters.byProps("lazyThing"), () => cancelled.push(1));
  cancel();
  cancel(); // twice is fine
  assert.deepEqual(lazy, []);
  w.run(`__r(${IDS.lazy})`);
  assert.deepEqual(lazy, [true]);
  assert.deepEqual(cancelled, []);
  cancelLazy(); // after firing: no-op
  // a callback that throws is isolated
  assert.doesNotThrow(() => m.waitFor(m.filters.byProps("lazyThing"), () => { throw new Error("cb"); }));
  assert.ok(w.hasLog(/module callback failed/));
});

test("waitFor callback that throws while a module initialises doesn't break Discord's require", () => {
  const w = createWorld().loadCore();
  w.fushicho.metro.waitFor(w.fushicho.metro.filters.byProps("lazyThing"), () => { throw new Error("boom"); });
  w.boot();
  assert.equal(w.run(`__r(${IDS.lazy}).lazyThing`), true);
  assert.ok(w.hasLog(/module callback failed/, 3));
});

test("onEach sees existing and future matches until cancelled", () => {
  const w = booted();
  const m = w.fushicho.metro;
  const hits = [];
  const cancel = m.onEach((e) => e && (e.lazyThing || e.fromSegment), (e) => hits.push(Object.keys(e)[0]));
  w.run(`__r(${IDS.lazy})`);
  cancel();
  w.run(`__r(${IDS.segmentModule})`);
  assert.deepEqual(hits, ["lazyThing"]);
});

test("modules from a lazily loaded segment are tracked", () => {
  const w = booted();
  const got = [];
  w.fushicho.metro.waitFor(w.fushicho.metro.filters.byProps("fromSegment"), (e) => got.push(e.fromSegment));
  assert.equal(w.run(`__r(${IDS.segmentModule}).fromSegment`), true);
  assert.deepEqual(got, [true]);
});

for (const variant of [
  { name: "non-empty prefix, metro <= 0.87 (__r unprefixed)", opts: { prefix: "dc_", modern: false } },
  { name: "non-empty prefix, metro >= 0.88 (__r prefixed)", opts: { prefix: "dc_", modern: true } },
  { name: "empty prefix, metro >= 0.88", opts: { prefix: "", modern: true } },
]) {
  test("Metro global prefix: " + variant.name, () => {
    const w = booted(variant.opts);
    assert.equal(w.T.mainRan, true);
    assert.equal(w.fushicho.ready, true, "ready detected through the right __r");
    assert.ok(w.fushicho.metro.findByProps("ToastAndroid"));
    assert.ok(w.fushicho.metro.moduleCount >= 17);
  });
}

test("core loaded twice keeps the first copy and doesn't double-wrap", () => {
  const w = createWorld().loadCore();
  const first = w.fushicho;
  w.loadCore();
  assert.equal(w.fushicho, first);
  assert.ok(w.hasLog(/core loaded twice/));
  w.boot();
  const count = w.fushicho.metro.moduleCount;
  // each module seen exactly once
  assert.equal(w.fushicho.metro.findAll(w.fushicho.metro.filters.byProps("ToastAndroid")).length, 1);
  assert.ok(count >= 17);
});

test("bundle that ran before the core: warns, still becomes ready, later modules tracked", () => {
  const w = createWorld();
  w.loadBundle();
  w.loadCore();
  assert.ok(w.hasLog(/bundle ran before the core/));
  assert.equal(w.fushicho.ready, false);
  w.tick(0);
  assert.equal(w.fushicho.ready, true);
  assert.equal(w.fushicho.metro.moduleCount, 0);
  // segment modules defined later through the global define are seen
  w.run(`__r(${IDS.segmentModule})`);
  assert.equal(w.fushicho.metro.moduleCount, 1);
});

test("core runs without a native payload (no loader)", () => {
  const w = createWorld({ native: null }).loadCore().boot();
  assert.equal(w.fushicho.ready, true);
  assert.ok(w.hasLog(/no native payload/));
});

test("logging falls back to console, then print, when nativeLoggingHook is missing", () => {
  const w = createWorld();
  const lines = [];
  w.run("delete globalThis.nativeLoggingHook; delete globalThis.console;");
  w.context.print = (t) => lines.push("print:" + t);
  w.loadCore();
  assert.ok(lines.some((l) => /core 0\.1\.0(\+[0-9a-f]{7})? loaded/.test(l)), lines.join("\n"));
  w.context.console = { info: (t) => lines.push("console:" + t), warn: (t) => lines.push("console:" + t) };
  w.fushicho.log.info("hello", { a: 1 }, undefined, null);
  assert.ok(lines.includes('console:[Fushicho] hello {"a":1} undefined null'));
  // circular objects and throwing getters don't break logging
  const circ = {};
  circ.self = circ;
  assert.doesNotThrow(() => w.fushicho.log.warn(circ, new Proxy({}, { get() { throw new Error("x"); } })));
});

test("Hermes var semantics: empty prefix works; a non-empty prefix is reported, later segments still tracked", () => {
  const ok = booted({ hermesVars: true });
  assert.equal(ok.fushicho.ready, true);
  assert.ok(ok.fushicho.metro.moduleCount >= 17);

  // non-empty prefix + metro <= 0.87: we only learn the prefix at the first __r call
  const w = booted({ hermesVars: true, prefix: "dc_" });
  assert.equal(w.T.mainRan, true, "Discord still boots");
  assert.equal(w.fushicho.ready, true);
  assert.ok(w.hasLog(/Metro global prefix 'dc_'/, 3));
  assert.ok(w.hasLog(/no Discord modules were seen/, 3));
  w.run(`__r(${IDS.segmentModule})`);
  assert.equal(w.fushicho.metro.moduleCount, 1, "segment module defined after detection is tracked");
});

test("Hermes + prefix + metro >= 0.88 (prefixed __r): ready at the first timer after the bundle, no __r needed", async () => {
  // Reviewer's repro: before the fallback, mainRan was true but ready stayed false.
  // Metro's modules aren't visible here, so the bridge is reached the bridgeless way.
  const w = createWorld({ options: { nativeModuleLocation: "proxy" } }).loadCore();
  let started = 0;
  w.fushicho.plugins.register({ id: "p", start() { started++; } });
  w.boot({ hermesVars: true, prefix: "dc_", modern: true });
  assert.equal(w.T.mainRan, true, "Discord still boots");
  assert.equal(w.fushicho.ready, true, "ready at the first zero-delay timer");
  assert.equal(started, 1, "plugins start");
  assert.ok(w.hasLog(/Metro global prefix 'dc_'/, 3));
  assert.equal(w.fushicho.metro.moduleCount, 0, "modules defined before the prefix was known can't be seen");
  // the prefix is hooked now: a later segment module is seen
  w.run(`dc___r(${IDS.segmentModule})`);
  assert.equal(w.fushicho.metro.moduleCount, 1);
  assert.deepEqual({ ...w.fushicho.metro.findByProps("fromSegment") }, { fromSegment: true });
  // boot.ok is still sent, so the loader's crash-loop counter is reset
  w.tick(20000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
});

test("no Metro at all: degraded ready after a bounded wait, plugins start, boot.ok still sent", async () => {
  const w = createWorld({ options: { nativeModuleLocation: "proxy" } }).loadCore();
  let started = 0;
  w.fushicho.plugins.register({ id: "p", start() { started++; } });
  // timers appear (as React Native's InitializeCore would install them), but no Metro bundle runs
  w.run("__test.installTimers();");
  w.tick(14000);
  assert.equal(w.fushicho.ready, false, "keeps looking for Metro for a while");
  w.tick(2000);
  assert.equal(w.fushicho.ready, true);
  assert.equal(started, 1);
  assert.ok(w.hasLog(/module system \(Metro\) was not found .*starting anyway/, 2));
  assert.equal(w.fushicho.metro.find(() => true), undefined, "finders return nothing");
  assert.ok(!w.hasLog(/no Discord modules were seen/), "no second, louder message");
  w.tick(60000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
  w.tick(2500); // lets the debounced core.log write run
  await w.settle();
  assert.equal(w.T.timers.length, 0, "probing stopped");
});

test("timers that exist before the core: probes before the bundle don't mark ready", () => {
  const w = createWorld();
  w.run("__test.installTimers();");
  w.loadCore();
  w.tick(1000);
  assert.equal(w.fushicho.ready, false, "no Metro yet, still waiting");
  w.boot({ hermesVars: true, prefix: "dc_", modern: true });
  w.tick(250);
  assert.equal(w.fushicho.ready, true);
  assert.equal(w.T.mainRan, true);
});

// Old-architecture React Native installs timers with polyfillGlobal
// (Object.defineProperty with a lazy getter): the core's setTimeout accessor is
// replaced without its setter running, so only the bridge answer can start the
// Metro probe. With Hermes, a Metro prefix and metro >= 0.88, no `__r` is seen either.
for (const location of ["legacy", "proxy"]) {
  test("old architecture (timers via polyfillGlobal, bridge " + location + "): ready and boot.ok without __r", async () => {
    const w = createWorld({ options: { nativeModuleLocation: location, timersVia: "polyfillGlobal" } }).loadCore();
    let started = 0;
    w.fushicho.plugins.register({ id: "p", start() { started++; } });
    w.loadBundle({ hermesVars: true, prefix: "dc_", modern: true });
    assert.equal(w.T.mainRan, true);
    assert.equal(typeof Object.getOwnPropertyDescriptor(w.context, "setTimeout").get, "function", "timers came from polyfillGlobal");
    w.tick(0);
    assert.equal(w.fushicho.ready, false, "no timer path: the setter never ran");
    // React Native delivers the bridge answer in a later task, after the bundle.
    await w.settle();
    w.tick(0);
    assert.equal(w.fushicho.ready, true);
    assert.equal(started, 1);
    assert.ok(!w.hasLog(/was not found .*starting anyway/), "Metro was found, not degraded");
    w.tick(11000);
    await w.settle();
    assert.equal(w.T.bootOk, 1);
  });
}

test("old architecture without Metro: the bridge-started probe still reaches degraded ready and boot.ok", async () => {
  const w = createWorld({ options: { nativeModuleLocation: "proxy", timersVia: "polyfillGlobal" } }).loadCore();
  w.run("__test.installTimers();");
  await w.settle();
  w.tick(16000);
  assert.equal(w.fushicho.ready, true);
  assert.ok(w.hasLog(/module system \(Metro\) was not found .*starting anyway/, 2));
  w.tick(60000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
});

test("the probe started by both the timer path and the bridge answer runs once", async () => {
  const w = createWorld({ options: { nativeModuleLocation: "proxy" } }).loadCore();
  w.run("__test.installTimers();"); // plain assignment: the timer path starts the probe
  await w.settle(); // the bridge answer tries to start it again
  w.tick(16000);
  assert.equal(w.fushicho.ready, true);
  assert.equal(w.logs(2).filter((t) => /was not found .*starting anyway/.test(t)).length, 1);
  w.tick(60000);
  await w.settle();
  assert.equal(w.T.bootOk, 1);
  w.tick(2500); // lets the debounced core.log write run
  await w.settle();
  assert.equal(w.T.timers.length, 0, "no second probe loop left running");
});

// Every module Discord loads passes through here, so work per wait is multiplied by thousands.
test("a new module is prepared once, however many waits there are", () => {
  const w = booted();
  w.run(`
    __test.reads = { def: 0, probe: 0 };
    for (var i = 0; i < 20; i++) fushicho.metro.waitFor(function (e) { return e && e.neverThere === true; }, function () {});
    __d(function (g, r, d, a, m, x) {
      Object.defineProperty(x, "__esModule", { value: true });
      Object.defineProperty(x, "default", { enumerable: true, get: function () { __test.reads.def++; return function Counted() {}; } });
    }, 9101, []);
    __d(function (g, r, d, a, m) {
      m.exports = new Proxy({}, { get: function (t, k) { if (String(k).indexOf("fushicho") !== -1) __test.reads.probe++; return t[k]; } });
    }, 9102, []);
    __r(9101); __r(9102);
  `);
  assert.ok(w.T.reads.def <= 2, "default export read " + w.T.reads.def + " times");
  assert.ok(w.T.reads.probe <= 1, "catch-all check ran " + w.T.reads.probe + " times");
});

test("waits added or cancelled while a module is being handed out", () => {
  const w = booted();
  w.run(`
    __test.seen = [];
    var m = fushicho.metro, isNew = function (e) { return !!e && e.handedOut === true; };
    var cancelB;
    m.onEach(isNew, function () {
      __test.seen.push("a");
      cancelB();
      m.onEach(isNew, function (e) { __test.seen.push("late " + e.n); });
    });
    cancelB = m.onEach(isNew, function () { __test.seen.push("b"); });
    m.waitFor(isNew, function (e) { __test.seen.push("once " + e.n); });
    __d(function (g, r, d, a, mod) { mod.exports = { handedOut: true, n: 1 }; }, 9111, []);
    __d(function (g, r, d, a, mod) { mod.exports = { handedOut: true, n: 2 }; }, 9112, []);
    __r(9111); __r(9112);
  `);
  // The wait added in the callback sees module 1 once (it is already loaded), and 2 when it loads; b is cancelled in time.
  assert.deepEqual([...w.T.seen], ["a", "late 1", "once 1", "a", "late 1", "late 2", "late 2"]);
});

test("byProps finds what it found before the hints: inherited, getter and default props; null and undefined ones", () => {
  const w = booted();
  w.run(`
    __d(function (g, r, d, a, m) { function K() {} K.prototype.inheritedOne = function () {}; m.exports = new K(); }, 9121, []);
    __d(function (g, r, d, a, m, x) { x.__esModule = true; x.default = { onDefaultOnly: 1 }; }, 9122, []);
    __d(function (g, r, d, a, m) { m.exports = { isNull: null, isUndefined: undefined }; }, 9123, []);
    __d(function (g, r, d, a, m) { m.exports = Object.defineProperty({ other: 1 }, "throwsOnRead", { get: function () { throw new Error("no"); } }); }, 9124, []);
    __test.waited = [];
    ["inheritedOne", "onDefaultOnly", "isNull", "isUndefined", "throwsOnRead"].forEach(function (p) {
      fushicho.metro.waitFor(fushicho.metro.filters.byProps(p), function () { __test.waited.push(p); });
    });
    [9121, 9122, 9123, 9124].forEach(__r);
    __test.found = ["inheritedOne", "onDefaultOnly", "isNull", "isUndefined", "throwsOnRead"].filter(function (p) { return !!fushicho.metro.findByProps(p); });
  `);
  assert.deepEqual([...w.T.waited], ["inheritedOne", "onDefaultOnly", "isNull"]);
  assert.deepEqual([...w.T.found], ["inheritedOne", "onDefaultOnly", "isNull"]);
});

// A plugin made for another Discord version may search for a missing module on every render.
test("a search that found nothing isn't repeated over every module until something changed", () => {
  const w = booted();
  w.run(`
    __test.reads = 0;
    __test.clock = 1000000;
    Date.now = function () { return __test.clock; };
    __d(function (g, r, d, a, m) { m.exports = { get soonThere() { __test.reads++; return __test.value; } }; }, 9131, []);
    __d(function (g, r, d, a, m) { m.exports = { alsoLate: 1 }; }, 9132, []);
    __r(9131);
    __test.reads = 0;
  `);
  const find = (p) => w.run(`fushicho.metro.findByProps(${JSON.stringify(p)})`);
  for (let i = 0; i < 100; i++) assert.equal(find("soonThere"), undefined);
  assert.equal(w.T.reads, 1, "looked once");
  // Another search isn't affected, and a newly loaded module is found at once.
  assert.equal(find("alsoLate"), undefined);
  w.run("__r(9132)");
  assert.equal(find("alsoLate").alsoLate, 1);
  // An export that gets its value later is found, at most a second late.
  w.T.value = 7;
  w.T.clock += 1001;
  assert.equal(find("soonThere").soonThere, 7);
});

test("waitForPath: a wait cancelled by the callback before it isn't called", () => {
  const w = booted();
  w.run(`
    __d(function (g, r, d, a, m) { m.exports = { fileFinishedImporting: function () {} }; }, 9141, []);
    __d(function (g, r, d, a, m) { m.exports = { a: 1 }; r(9141).fileFinishedImporting("modules/x/X.tsx"); }, 9142, []);
    __r(9141);
    __test.hits = [];
    var second;
    fushicho.metro.waitForPath("modules/x/X.tsx", function () { __test.hits.push("first"); second(); });
    second = fushicho.metro.waitForPath("modules/x/X.tsx", function () { __test.hits.push("second"); });
    fushicho.metro.waitForPath("modules/x/X.tsx", function () { __test.hits.push("third"); });
    __r(9142);
  `);
  assert.deepEqual([...w.T.hits], ["first", "third"]);
});

test("onEach sees a module that loads while it goes through the ones already there", () => {
  const w = booted();
  w.run(`
    [9151, 9152, 9153].forEach(function (id) { __d(function (g, r, d, a, m) { m.exports = { nested: id }; }, id, []); });
    __r(9151);
    __test.hits = [];
    var stop = fushicho.metro.onEach(fushicho.metro.filters.byProps("nested"), function (e) {
      __test.hits.push(e.nested);
      if (e.nested === 9151) __r(9152); // as a lazy getter of Discord's does
    });
    stop();
    __r(9153);
  `);
  assert.deepEqual([...w.T.hits], [9151, 9152], "each once, and none after the cancel");
});

test("waitFor looks again after a search that found nothing, except in the same run of code", async () => {
  const w = booted();
  w.run(`
    __test.reads = 0;
    __d(function (g, r, d, a, m) { m.exports = { get gotLater() { __test.reads++; return __test.value; } }; }, 9161, []);
    __r(9161);
    __test.reads = 0; __test.hits = 0;
    __test.wait = function () { fushicho.metro.waitFor(fushicho.metro.filters.byProps("gotLater"), function () { __test.hits++; }); };
    for (var i = 0; i < 50; i++) __test.wait(); // as many plugins starting together
  `);
  assert.equal(w.T.reads, 1, "one search for all of them");
  await w.settle();
  w.T.value = 1; // the export gets its value after its module ran, and nothing else loads
  w.T.wait();
  assert.equal(w.T.hits, 1);
});
