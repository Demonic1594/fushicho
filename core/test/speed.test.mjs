// How long plugins' hooks take (patcher.ts measures a sample of the calls,
// speed.ts puts it in words): shown on a plugin's page and in the diagnostics.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, createWorld, mount } from "./helpers/harness.mjs";
import { loadSrc, memLog } from "./helpers/unit.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));

/** A patcher with a clock that only moves when a hook "works", and a count of how often it is read. */
async function lab(random = () => 0.5) {
  const { createPatcherCore } = await loadSrc("src/patcher.ts");
  const c = { now: 0, reads: 0 };
  const core = createPatcherCore(memLog(), undefined, { clock: () => { c.reads++; return c.now; }, random });
  const work = (ms) => () => { c.now += ms; };
  return { core, c, work };
}

test("each plugin's own time per call, also when several patch one function", async () => {
  const { core, c, work } = await lab();
  const o = { f: () => { c.now += 100; return 1; } };
  core.create("plugin a").before(o, "f", work(2));
  core.create("plugin b").after(o, "f", work(5));
  core.create("tweak x").after(o, "f", work(50));
  for (let i = 0; i < 5000; i++) o.f();
  const [a] = core.timings("plugin a");
  const [b] = core.timings("plugin b");
  assert.equal(a.what, "f");
  assert.ok(Math.abs(a.calls - 5000) <= 101, "about the number of calls: " + a.calls);
  assert.equal(a.ms / a.calls, 2);
  assert.equal(b.ms / b.calls, 5);
  assert.equal(b.worst, 5);
  assert.deepEqual(core.timings("tweak x"), [], "only plugins");
  assert.ok(c.reads < 5000 / 10, "most calls aren't timed: " + c.reads);
});

test("an instead hook's time leaves out the function it replaces, and what other plugins do in it", async () => {
  const { core, c } = await lab();
  const o = { f: () => { c.now += 100; } };
  core.create("plugin inner").instead(o, "f", (args, original) => { c.now += 1; original(args); c.now += 2; });
  core.create("plugin outer").instead(o, "f", (args, original) => { c.now += 4; try { original(args); } finally { original(args); } });
  for (let i = 0; i < 100; i++) o.f();
  const each = (owner) => { const [t] = core.timings(owner); return t.ms / t.calls; };
  assert.equal(each("plugin outer"), 4);
  assert.equal(each("plugin inner"), 6, "it ran twice per call");
});

test("a function called a few times is measured from its first call; a slow first call doesn't count for later ones", async () => {
  const { core, c } = await lab();
  let first = true;
  const o = { send: () => {} };
  core.create("plugin a").before(o, "send", () => { c.now += first ? 90 : 1; first = false; });
  o.send();
  assert.deepEqual(plain(core.timings("plugin a")), [{ what: "send", calls: 1, ms: 90, worst: 90 }]);
  for (let i = 0; i < 20000; i++) o.send();
  const [t] = core.timings("plugin a");
  assert.ok(t.ms / t.calls < 1.1, "about 1 ms each: " + t.ms / t.calls);
  assert.equal(t.worst, 90);
});

test("many short-lived patched objects count as one function, sampled too", async () => {
  let seed = 1;
  const { core, c, work } = await lab(() => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; });
  const p = core.create("plugin a");
  for (let i = 0; i < 100000; i++) {
    const o = { type: function Card() {} };
    p.after(o, "type", work(1));
    o.type();
  }
  const list = core.timings("plugin a");
  assert.equal(list.length, 1);
  assert.equal(list[0].what, "Card", "a component goes by its own name");
  assert.ok(Math.abs(list[0].calls - 100000) < 15000, "right on average: " + list[0].calls);
  assert.ok(c.reads < 100000 / 20, String(c.reads));
});

test("measuring changes nothing: results, errors, hooks that throw; a new run starts from nothing", async () => {
  const { core, c } = await lab();
  const o = { f: (x) => { if (x < 0) throw new Error("own"); return x; } };
  const p = core.create("plugin a");
  p.before(o, "f", (args) => { c.now += 1; return [args[0] + 1]; });
  p.after(o, "f", (args, r) => r * 2);
  p.instead(o, "f", (args, original) => { const r = original(args); if (args[0] === 8) throw new Error("late"); return r; });
  for (let i = 0; i < 60; i++) { // timed calls and others
    assert.equal(o.f(3), 8);
    assert.equal(o.f(7), 16);
    assert.throws(() => o.f(-5), /own/);
  }
  assert.ok(core.timings("plugin a").length);
  core.create("plugin a");
  assert.deepEqual(core.timings("plugin a"), []);
});

