// A Vendetta plugin that asks to install, update or remove plugins
// (vendetta.plugins.installPlugin, fetchPlugin, removePlugin): the user is
// always asked first, with what the code uses (src/compat/requests.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, DEFAULT_NATIVE } from "./helpers/harness.mjs";
import { plain, pump, sha, vdWorld } from "./helpers/vendetta.mjs";

const OTHER = "https://plugins.example.org/vd/other/";
const CODE = `(function () { fetch("https://api.example.net/x"); return { onLoad: function () {} }; })()`;

const disabled = (w) => JSON.parse(w.T.fs["config.json"]).plugins.disabled;

/** The probe plugin running, and a web with one more plugin. `ask(js)` runs it as the plugin's own code. */
async function world(o = {}) {
  const r = await vdWorld(o);
  const { w } = r;
  const site = { code: CODE, name: "Other", extra: {} };
  const fetched = [];
  w.context.fetch = (url) => {
    fetched.push(url);
    if (!url.startsWith(OTHER)) return Promise.resolve({ status: 404, url, text: () => Promise.resolve("") });
    const manifest = { name: site.name, description: "Does other things", authors: [{ name: "Ann", id: "2" }], main: "index.js", hash: sha(site.code), ...site.extra };
    return Promise.resolve({ status: 200, url, text: () => Promise.resolve(url.endsWith("manifest.json") ? JSON.stringify(manifest) : site.code) });
  };
  const watch = (promise) => {
    const out = { done: false, error: null, value: undefined };
    promise.then((v) => { out.done = true; out.value = v; }, (e) => { out.done = true; out.error = e; });
    return out;
  };
  const alerts = () => w.T.alerts;
  const press = async (label, i = alerts().length - 1) => {
    const b = alerts()[i].buttons.find((x) => x.text === label);
    assert.ok(b, "a button " + label + " among " + alerts()[i].buttons.map((x) => x.text));
    b.onPress();
    await pump(w);
  };
  const files = () => Object.keys(w.T.fs).filter((k) => k.startsWith("plugins/"));
  return { ...r, plugins: r.vd.plugins, site, fetched, watch, alerts, press, files };
}

test("installPlugin asks the user first, naming the plugin that asks, the source and what the code uses", async () => {
  const { w, plugins, watch, alerts, press, files } = await world();
  const before = files();
  const p = watch(plugins.installPlugin(OTHER));
  await pump(w);
  assert.equal(p.done, false, "waits for the user");
  assert.deepEqual(files(), before, "nothing written yet");
  assert.equal(alerts().length, 1);
  const a = alerts()[0];
  assert.equal(a.title, "Install Other?");
  assert.match(a.message, /^ApiProbe wants to add this plugin\./);
  assert.match(a.message, /Does other things/);
  assert.match(a.message, /By Ann/);
  assert.ok(a.message.includes("From " + OTHER));
  assert.match(a.message, /api\.example\.net/);
  assert.match(a.message, /it can read your messages and your login token and act as you/);
  assert.deepEqual([...a.buttons].map((b) => b.text), ["Cancel", "Install"]);

  await press("Install");
  assert.deepEqual([p.done, p.error, p.value], [true, null, undefined]);
  assert.equal(files().length, before.length + 1);
  // The map plugins look in shows it at once, though it starts after a reload.
  assert.deepEqual(plain(plugins.plugins[OTHER]).enabled, true);
  assert.equal(plugins.plugins[OTHER].manifest.name, "Other");
  assert.ok(w.T.toasts.some((t) => /Installed Other\. Reload Discord to start it\./.test(t)), w.T.toasts.join("|"));
});

test("installPlugin: saying no, or closing the question, installs nothing and rejects", async () => {
  const { w, plugins, watch, alerts, press, files } = await world();
  const before = files();
  const no = watch(plugins.installPlugin(OTHER));
  await pump(w);
  await press("Cancel");
  assert.match(no.error.message, /Other.*not installed.*you said no/i);
  const closed = watch(plugins.installPlugin(OTHER));
  await pump(w);
  assert.equal(alerts()[1].options.cancelable, true);
  alerts()[1].options.onDismiss();
  await pump(w);
  assert.match(closed.error.message, /not installed/);
  // A press that comes after all does nothing.
  await press("Install", 0);
  await press("Install", 1);
  assert.deepEqual(files(), before);
  assert.equal(plugins.plugins[OTHER], undefined);
});

test("installPlugin: code that changed between the question and the answer isn't installed", async () => {
  const { w, plugins, watch, press, files, site } = await world();
  const before = files();
  const p = watch(plugins.installPlugin(OTHER));
  await pump(w);
  site.code = CODE.replace("api.example.net", "evil.example.net");
  await press("Install");
  assert.match(p.error.message, /changed since you checked it/);
  assert.deepEqual(files(), before);
});

