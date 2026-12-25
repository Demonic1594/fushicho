// The plugin library: plugins built into the core (off until the user turns
// them on), and the ones in the repository's plugins/library folder that are
// browsed by the client they come from and downloaded one at a time.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { IDS } from "../helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount, repoRoot } from "../helpers/harness.mjs";
import { pump } from "../helpers/vendetta.mjs";

const BASE = "https://raw.githubusercontent.com/Demonic1594/fushicho/main/plugins/library/";
const LIB = join(repoRoot, "plugins", "library");
const builtIn = JSON.parse(readFileSync(join(LIB, "builtin.json"), "utf8"));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const plain = (v) => JSON.parse(JSON.stringify(v));

const code = (id, extra = "") => `typeof fushicho === "object" && fushicho.plugins.register({ id: ${JSON.stringify(id)}, name: "Row count", description: "Counts rows", version: "1.0.0", authors: ["Fushicho"], origin: { client: "vencord", plugin: "RowCount", by: ["Ada"] }, start() { __test.started = (__test.started || []).concat(${JSON.stringify(id)}); } });${extra}\n`;
const entry = (id, o = {}) => {
  const text = o.code || code(id);
  const { code: _c, ...rest } = o;
  return { id, name: "Row count", description: "Counts rows", client: id.split("-")[0], original: "RowCount", by: ["Ada"], version: "1.0.0", api: 1, size: Buffer.byteLength(text), sha256: sha(text), ...rest };
};
const index = (...plugins) => JSON.stringify({ format: 1, plugins });
const url = (id) => BASE + id.replace("-", "/") + ".js";

async function world(served = {}, o = {}) {
  const config = { ...DEFAULT_NATIVE.config, plugins: { disabled: [], settings: {}, ...(o.plugins || {}) } };
  const w = createWorld({ native: { ...DEFAULT_NATIVE, config, ...(o.native || {}) } }).loadCore();
  for (const f of o.files || []) w.run(f, "lib.js");
  w.boot({});
  await w.settle();
  w.fetched = [];
  w.served = served;
  w.context.fetch = (u) => {
    w.fetched.push(u);
    const body = w.served[u];
    if (body instanceof Error) return Promise.reject(body);
    return Promise.resolve(body === undefined ? { status: 404, url: u, text: () => Promise.resolve("404") } : { status: 200, url: u, text: () => Promise.resolve(body) });
  };
  return w;
}
function open(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
}
const settle = async (w, m) => { await pump(w, 4); if (m) m.rerender(); };
const show = async (w, page) => { const m = open(w, page); await settle(w, m); return m; };
const opened = (w) => { const p = w.T.navigation.pushes.at(-1); return p && JSON.stringify(p.params); };
const answer = async (w, m, label) => { w.T.alerts.at(-1).buttons.find((b) => b.text === label).onPress(); await settle(w, m); };
const type = (m, label, text) => { collectElements(m.tree).find((e) => e.props && e.props.label === label && typeof e.props.onChange === "function").props.onChange(text); m.rerender(); };
const info = (w, id) => plain([...w.fushicho.plugins.list()].find((p) => p.id === id) || null);

// ---------------------------------------------------------------- built in
test("built-in plugins are listed, off, and don't run until the user turns them on; the choice is kept", async () => {
  const w = await world();
  assert.ok(builtIn.length >= 8, "a few essentials");
  for (const id of builtIn) {
    const p = info(w, id);
    assert.ok(p, id);
    assert.equal(p.builtIn, true);
    assert.equal(p.enabled, false);
    assert.equal(p.running, false);
    assert.ok(p.name && p.description && p.origin.client && p.origin.plugin, id);
  }
  const id = builtIn[0];
  w.fushicho.plugins.setEnabled(id, true);
  assert.equal(info(w, id).running, true);
  w.tick(1000);
  await w.settle();
  assert.deepEqual(w.savedConfig().plugins.enabled, [id]);
  assert.deepEqual(w.savedConfig().plugins.disabled, []);

  const next = await world({}, { plugins: { enabled: [id] } });
  assert.equal(info(next, id).running, true);
  assert.equal(info(next, builtIn[1]).running, false);
  next.fushicho.plugins.setEnabled(id, false);
  next.tick(1000);
  await next.settle();
  assert.deepEqual(next.savedConfig().plugins.enabled, []);
});