test("in words: what is slowed down and by how much, or that nothing is", async () => {
  const { describeSpeed } = await loadSrc("src/speed.ts");
  const t = (what, calls, each, worst) => ({ what, calls, ms: calls * each, worst: worst || each });
  const minute = 60000;
  assert.equal(describeSpeed([], minute), null);
  for (const [times, slow, text] of [
    [[t("generate", 1200, 2.04, 14)], true, "Slows drawing messages by about 2 ms each (1200 so far, at worst 14 ms)"],
    [[t("generate", 1, 30)], true, "Slows drawing messages by about 30 ms each (1 so far)"],
    [[t("updateRows", 40, 5)], true, "Slows updates of the message list by about 5 ms each (40 so far)"],
    [[t("getRole", 50, 1.26)], true, "Slows Discord's getRole by about 1.3 ms each time (50 so far)"],
    // Quick, but asked for all the time.
    [[t("getChannel", 120000, 0.03)], true, "Takes about 6% of Discord's time in Discord's getChannel (120000 calls)"],
    [[t("generate", 900, 0.04), t("sendMessage", 2, 0.3)], false, "No noticeable slowdown: drawing messages, less than 0.1 ms each; sending messages, about 0.3 ms each"],
    // Two slow ones: the one that takes most time comes first.
    [[t("sendMessage", 3, 40), t("generate", 1000, 1.5)], true, "Slows drawing messages by about 1.5 ms each (1000 so far). Slows sending messages by about 40 ms each (3 so far)"],
  ]) {
    assert.deepEqual(describeSpeed(times, minute), { slow, text });
  }
});

const open = (w, page) => {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
};

test("shown on the plugin's page, in the plugin list for a slow one, and in the shared diagnostics", async () => {
  const w = createWorld();
  w.run("globalThis.nativePerformanceNow = function () { return __test.clock || 0; };");
  w.loadCore();
  w.run(`
    __test.target = { generate: function () {}, quick: function () {} };
    fushicho.plugins.register({ id: "slow", name: "Slow one", version: "1.0.0", start: function (api) { api.patcher.after(__test.target, "generate", function () { __test.clock = (__test.clock || 0) + 25; }); } });
    fushicho.plugins.register({ id: "fast", name: "Fast one", start: function (api) { api.patcher.after(__test.target, "quick", function () {}); } });
    fushicho.plugins.register({ id: "idle", name: "Idle one", start: function () {} });
  `);
  w.boot();
  assert.equal(byKey(open(w, "plugin:slow").tree, "speed"), undefined, "nothing measured yet");
  w.run("for (var i = 0; i < 40; i++) { __test.target.generate(); __test.target.quick(); }");
  const row = byKey(open(w, "plugin:slow").tree, "speed", "TableRow");
  assert.match(row.props.subLabel, /^Slows drawing messages by about 25 ms each \(\d+ so far\)/);
  assert.match(byKey(open(w, "plugin:fast").tree, "speed", "TableRow").props.subLabel, /^No noticeable slowdown/);
  assert.equal(byKey(open(w, "plugin:idle").tree, "speed"), undefined);
  const list = open(w, "plugins").tree;
  assert.match(byKey(list, "p:slow", "TableRow").props.subLabel, /Running · Slows drawing messages by about 25 ms each/);
  assert.doesNotMatch(byKey(list, "p:fast", "TableRow").props.subLabel, /slow/i);
  byKey(open(w, "logs").tree, "diag-share", "TableRow").props.onPress();
  await w.settle();
  const text = w.T.shared.at(-1).message;
  assert.match(text, /^- slow "Slow one" 1\.0\.0: on, running, speed: generate \d+x 25 ms \(worst 25\)$/m);
  assert.match(text, /^- fast .*speed: quick \d+x 0 ms/m);
  assert.match(text, /^- idle "Idle one" \?: on, running$/m);
  assert.equal(w.fushicho.plugins.speed("slow")[0].what, "generate");
});

test("a hook that fails while it is timed is still logged once and counted, and can be removed in its own call", async () => {
  const { createPatcherCore } = await loadSrc("src/patcher.ts");
  const log = memLog();
  let errors = 0;
  const core = createPatcherCore(log, () => { errors++; }, { clock: () => 0, random: () => 0.5 });
  const o = { f: () => 1 };
  core.create("plugin a").after(o, "f", () => { throw new Error("broken"); });
  for (let i = 0; i < 300; i++) assert.equal(o.f(), 1);
  assert.equal(errors, 300);
  assert.equal(log.lines.length, 3, "in full, then at 10 and 100");
  let ran = 0;
  const second = {};
  core.create("plugin b").after(o, "f", () => { second.undo(); });
  second.undo = core.create("plugin c").after(o, "f", () => { ran++; });
  o.f();
  assert.equal(ran, 0);
});