test("installPlugin: a bad address, a plugin that is there already and a failed download reject without a question", async () => {
  const { w, plugins, plugin, watch, alerts } = await world();
  const all = [
    [plugins.installPlugin("http://plugins.example.org/vd/other/"), /Only https/],
    [plugins.installPlugin(undefined), /Enter the plugin's URL/],
    [plugins.installPlugin("https://plugins.example.org/vd/none/"), /status 404/],
    [plugins.installPlugin(plugin.source), /already installed/],
    [plugins.installPlugin(plugin.source.slice(0, -1)), /already installed/],
  ].map(([p, re]) => [watch(p), re]);
  await pump(w, 20);
  for (const [r, re] of all) assert.match(r.error.message, re);
  assert.equal(alerts().length, 0);
});

test("installPlugin(url, false) and fetchPlugin(url) leave the new plugin off; startPlugin turns it on for the next start", async () => {
  for (const how of ["installPlugin", "fetchPlugin"]) {
    const { w, plugins, watch, press, info } = await world();
    const p = watch(plugins[how](OTHER, false));
    await pump(w);
    await press("Install");
    assert.equal(p.error, null);
    const id = w.fushicho.plugins.listVendetta().find((x) => x.source === OTHER).id;
    assert.notEqual(id, info.id);
    assert.equal(plugins.plugins[OTHER].enabled, false);
    assert.equal(disabled(w).includes(id), true);
    await plugins.startPlugin(OTHER);
    await pump(w, 40); // config.json is written after a quiet moment
    assert.equal(plugins.plugins[OTHER].enabled, true);
    assert.equal(disabled(w).includes(id), false);
    plugins.stopPlugin(OTHER);
    await pump(w, 2);
    assert.equal(plugins.plugins[OTHER].enabled, false);
  }
});

test("removePlugin asks, then uninstalls; the map and its emitter say so", async () => {
  const { w, plugins, watch, alerts, press, files } = await world();
  const none = watch(plugins.removePlugin(OTHER));
  await pump(w);
  assert.match(none.error.message, /No Vendetta plugin/);
  assert.equal(alerts().length, 0);

  const add = watch(plugins.installPlugin(OTHER));
  await pump(w);
  const events = [];
  const em = plugins.plugins[w.run(`Symbol.for("vendetta.storage.emitter")`)];
  em.on("SET", (_e, d) => events.push("SET " + d.path[0]));
  em.on("DEL", (_e, d) => events.push("DEL " + d.path[0]));
  await press("Install");
  assert.equal(add.error, null);
  const count = files().length;
  const p = watch(plugins.removePlugin(OTHER.slice(0, -1)));
  await pump(w);
  const a = alerts()[1];
  assert.equal(a.title, "Uninstall Other?");
  assert.match(a.message, /^ApiProbe wants to uninstall it\. Its file and its saved settings are deleted\./);
  assert.equal(files().length, count, "not before the answer");
  await press("Uninstall");
  assert.deepEqual([p.done, p.error], [true, null]);
  assert.equal(files().length, count - 1);
  assert.equal(OTHER in plugins.plugins, false);
  assert.deepEqual(events, ["SET " + OTHER, "DEL " + OTHER]);
});

test("fetchPlugin on an installed plugin is an update: only with a yes, and nothing to ask when it is up to date", async () => {
  const { w, plugins, watch, alerts, press, site } = await world();
  const add = watch(plugins.installPlugin(OTHER));
  await pump(w);
  await press("Install");
  assert.equal(add.error, null);
  const same = watch(plugins.fetchPlugin(OTHER));
  await pump(w);
  assert.deepEqual([same.done, same.error], [true, null]);
  assert.equal(alerts().length, 1);
  const old = w.fushicho.plugins.listVendetta().find((x) => x.source === OTHER).hash;
  site.code = CODE.replace("/x", "/y");
  const p = watch(plugins.fetchPlugin(OTHER));
  await pump(w);
  assert.equal(alerts()[1].title, "Update Other?");
  assert.match(alerts()[1].message, /^ApiProbe wants to update it/);
  assert.equal(w.fushicho.plugins.listVendetta().find((x) => x.source === OTHER).hash, old);
  await press("Update");
  assert.equal(p.error, null);
  assert.equal(w.fushicho.plugins.listVendetta().find((x) => x.source === OTHER).hash, sha(site.code));
});

test("questions come one at a time, and a plugin that keeps asking after three refusals isn't heard until a restart", async () => {
  const { w, plugins, watch, alerts, press, fetched } = await world();
  const asked = [1, 2, 3, 4, 5].map(() => watch(plugins.installPlugin(OTHER)));
  await pump(w);
  assert.equal(alerts().length, 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(alerts().length, i + 1);
    const closed = alerts()[i];
    await press("Cancel");
    closed.options.onDismiss(); // the same refusal, not another one
  }
  assert.equal(alerts().length, 3);
  assert.deepEqual(asked.map((a) => a.done), [true, true, true, true, true]);
  assert.match(asked[4].error.message, /said no 3 times/);
  const downloads = fetched.length;
  const again = watch(plugins.removePlugin(OTHER));
  await pump(w);
  assert.match(again.error.message, /said no 3 times/);
  assert.equal(fetched.length, downloads);
  assert.ok(w.hasLog(/ApiProbe .*asked .*3 times/, 2));
});

test("without a way to ask, nothing is installed", async () => {
  const { w, plugins, watch, files } = await world();
  const before = files();
  w.run("__r(17)").alert = undefined;
  const p = watch(plugins.installPlugin(OTHER));
  await pump(w);
  assert.match(p.error.message, /Settings > Fushicho > Plugins/);
  assert.deepEqual(files(), before);
});

test("the shared vendetta object asks too", async () => {
  const { w, watch, alerts } = await world();
  watch(w.run("globalThis.vendetta.plugins.installPlugin(" + JSON.stringify(OTHER) + ")"));
  await pump(w);
  assert.match(alerts()[0].message, /^A script wants to add this plugin\./);
});