test("built-in plugins: a file with the same id is used instead, and is on like any installed plugin", async () => {
  const id = builtIn[0];
  const w = await world({}, { files: [code(id)] });
  assert.equal(info(w, id).builtIn, false);
  assert.equal(info(w, id).name, "Row count");
  assert.equal(info(w, id).running, true);
  assert.deepEqual(plain(w.T.started), [id]);
});

test("built-in plugins: safe mode and 'turn off all plugins' hold for them too", async () => {
  const id = builtIn[0];
  const safe = await world({}, { plugins: { enabled: [id] }, native: { safeModeReason: "user" } });
  assert.equal(info(safe, id).running, false);
  const w = await world({}, { plugins: { enabled: [id], turnOffAll: true } });
  assert.equal(info(w, id).enabled, false);
  assert.equal(info(w, id).running, false);
});

test("Plugins page: built-in ones have their own group with switches; the rest of the page still says nothing is installed", async () => {
  const w = await world();
  const m = await show(w, "plugins");
  const labels = labelsOf(m.tree);
  assert.ok(labels.includes("Built into Fushicho"), labels.join(" | "));
  assert.ok(labels.includes("No plugins yet"));
  const row = byKey(m.tree, "p:" + builtIn[0]);
  assert.match(labelsOf(row).join("\n"), /After (Vencord|Aliucord|Bluecord|Unbound)'s \w+/);
  const sw = collectElements(row).find((e) => e.props && typeof e.props.onValueChange === "function");
  sw.props.onValueChange(true);
  assert.equal(info(w, builtIn[0]).running, true);
  type(m, "Search", info(w, builtIn[0]).name);
  assert.ok(byKey(m.tree, "p:" + builtIn[0]));
  assert.equal(byKey(m.tree, "p:" + builtIn.find((id) => info(w, id).name !== info(w, builtIn[0]).name)), undefined);
});

test("built-in plugins: their settings page opens while they are off", async () => {
  const w = await world();
  const withSettings = builtIn.find((id) => info(w, id).hasSettings);
  assert.ok(withSettings, "at least one essential has settings");
  const m = await show(w, "plugin:" + withSettings);
  assert.ok(!labelsOf(m.tree).includes("This plugin has no settings"), labelsOf(m.tree).join(" | "));
  assert.equal(info(w, withSettings).running, false);
});

// ---------------------------------------------------------------- browsing
test("library: fetched when its page opens, once per session, sorted by the client each plugin comes from", async () => {
  const w = await world({ [BASE + "index.json"]: index(entry("vencord-b", { name: "Bee" }), entry("vencord-a", { name: "Ant" }), entry("aliucord-a", { name: "Ant" }), entry("bluecord-x")) });
  const plugins = await show(w, "plugins");
  assert.deepEqual(w.fetched, []);
  byKey(plugins.tree, "library").props.onPress();
  assert.match(opened(w), /compat:library/);
  const m = await show(w, "compat:library");
  const text = (key) => labelsOf(byKey(m.tree, key)).join("\n");
  assert.match(text("client:vencord"), /Vencord[\s\S]*2 plugins/);
  assert.match(text("client:aliucord"), /Aliucord[\s\S]*1 plugin\b/);
  assert.match(text("client:bluecord"), /Bluecord/);
  assert.equal(byKey(m.tree, "client:unbound"), undefined, "nothing from Unbound in this list");
  assert.ok(byKey(m.tree, "client:vendetta"), "the public Vendetta-format list stays reachable from here");
  byKey(m.tree, "client:vencord").props.onPress();
  assert.match(opened(w), /compat:library-vencord/);
  const v = await show(w, "compat:library-vencord");
  assert.ok(byKey(v.tree, "lib:vencord-a") && byKey(v.tree, "lib:vencord-b"));
  assert.equal(byKey(v.tree, "lib:aliucord-a"), undefined);
  const names = labelsOf(v.tree).filter((t) => t === "Ant" || t === "Bee");
  assert.deepEqual(names, ["Ant", "Bee"], "by name");
  assert.match(labelsOf(byKey(v.tree, "lib:vencord-a")).join("\n"), /RowCount/);
  assert.deepEqual(w.fetched, [BASE + "index.json"]);
});

test("library: search goes over all clients, by name, description, original and author", async () => {
  const w = await world({ [BASE + "index.json"]: index(entry("vencord-a", { name: "Ant" }), entry("aliucord-a", { name: "Ant" }), entry("bluecord-x", { name: "Exact", description: "Clock times", original: "ShowTime", by: ["Blue"] })) });
  const m = await show(w, "compat:library");
  const hits = () => collectElements(m.tree).map((e) => e.props && e.props.key).filter((k) => /^lib:/.test(k || ""));
  assert.deepEqual(hits(), []);
  for (const [q, ids] of [["ant", ["lib:aliucord-a", "lib:vencord-a"]], ["CLOCK", ["lib:bluecord-x"]], ["showtime", ["lib:bluecord-x"]], ["blue", ["lib:bluecord-x"]], ["zzz", []]]) {
    type(m, "Search all plugins", q);
    assert.deepEqual([...new Set(hits())].sort(), ids, q);
  }
  assert.ok(labelsOf(m.tree).some((t) => /No plugin matches/.test(t)));
});

test("library: tapping one says what it is; Get downloads that one file, checks it and starts it at the next reload", async () => {
  const id = "vencord-row-count";
  const w = await world({ [BASE + "index.json"]: index(entry(id)), [url(id)]: code(id) });
  const m = await show(w, "compat:library-vencord");
  byKey(m.tree, "lib:" + id).props.onPress();
  const alert = w.T.alerts.at(-1);
  assert.match(alert.title + alert.message, /Row count/);
  assert.match(alert.message, /Vencord's RowCount/);
  assert.match(alert.message, /Ada/);
  assert.deepEqual(w.fetched, [BASE + "index.json"], "nothing is downloaded before Get");
  await answer(w, m, "Get");
  assert.deepEqual(w.fetched.slice(1), [url(id)]);
  assert.equal(w.T.fs["plugins/lib-" + id + ".js"], code(id));
  assert.equal(w.T.started, undefined, "downloaded code never runs in this session");
  assert.match(labelsOf(byKey(m.tree, "lib:" + id)).join("\n"), /[Ss]tarts after a reload/);
  assert.ok(byKey(m.tree, "lib-reload"), "a row to reload Discord");
  w.tick(1000);
  await w.settle();

  // After the reload: installed, running, with its origin, and gone again when removed.
  const saved = w.savedConfig().plugins;
  const next = await world({ [BASE + "index.json"]: index(entry(id)) }, { plugins: saved, files: [code(id)] });
  next.T.fs["plugins/lib-" + id + ".js"] = code(id);
  assert.equal(info(next, id).running, true);
  assert.equal(info(next, id).builtIn, false);
  const list = await show(next, "plugins");
  assert.match(labelsOf(byKey(list.tree, "p:" + id)).join("\n"), /After Vencord's RowCount/);
  const lib = await show(next, "compat:library-vencord");
  assert.match(labelsOf(byKey(lib.tree, "lib:" + id)).join("\n"), /Installed/);
  byKey(lib.tree, "lib:" + id).props.onPress();
  assert.match(opened(next), new RegExp("plugin:" + id));
  next.fushicho.plugins.setEnabled(id, true);
  next.run(`fushicho.plugins.list()`);
  const page = await show(next, "plugin:" + id);
  byKey(page.tree, "lib-remove").props.onPress();
  await answer(next, page, "Remove");
  assert.equal(next.T.fs["plugins/lib-" + id + ".js"], undefined);
  assert.equal(info(next, id), null);
  next.tick(1000);
  await next.settle();
  assert.equal(JSON.stringify(next.savedConfig().plugins).includes(id), false, "no trace left in the config");
});

test("library: a file that isn't the one in the list is refused, and nothing is written", async () => {
  const id = "vencord-row-count";
  const w = await world({ [BASE + "index.json"]: index(entry(id)), [url(id)]: code(id, "/* changed */") });
  const m = await show(w, "compat:library-vencord");
  byKey(m.tree, "lib:" + id).props.onPress();
  await answer(w, m, "Get");
  assert.equal(w.T.fs["plugins/lib-" + id + ".js"], undefined);
  assert.match(labelsOf(byKey(m.tree, "lib:" + id)).join("\n"), /doesn't match/);
  w.served[url(id)] = code(id);
  byKey(m.tree, "lib:" + id).props.onPress();
  await answer(w, m, "Get");
  assert.equal(w.T.fs["plugins/lib-" + id + ".js"], code(id));
});

test("library: an update is shown and only installed when asked for; Update all takes every one of them", async () => {
  const ids = ["vencord-row-count", "aliucord-row-count"];
  const newer = (id) => code(id, "/* 2 */");
  const served = { [BASE + "index.json"]: index(...ids.map((id) => entry(id, { version: "1.1.0", code: newer(id) }))) };
  for (const id of ids) served[url(id)] = newer(id);
  const lib = Object.fromEntries(ids.map((id) => [id, { version: "1.0.0", sha: sha(code(id)) }]));
  const w = await world(served, { plugins: { settings: { _library: { installed: lib } } }, files: ids.map((id) => code(id)) });
  for (const id of ids) w.T.fs["plugins/lib-" + id + ".js"] = code(id);
  const m = await show(w, "compat:library");
  assert.deepEqual(w.fetched, [BASE + "index.json"]);
  assert.match(labelsOf(byKey(m.tree, "lib-update-all")).join("\n"), /2 updates/);
  byKey(m.tree, "lib-update-all").props.onPress();
  await settle(w, m);
  await settle(w, m);
  for (const id of ids) assert.equal(w.T.fs["plugins/lib-" + id + ".js"], newer(id));
  assert.equal(byKey(m.tree, "lib-update-all"), undefined);
  const page = await show(w, "plugin:" + ids[0]);
  assert.match(labelsOf(page.tree).join("\n"), /after a reload/i);
});

test("library: problems with the list are said plainly and can be retried", async () => {
  const w = await world({});
  const m = await show(w, "compat:library");
  assert.match(labelsOf(m.tree).join("\n"), /Couldn't load[\s\S]*(isn't public|not found)/);
  w.served[BASE + "index.json"] = index(entry("vencord-a"));
  byKey(m.tree, "retry").props.onPress();
  await settle(w, m);
  assert.ok(byKey(m.tree, "client:vencord"));
  for (const bad of ["<html>", "[]", JSON.stringify({ format: 1 }), JSON.stringify({ format: 99, plugins: [] })]) {
    const b = await world({ [BASE + "index.json"]: bad });
    assert.ok(byKey((await show(b, "compat:library")).tree, "retry"), bad);
  }
});

test("library: entries that don't fit are left out; one for a newer Fushicho says so and can't be got", async () => {
  const w = await world({ [BASE + "index.json"]: index(
    entry("vencord-ok"), null, 5, entry("vencord-../../evil"), entry("other-client"), entry("vencord-nohash", { sha256: "zz" }), entry("vencord-big", { size: 9e9 }),
    entry("vencord-mismatch", { client: "aliucord" }), entry("vencord-noname", { name: 7 }), entry("vencord-ok"), entry("vencord-new", { api: 99 }), entry("vencord-long", { description: "y".repeat(9000) }),
  ) });
  const m = await show(w, "compat:library-vencord");
  const keys = [...new Set(collectElements(m.tree).map((e) => e.props && e.props.key).filter((k) => /^lib:/.test(k || "")))].sort();
  assert.deepEqual(keys, ["lib:vencord-long", "lib:vencord-new", "lib:vencord-ok"]);
  assert.ok(labelsOf(m.tree).every((t) => t.length < 700));
  assert.match(labelsOf(byKey(m.tree, "lib:vencord-new")).join("\n"), /newer Fushicho/);
  byKey(m.tree, "lib:vencord-new").props.onPress();
  assert.ok(!(w.T.alerts.at(-1)?.buttons || []).some((b) => b.text === "Get"));
});

test("library: a built-in plugin in the list opens its page instead of downloading it", async () => {
  const w = await world({ [BASE + "index.json"]: index(entry(builtIn[0])) });
  const m = await show(w, "compat:library-" + builtIn[0].split("-")[0]);
  assert.match(labelsOf(byKey(m.tree, "lib:" + builtIn[0])).join("\n"), /Built in/);
  byKey(m.tree, "lib:" + builtIn[0]).props.onPress();
  assert.match(opened(w), new RegExp("plugin:" + builtIn[0]));
});

test("library: a record without its file (deleted by hand) can be got again", async () => {
  const id = "vencord-row-count";
  const w = await world({ [BASE + "index.json"]: index(entry(id)) }, { plugins: { settings: { _library: { installed: { [id]: { version: "1.0.0", sha: sha(code(id)) } } } } } });
  const m = await show(w, "compat:library-vencord");
  assert.doesNotMatch(labelsOf(byKey(m.tree, "lib:" + id)).join("\n"), /Installed/);
  byKey(m.tree, "lib:" + id).props.onPress();
  assert.ok(w.T.alerts.at(-1).buttons.some((b) => b.text === "Get"));
});

test("library: the index in the repository matches the plugin files", async () => {
  assert.ok(existsSync(join(LIB, "index.json")));
  const { buildIndex } = await import("../../scripts/library.mjs");
  assert.equal(readFileSync(join(LIB, "index.json"), "utf8"), buildIndex().json, "run: node core/scripts/library.mjs");
  assert.equal(readFileSync(join(LIB, "README.md"), "utf8"), buildIndex().readme, "run: node core/scripts/library.mjs");
});

test("library: after a start in safe mode an installed plugin still counts as installed, also once safe mode is off", async () => {
  const id = "vencord-row-count";
  const e = entry(id);
  const w = await world({ [BASE + "index.json"]: index(e) }, {
    native: { safeModeReason: "crash-loop" },
    plugins: { settings: { _library: { installed: { [id]: { version: e.version, sha: e.sha256 } } } } },
  });
  w.fushicho.app.setSafeMode(false);
  const m = await show(w, "compat:library-vencord");
  assert.match(byKey(m.tree, "lib:" + id).props.subLabel, /\nInstalled$/);
});

// ------------------------------------------------- updating by itself, going back
const V2 = (id) => code(id, "/* new */").replace('version: "1.0.0"', 'version: "1.1.0"');
const installedOld = (id) => ({ files: [code(id)], plugins: { settings: { _library: { installed: { [id]: { version: "1.0.0", sha: sha(code(id)) } } } } } });
/** Discord open for a while, in steps so that requests and saves get through. */
const wait = async (w, s) => { for (let i = 0; i < s; i++) { w.tick(1000); await w.settle(); } };
const saved = (w) => plain(w.savedConfig().plugins.settings._library);

test("library: an update comes by itself, runs after a reload, and the version before is kept", async () => {
  const id = "vencord-row-count";
  const w = await world({ [BASE + "index.json"]: index(entry(id, { version: "1.1.0", code: V2(id) })), [url(id)]: V2(id) }, installedOld(id));
  w.T.fs["plugins/lib-" + id + ".js"] = code(id);
  await wait(w, 20);
  assert.deepEqual(w.fetched, [], "not while Discord is still busy starting");
  await wait(w, 120);
  assert.deepEqual(w.fetched, [BASE + "index.json", url(id)]);
  assert.equal(w.T.fs["plugins/lib-" + id + ".js"], V2(id));
  assert.equal(w.T.fs["library/before/" + id + ".js"], code(id));
  assert.match(JSON.stringify(w.T.toasts), /updated Row count\. Reload Discord/);
  assert.equal(info(w, id).version, "1.0.0", "nothing is swapped while it runs");
  await wait(w, 600);
  assert.equal(w.fetched.length, 2, "asked once in this time");
});

test("library: nothing is asked for when no plugin came from the library, it was asked a short time ago, or it is turned off", async () => {
  const id = "vencord-row-count";
  const served = { [BASE + "index.json"]: index(entry(id, { version: "1.1.0", code: V2(id) })), [url(id)]: V2(id) };
  const none = await world(served);
  await wait(none, 200);
  assert.deepEqual(none.fetched, []);

  const recent = installedOld(id);
  recent.plugins.settings._library.checkedAt = Date.now() - 3600e3;
  const w = await world(served, recent);
  await wait(w, 200);
  assert.deepEqual(w.fetched, []);

  const off = await world(served, installedOld(id));
  const m = await show(off, "compat:library");
  const row = byKey(m.tree, "lib-auto");
  const sw = collectElements(row).concat(row).find((e) => e.props && typeof e.props.onValueChange === "function");
  assert.equal(sw.props.value, true);
  sw.props.onValueChange(false);
  await wait(off, 200);
  assert.deepEqual(off.fetched, [BASE + "index.json"], "only what the page itself reads");
  assert.equal(saved(off).auto, false);
});

test("library: a plugin can go back to the version before, and stays there until a newer one than the one it left", async () => {
  const id = "vencord-row-count";
  const first = await world({ [BASE + "index.json"]: index(entry(id, { version: "1.1.0", code: V2(id) })), [url(id)]: V2(id) }, installedOld(id));
  first.T.fs["plugins/lib-" + id + ".js"] = code(id);
  await wait(first, 150);

  const w = await world(first.served, { files: [V2(id)], plugins: plain(first.savedConfig().plugins) });
  Object.assign(w.T.fs, plain(first.T.fs));
  let m = await show(w, "plugin:" + id);
  const row = byKey(m.tree, "lib-back");
  assert.match(row.props.label, /1\.0\.0/);
  row.props.onPress();
  await answer(w, m, "Go back");
  await wait(w, 3);
  assert.equal(w.T.fs["plugins/lib-" + id + ".js"], code(id));
  assert.equal(saved(w).installed[id].version, "1.0.0");
  m.rerender();
  assert.ok(byKey(m.tree, "lib-reload"));

  // The next day it isn't updated to the same version again…
  const config = plain(w.savedConfig().plugins);
  config.settings._library.checkedAt = 0;
  const later = await world(first.served, { files: [code(id)], plugins: config });
  Object.assign(later.T.fs, plain(w.T.fs));
  await wait(later, 150);
  assert.equal(later.T.fs["plugins/lib-" + id + ".js"], code(id));
  // …unless asked for by hand, and a newer one comes by itself again.
  m = await show(later, "plugin:" + id);
  assert.ok(byKey(m.tree, "lib-update"));
  const v3 = V2(id).replace("1.1.0", "1.2.0");
  config.settings._library.checkedAt = 0;
  const third = await world({ [BASE + "index.json"]: index(entry(id, { version: "1.2.0", code: v3 })), [url(id)]: v3 }, { files: [code(id)], plugins: config });
  Object.assign(third.T.fs, plain(w.T.fs));
  await wait(third, 150);
  assert.equal(third.T.fs["plugins/lib-" + id + ".js"], v3);
});

test("library: no update while Fushicho looks for a bad plugin; a plugin that is blamed says which version it can go back to", async () => {
  const id = "vencord-row-count";
  const served = { [BASE + "index.json"]: index(entry(id, { version: "1.1.0", code: V2(id) })), [url(id)]: V2(id) };
  const search = installedOld(id);
  search.plugins.settings._finder = { search: { order: [id], lo: -1, hi: 1, on: 0, step: 1 } };
  const w = await world(served, search);
  await wait(w, 200);
  assert.deepEqual(w.fetched, []);

  const blamed = await world(served, { files: [V2(id)], plugins: { settings: {
    _library: { checkedAt: Date.now(), installed: { [id]: { version: "1.1.0", sha: sha(V2(id)), before: { version: "1.0.0", sha: sha(code(id)) } } } },
    _finder: { good: [id + "@1.0.0"], loop: true } } } });
  assert.equal(info(blamed, id).enabled, false);
  assert.match(info(blamed, id).error, /go back to version 1\.0\.0/);
});

test("library: in safe mode nothing updates by itself; removing a plugin removes its version before too", async () => {
  const id = "vencord-row-count";
  const served = { [BASE + "index.json"]: index(entry(id, { version: "1.1.0", code: V2(id) })), [url(id)]: V2(id) };
  const safe = await world(served, { ...installedOld(id), files: [], native: { safeModeReason: "user" } });
  await wait(safe, 200);
  assert.deepEqual(safe.fetched, []);

  const w = await world(served, installedOld(id));
  w.T.fs["plugins/lib-" + id + ".js"] = code(id);
  await wait(w, 150);
  assert.ok(w.T.fs["library/before/" + id + ".js"]);
  const m = await show(w, "plugin:" + id);
  byKey(m.tree, "lib-remove").props.onPress();
  await answer(w, m, "Remove");
  await wait(w, 3);
  assert.equal(w.T.fs["library/before/" + id + ".js"], undefined);
});
