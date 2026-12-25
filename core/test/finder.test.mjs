// Finding the plugin that causes a problem (Settings > Fushicho), and what happens after crashes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount } from "./helpers/harness.mjs";
import { pump } from "./helpers/vendetta.mjs";

const plugin = (id, version = "1.0.0") => ({ id, version });
const IDSET = ["a", "b", "c", "d", "e"];

/** One start of Discord with these plugin files. */
async function start(o = {}) {
  const native = { ...DEFAULT_NATIVE, config: o.config || DEFAULT_NATIVE.config, ...(o.native || {}) };
  const w = createWorld({ native });
  if (o.config) w.T.fs["config.json"] = JSON.stringify(o.config);
  w.loadCore();
  w.ran = [];
  const skipped = native.safeModeReason || native.config.safeMode;
  if (!skipped) {
    for (const p of o.plugins || IDSET.map((id) => plugin(id))) {
      w.fushicho.plugins.register({ id: p.id, name: "Plugin " + p.id.toUpperCase(), version: p.version, start: () => { w.ran.push(p.id); }, stop: () => { w.ran.splice(w.ran.indexOf(p.id), 1); } });
    }
  }
  w.boot();
  await w.settle();
  for (let t = 0; t < (o.crashes ? 1000 : 14000); t += 1000) { w.tick(1000); await w.settle(); }
  return w;
}
/** What is on disk: the last write that reached the loader. */
const next = (w, o = {}) => start({ ...o, config: w.savedConfig() });
function open(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
}
const show = async (w, page) => { const m = open(w, page); await pump(w, 4); m.rerender(); return m; };
const press = async (w, m, key) => { const r = byKey(m.tree, key); assert.ok(r, key + " in " + labelsOf(m.tree).join(" | ")); r.props.onPress(); await pump(w, 6); w.tick(3000); await w.settle(); };
const all = (m) => JSON.stringify(collectElements(m.tree).map((e) => [e.props.label, e.props.subLabel, e.props.children]).flat(3));
const off = (w) => Array.from(w.savedConfig().plugins.disabled);
async function begin(w) {
  await press(w, await show(w, "plugins"), "finder");
  const alert = w.T.alerts.at(-1);
  alert.buttons.at(-1).onPress();
  await pump(w, 6); w.tick(3000); await w.settle();
}
/** Answers the question of this start as a user whose problem comes from `bad(running)`. */
async function answer(w, still) {
  const reloads = w.T.reloads;
  await press(w, await show(w, "main"), still ? "finder-yes" : "finder-no");
  assert.equal(w.T.reloads, reloads + 1, "the next step starts with a reload");
}

for (const culprit of IDSET) {
  test("it finds plugin " + culprit + " by halves, and leaves the others and the user's switches alone", async () => {
    let w = await start();
    assert.deepEqual(w.ran, IDSET);
    await begin(w);
    assert.equal(w.T.reloads, 1);
    let steps = 0;
    const tried = [];
    for (;;) {
      w = await next(w);
      const m = await show(w, "main");
      if (!byKey(m.tree, "finder-yes")) break;
      assert.ok(++steps <= 4, "1 start without plugins and 3 halvings are enough for 5 plugins");
      assert.deepEqual(off(w), [], "the switches stay as they are");
      tried.push(w.ran.join(""));
      await answer(w, w.ran.includes(culprit));
    }
    assert.equal(tried[0], "", "first without any plugin");
    assert.deepEqual(off(w), [culprit]);
    assert.deepEqual(w.ran, IDSET.filter((x) => x !== culprit), "the others run again");
    const m = await show(w, "main");
    assert.match(all(m), new RegExp("Plugin " + culprit.toUpperCase()));
    await press(w, m, "finder-done");
    assert.equal(byKey((await show(w, "main")).tree, "finder-found"), undefined);
  });
}

test("two plugins that only fail together: the one whose absence fixes it is found", async () => {
  let w = await start();
  await begin(w);
  for (;;) {
    w = await next(w);
    if (!byKey((await show(w, "main")).tree, "finder-yes")) break;
    await answer(w, w.ran.includes("b") && w.ran.includes("d"));
  }
  assert.deepEqual(off(w), ["d"]);
});

