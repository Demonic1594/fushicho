// "Browse plugins" (the public plugin list inside Fushicho's settings) and
// "Check all for updates". The list and the plugins here are our own.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, labelsOf, mount } from "./helpers/harness.mjs";
import { pump } from "./helpers/vendetta.mjs";

const LIST = "https://plugins-list.pages.dev/plugins-data.json";
const MIRROR = "https://raw.githubusercontent.com/Purple-EyeZ/Plugins-List/main/src/plugins-data.json";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const CODE = `(function () { return { onLoad: function () {}, onUnload: function () {} }; })()`;
const base = (n) => `https://plugins.example.org/${n}/`;
const entry = (name, o = {}) => ({ name, description: name + " does a thing", authors: ["Tess", "Ada"], status: "working", sourceUrl: "https://github.com/x/y", installUrl: base(name.toLowerCase().replace(/ /g, "-")), warningMessage: "", ...o });
const manifest = (name, code = CODE) => JSON.stringify({ name, description: "test", authors: [{ name: "Tess", id: "1" }], main: "index.js", hash: sha(code) });

async function world(served) {
  const w = createWorld().loadCore();
  w.boot({});
  await w.settle();
  w.fetched = [];
  w.served = served;
  w.context.fetch = (url) => {
    w.fetched.push(url);
    const body = w.served[url];
    if (body instanceof Error) return Promise.reject(body);
    return Promise.resolve(body === undefined ? { status: 404, url, text: () => Promise.resolve("") } : { status: 200, url, text: () => Promise.resolve(body) });
  };
  return w;
}

function open(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
}
async function settle(w, m) {
  await pump(w, 3);
  m.rerender();
}
const type = (m, label, text) => { collectElements(m.tree).find((e) => e.props && e.props.label === label && typeof e.props.onChange === "function").props.onChange(text); m.rerender(); };
const browse = async (w) => { const m = open(w, "compat:vendetta-browse"); await settle(w, m); return m; };

test("Browse plugins: the list is fetched when the page opens, not before, and only once per session", async () => {
  const w = await world({ [LIST]: JSON.stringify([entry("Text Swap"), entry("Snow")]) });
  const plugins = open(w, "plugins");
  const row = byKey(plugins.tree, "vd-browse");
  assert.equal(row.props.label, "Browse plugins");
  assert.deepEqual(w.fetched, []);
  row.props.onPress();
  assert.ok(w.T.navigation.pushes.some((p) => JSON.stringify(p.params).includes("compat:vendetta-browse")));
  const m = await browse(w);
  const labels = labelsOf(m.tree);
  assert.ok(labels.includes("Text Swap") && labels.includes("Snow"), labels.join(" | "));
  assert.ok(labels.some((t) => /Text Swap does a thing/.test(t) && /Tess, Ada/.test(t)), labels.join(" | "));
  await browse(w);
  assert.deepEqual(w.fetched, [LIST]);
});

test("Browse plugins: broken ones are left out and counted, ones with trouble say so, search looks at name, description and author", async () => {
  const w = await world({ [LIST]: JSON.stringify([
    entry("Zeta"), entry("Snow"), entry("Old Thing", { status: "broken" }), entry("Shaky", { status: "warning", warningMessage: "Crashes when long pressing" }),
    entry("Pins", { description: "Keeps messages at hand", authors: ["Grace"] }),
  ]) });
  const m = await browse(w);
  let labels = labelsOf(m.tree);
  assert.ok(!labels.includes("Old Thing"));
  assert.ok(labels.some((t) => /1 marked as broken is not shown/.test(t)), labels.join(" | "));
  assert.ok(labels.some((t) => /Crashes when long pressing/.test(t)));
  const order = ["Pins", "Snow", "Zeta", "Shaky"].map((n) => labels.indexOf(n));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "working ones by name, then the shaky ones");
  for (const [text, hit] of [["zeta", "Zeta"], ["AT HAND", "Pins"], ["grace", "Pins"]]) {
    type(m, "Search plugins", text);
    labels = labelsOf(m.tree);
    assert.deepEqual(["Zeta", "Snow", "Pins", "Shaky"].filter((n) => labels.includes(n)), [hit], text);
  }
  type(m, "Search plugins", "nothing like this");
  assert.ok(labelsOf(m.tree).some((t) => /No plugin matches/.test(t)));
});

