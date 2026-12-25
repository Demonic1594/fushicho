// Newer cores (Settings > Fushicho > Updates). The loader does the work; this is what the user sees of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount } from "./helpers/harness.mjs";
import { pump } from "./helpers/vendetta.mjs";

const OLD = { version: "0.1.0+aaaaaaa", build: 100, source: "built-in" };
const NEW = { version: "0.1.0+bbbbbbb", build: 200, source: "update" };
const FRESH = { supported: true, note: null, builtIn: OLD, running: OLD, ready: null, checking: false, checkedAt: Date.now() - 3 * 3600e3 - 5000, newApp: false, appBuild: 300, error: null };

async function world(o = {}) {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config: o.config || DEFAULT_NATIVE.config }, options: o.options });
  w.T.update = o.update === undefined ? { ...FRESH } : o.update;
  w.loadCore();
  w.boot();
  await w.settle();
  for (let waited = 0; waited < (o.wait || 1000); waited += 1000) {
    w.tick(1000);
    await w.settle();
  }
  return w;
}
function open(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
}
const settle = async (w, m) => { await pump(w, 6); m.rerender(); };
const show = async (w, page) => { const m = open(w, page); await settle(w, m); return m; };
const press = async (w, m, key) => { const r = byKey(m.tree, key); assert.ok(r, key + " in " + labelsOf(m.tree).join(" | ")); r.props.onPress(); await settle(w, m); };
const text = (m, key) => { const r = byKey(m.tree, key); return r ? r.props.label + " / " + (r.props.subLabel || "") : ""; };
const all = (m) => JSON.stringify(collectElements(m.tree).map((e) => [e.props.label, e.props.subLabel, e.props.children]).flat(3));
const asked = (w) => w.T.bridgeCalls.map((c) => c.method).filter((m) => m.startsWith("update."));
const toasts = (w) => JSON.stringify(w.T.toasts || []);

test("the settings lead to the updates page, which says which core runs and when it last asked", async () => {
  const w = await world();
  const main = await show(w, "main");
  await press(w, main, "updates");
  assert.equal(w.T.navigation.pushes.at(-1).params.fushichoPage, "compat:updates");
  const m = await show(w, "compat:updates");
  assert.match(text(m, "update-now"), /Up to date.*0\.1\.0\+aaaaaaa/);
  assert.match(text(m, "update-check"), /Check now.*3 hours ago/);
  assert.equal(byKey(m.tree, "update-reload"), undefined);
  assert.equal(byKey(m.tree, "update-back"), undefined);
});

test("Check now asks the loader, shows that it works on it, and then what it found", async () => {
  const w = await world();
  const m = await show(w, "compat:updates");
  w.T.onUpdateCheck = () => { w.T.update = { ...w.T.update, checking: true }; };
  await press(w, m, "update-check");
  assert.ok(asked(w).includes("update.check"));
  assert.match(text(m, "update-check"), /Checking/);
  assert.equal(byKey(m.tree, "update-check").props.disabled, true);
  w.T.update = { ...FRESH, ready: NEW, checkedAt: Date.now() };
  w.tick(2000);
  await settle(w, m);
  assert.match(text(m, "update-reload"), /Reload Discord.*0\.1\.0\+bbbbbbb/);
  assert.doesNotMatch(text(m, "update-check"), /Checking/);
  const before = asked(w).length;
  w.tick(20000);
  await settle(w, m);
  assert.equal(asked(w).length, before, "it stops asking once the check is over");
  await press(w, m, "update-reload");
  assert.ok(w.T.bridgeCalls.some((c) => c.method === "app.reload") || w.T.reloads > 0);
});

test("a failed check says why in the settings", async () => {
  const w = await world({ update: { ...FRESH, error: "github.com answered 503" } });
  const m = await show(w, "compat:updates");
  assert.match(all(m), /github\.com answered 503/);
});

test("an update that runs can be taken back", async () => {
  const w = await world({ update: { ...FRESH, running: NEW } });
  const m = await show(w, "compat:updates");
  assert.match(text(m, "update-now"), /0\.1\.0\+bbbbbbb/);
  assert.match(text(m, "update-back"), /0\.1\.0\+aaaaaaa/);
  await press(w, m, "update-back");
  const alert = w.T.alerts.at(-1);
  assert.match(JSON.stringify(alert), /until a newer one/);
  assert.ok(!asked(w).includes("update.useBuiltIn"), "asks first");
  alert.buttons.find((b) => b.style === "destructive").onPress();
  await settle(w, m);
  assert.ok(asked(w).includes("update.useBuiltIn"));
});

test("why the built-in core runs instead is shown", async () => {
  const w = await world({ update: { ...FRESH, note: "Discord didn't start with the downloaded core twice, so it was removed; the built-in one is used" } });
  assert.match(all(await show(w, "compat:updates")), /didn't start with the downloaded core twice/);
});

test("the switch is kept where the loader reads it, and is on at first", async () => {
  const w = await world();
  const m = await show(w, "compat:updates");
  const row = byKey(m.tree, "update-auto");
  const sw = collectElements(row).concat(row).find((e) => e.props && typeof e.props.onValueChange === "function");
  assert.equal(sw.props.value, true);
  sw.props.onValueChange(false);
  w.tick(3000);
  await settle(w, m);
  assert.deepEqual(JSON.parse(JSON.stringify(w.savedConfig().updates)), { auto: false });
});

test("a new app is told about once, and the settings say where it is", async () => {
  const update = { ...FRESH, newApp: true };
  const w = await world({ update, wait: 90000 });
  assert.match(toasts(w), /new Fushicho app/);
  const m = await show(w, "compat:updates");
  assert.match(text(m, "update-app"), /new Fushicho app/i);
  await press(w, m, "update-app");
  assert.match(JSON.stringify(w.T.opened || []), /github\.com\/Demonic1594\/fushicho\/releases/);
  assert.match(all(await show(w, "main")), /new Fushicho app/i);
  const next = await world({ update, config: w.savedConfig(), wait: 90000 });
  assert.doesNotMatch(toasts(next), /new Fushicho app/);
});

test("the first start with a newer core says so once", async () => {
  const update = { ...FRESH, running: NEW };
  const w = await world({ update, wait: 90000 });
  assert.match(toasts(w), /updated.*0\.1\.0\+bbbbbbb/);
  const next = await world({ update, config: w.savedConfig(), wait: 90000 });
  assert.doesNotMatch(toasts(next), /updated/);
});

test("with an app from before updates, the page says that the new app is needed once", async () => {
  const w = await world({ update: null, wait: 90000 });
  const m = await show(w, "compat:updates");
  assert.match(all(m), /install the new Fushicho app once/i);
  assert.equal(byKey(m.tree, "update-check"), undefined);
  assert.equal(toasts(w).includes("update"), false);
});

test("an app that can't update says why", async () => {
  const w = await world({ update: { ...FRESH, supported: false, note: "this Fushicho wasn't built by GitHub, so it can't tell which core is newer" } });
  const m = await show(w, "compat:updates");
  assert.match(all(m), /wasn't built by GitHub/);
  assert.equal(byKey(m.tree, "update-check"), undefined);
});