test("a problem without any plugin on isn't a plugin's", async () => {
  let w = await start();
  await begin(w);
  w = await next(w);
  assert.deepEqual(w.ran, []);
  await answer(w, true);
  w = await next(w);
  assert.deepEqual(w.ran, IDSET);
  assert.deepEqual(off(w), []);
  assert.match(all(await show(w, "main")), /isn't one of your plugins/i);
});

test("each step says what to do, and it can be stopped", async () => {
  let w = await start();
  await begin(w);
  w = await next(w);
  assert.match(JSON.stringify(w.T.toasts), /Settings > Fushicho/);
  const list = await show(w, "plugins");
  assert.match(all(list), /while Fushicho looks/);
  const m = await show(w, "main");
  assert.match(all(m), /Step 1 of 4/);
  await press(w, m, "finder-stop");
  w = await next(w);
  assert.deepEqual(w.ran, IDSET);
  assert.equal(byKey((await show(w, "main")).tree, "finder-yes"), undefined);
});

test("a crash during a step is the answer: the next start goes on by itself", async () => {
  let w = await start();
  await begin(w);
  w = await next(w);
  await answer(w, false); // without plugins it was gone; now a and b run
  let config = w.savedConfig();
  w = await start({ config, crashes: true });
  assert.deepEqual(w.ran, ["a", "b"]);
  config = w.savedConfig();
  w = await start({ config, native: { lastStartCrashed: true } });
  assert.deepEqual(w.ran, ["a"], "half of those");
  assert.match(all(await show(w, "main")), /Step 3 of 4/);
  assert.match(JSON.stringify(w.T.toasts), /crashed/);
});

test("crashes that end in safe mode count too, and the answer there leaves safe mode", async () => {
  let w = await start();
  await begin(w);
  w = await next(w);
  await answer(w, false);
  w = await start({ config: w.savedConfig(), native: { safeModeReason: "crash-loop" } });
  assert.deepEqual(w.ran, []);
  assert.match(JSON.stringify(w.T.toasts), /Restart|Reload/);
  w = await next(w);
  assert.deepEqual(w.ran, ["a"]);

  // With safe mode turned on by hand, the question is about the start before.
  const config = w.savedConfig();
  config.safeMode = true;
  w = await start({ config, native: { safeModeReason: "user" } });
  await answer(w, true);
  assert.equal(w.savedConfig().safeMode, false);
  w = await next(w);
  assert.deepEqual(off(w), ["a"]);
});

test("a plugin that is new when Discord starts to crash is turned off by itself", async () => {
  let w = await start();
  const files = [...IDSET.map((id) => plugin(id)), plugin("fresh")];
  w = await start({ config: w.savedConfig(), plugins: files, crashes: true });
  assert.ok(w.ran.includes("fresh"));
  w = await start({ config: w.savedConfig(), native: { safeModeReason: "crash-loop" } });
  w = await next(w, { plugins: files });
  assert.deepEqual(w.ran, IDSET);
  assert.deepEqual(off(w), ["fresh"]);
  assert.match(JSON.stringify(w.T.toasts), /Plugin FRESH/);
  assert.match(all(await show(w, "plugins")), /Turned off.*crash/);
  // The note stays until the user tries again.
  w = await next(w, { plugins: files });
  assert.match(all(await show(w, "plugins")), /Turned off.*crash/);
  w.fushicho.plugins.setEnabled("fresh", true);
  w.tick(3000); await w.settle();
  w = await next(w, { plugins: files });
  assert.doesNotMatch(all(await show(w, "plugins")), /Turned off.*crash/);
  assert.ok(w.ran.includes("fresh"));
});

test("an updated plugin counts as new; plugins that worked before are left on", async () => {
  let w = await start();
  const files = IDSET.map((id) => plugin(id, id === "c" ? "2.0.0" : "1.0.0"));
  w = await start({ config: w.savedConfig(), native: { safeModeReason: "crash-loop" } });
  w = await next(w, { plugins: files });
  assert.deepEqual(off(w), ["c"]);

  w = await start({ config: w.savedConfig(), plugins: files }); // works
  w = await start({ config: w.savedConfig(), native: { safeModeReason: "crash-loop" } });
  w = await next(w, { plugins: files });
  assert.deepEqual(off(w), ["c"], "nothing new: nothing turned off");
});

test("without a start that worked, no plugin is blamed", async () => {
  let w = await start({ native: { safeModeReason: "crash-loop" } });
  assert.ok(byKey((await show(w, "main")).tree, "finder"), "but the search is offered");
  w = await next(w);
  assert.deepEqual(off(w), []);
  assert.deepEqual(w.ran, IDSET);
});

test("a plugin installed or turned on during a search waits until it is over", async () => {
  let w = await start();
  await begin(w);
  w = await next(w, { plugins: [...IDSET, "late"].map((id) => plugin(id)) });
  await answer(w, false);
  w = await next(w, { plugins: [...IDSET, "late", "later"].map((id) => plugin(id)) });
  assert.ok(!w.ran.includes("later"));
  w.fushicho.plugins.setEnabled("e", true);
  assert.ok(!w.ran.includes("e"));
});