test("Browse plugins: tapping one opens the usual preview for it; nothing is installed until Install is tapped", async () => {
  const w = await world({ [LIST]: JSON.stringify([entry("Snow")]), [base("snow") + "manifest.json"]: manifest("Snow"), [base("snow") + "index.js"]: CODE });
  const m = await browse(w);
  byKey(m.tree, "p:" + base("snow")).props.onPress();
  assert.ok(w.T.navigation.pushes.some((p) => JSON.stringify(p.params).includes("compat:vendetta-add")));
  const add = open(w, "compat:vendetta-add");
  await settle(w, add);
  assert.ok(labelsOf(add.tree).includes("Install this plugin?"), labelsOf(add.tree).join(" | "));
  assert.ok(labelsOf(add.tree).some((t) => /runs inside Discord with your account/.test(t)));
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/")).length, 0);
  byKey(add.tree, "install").props.onPress();
  await settle(w, add);
  assert.equal(Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/vd-")).length, 1);
  // Installed ones say so in the list, and a later Add page starts empty again.
  const again = await browse(w);
  assert.ok(labelsOf(again.tree).some((t) => /^Installed/.test(t)), labelsOf(again.tree).join(" | "));
  const empty = open(w, "compat:vendetta-add");
  await settle(w, empty);
  assert.ok(labelsOf(empty.tree).includes("Plugin URL"));
});

test("Browse plugins: the copy on GitHub is used when the site doesn't answer; a failure shows why and can be retried", async () => {
  const w = await world({ [LIST]: new Error("offline"), [MIRROR]: JSON.stringify([entry("Snow")]) });
  assert.ok(labelsOf((await browse(w)).tree).includes("Snow"));

  const off = await world({ [LIST]: new Error("offline"), [MIRROR]: "<html>" });
  const m = await browse(off);
  assert.ok(labelsOf(m.tree).some((t) => /Couldn't load the list/.test(t)), labelsOf(m.tree).join(" | "));
  off.served = { [LIST]: JSON.stringify([entry("Snow")]) };
  byKey(m.tree, "retry").props.onPress();
  await settle(off, m);
  assert.ok(labelsOf(m.tree).includes("Snow"));
});

test("Browse plugins: entries that aren't usable are skipped, and long texts are cut", async () => {
  const w = await world({ [LIST]: JSON.stringify([
    null, 5, "x", {}, entry("No Url", { installUrl: undefined }), entry("Plain Http", { installUrl: "http://plugins.example.org/a/" }),
    entry("Script", { installUrl: "javascript:alert(1)" }), entry("", {}), entry("Odd", { authors: "Tess", description: { a: 1 }, status: 7 }),
    entry("Long", { description: "y".repeat(5000) }), entry("Snow"), entry("Snow"),
  ]) });
  const labels = labelsOf((await browse(w)).tree);
  for (const n of ["No Url", "Plain Http", "Script"]) assert.ok(!labels.includes(n), n);
  for (const n of ["Odd", "Long", "Snow"]) assert.equal(labels.filter((t) => t === n).length, 1, n);
  assert.ok(labels.every((t) => t.length < 600));
});

test("Browse plugins: a long list is shown in steps", async () => {
  const w = await world({ [LIST]: JSON.stringify(Array.from({ length: 100 }, (_, i) => entry("Plugin " + String(i).padStart(3, "0")))) });
  const m = await browse(w);
  const shown = () => labelsOf(m.tree).filter((t) => /^Plugin \d+$/.test(t)).length;
  assert.equal(shown(), 40);
  byKey(m.tree, "more").props.onPress();
  m.rerender();
  assert.equal(shown(), 80);
  type(m, "Search plugins", "plugin 09");
  assert.equal(shown(), 10);
});

test("Check all for updates: checks every Vendetta plugin, names those with an update and those that failed, installs nothing", async () => {
  const names = ["Alpha", "Beta", "Gamma"];
  const served = {};
  for (const n of names) Object.assign(served, { [base(n.toLowerCase()) + "manifest.json"]: manifest(n), [base(n.toLowerCase()) + "index.js"]: CODE });
  const w = await world(served);
  assert.equal(byKey(open(w, "plugins").tree, "vd-check-all"), undefined, "nothing to check without plugins");
  for (const n of names) {
    w.fushicho.plugins.installVendetta(base(n.toLowerCase()));
    await pump(w, 4);
  }
  const files = JSON.stringify(w.T.fs);
  const newer = CODE + "/* 2 */";
  w.served = { ...served, [base("beta") + "manifest.json"]: manifest("Beta", newer), [base("beta") + "index.js"]: newer, [base("gamma") + "manifest.json"]: undefined };
  const m = open(w, "plugins");
  byKey(m.tree, "vd-check-all").props.onPress();
  m.rerender();
  assert.ok(labelsOf(m.tree).some((t) => /Checking/.test(t)));
  await pump(w, 10);
  m.rerender();
  const labels = labelsOf(m.tree);
  assert.ok(labels.some((t) => /1 update available: Beta/.test(t)), labels.join(" | "));
  assert.ok(labels.some((t) => /Couldn't check Gamma/.test(t)), labels.join(" | "));
  assert.equal(JSON.stringify(w.T.fs), files, "nothing written");
});
