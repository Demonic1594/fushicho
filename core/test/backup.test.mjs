// Backups (Settings > Fushicho > Backup): everything Fushicho keeps on the phone, in one file and back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount } from "./helpers/harness.mjs";
import { pump } from "./helpers/vendetta.mjs";

/** Discord's native file module, and the one behind Android's "save as" and "open" dialogs, as Discord 357.17 has them. */
const NATIVE = `(function () {
  globalThis.nativeModuleProxy = globalThis.nativeModuleProxy || {};
  var C = "/data/user/0/com.discord/cache/", source = null;
  var P = globalThis.__phone = { cache: {}, saved: [], pickText: null, cancel: false };
  function no() { var e = new Error("user canceled the document picker"); e.code = "OPERATION_CANCELED"; return Promise.reject(e); }
  nativeModuleProxy.NativeFileModule = {
    writeFile: function (dir, path, text, how) { if (dir !== "cache" || how !== "utf8") throw new Error("dir"); P.cache[path] = text; return Promise.resolve(C + path); },
    readFile: function (path, how) { return path.indexOf(C) || how !== "utf8" ? Promise.reject(new Error("no such file " + path)) : Promise.resolve(P.cache[path.slice(C.length)]); },
    removeFile: function (dir, path) { delete P.cache[path]; return Promise.resolve(true); },
  };
  nativeModuleProxy.RNDocumentPicker = {
    saveDocument: function (o) { if (P.cancel) return no(); source = o; return Promise.resolve({ uri: "content://x/1" }); },
    writeDocuments: function (o) {
      if (o.uri !== "content://x/1" || source.sourceUris[0].indexOf("file://" + C)) throw new Error("uri");
      if (!P.saveError) P.saved.push({ name: source.fileName, type: source.mimeType, text: P.cache[decodeURIComponent(source.sourceUris[0].slice(7 + C.length))] });
      return Promise.resolve([{ uri: "content://x/1", name: source.fileName, error: P.saveError || null }]);
    },
    pick: function () { return P.cancel ? no() : Promise.resolve([{ uri: "content://x/1", name: "b.json", size: P.pickSize || (P.pickText || "").length, error: null }]); },
    keepLocalCopy: function (o) {
      if (o.destination !== "cachesDirectory" || o.files[0].uri !== "content://x/1") throw new Error("copy");
      P.cache["6f0a-uuid/" + o.files[0].fileName] = P.pickText;
      return Promise.resolve([{ status: "success", sourceUri: "content://x/1", localUri: "file://" + C + "6f0a-uuid/" + encodeURIComponent(o.files[0].fileName) }]);
    },
  };
})()`;

const CONFIG = {
  safeMode: false, devCore: false, tweaks: { noTrack: false }, themes: { on: "ocean-1", list: [{ key: "ocean-1", name: "Ocean", source: "" }] },
  plugins: { disabled: ["b"], enabled: ["vencord-translate"], settings: { a: { greeting: "hi" }, _finder: { step: 2 }, _updates: { core: 5 }, _library: { installed: { "unbound-x": { version: "1.0.0", sha: "0" } } } } },
};
const HOME = {
  "plugins/a.js": "A", "plugins/lib-unbound-x.js": "X", "vendetta/storage/one.json": "{\"k\":1}", "themes/ocean-1.json": "{\"name\":\"Ocean\"}", "themes/active.json": "{}", "looks/icons.json": "[]",
  "library/before/unbound-x.js": "X0", "logs/core.log": "private", "fonts/active.json": "{}", "fonts/f/0.ttf": "bytes", "vendetta/metro-cache.json": "{}", "update/state": "x",
};
async function phone(o = {}) {
  const config = o.config || JSON.parse(JSON.stringify(DEFAULT_NATIVE.config));
  const w = createWorld({ native: { ...DEFAULT_NATIVE, ...(o.native || {}), config } });
  Object.assign(w.T.fs, { "config.json": JSON.stringify(config) }, o.files || {});
  w.loadCore();
  if (o.plugin) o.plugin(w);
  if (!o.noDialogs) w.run(NATIVE);
  w.boot();
  await w.settle();
  w.tick(1000);
  await w.settle();
  w.phone = w.run("globalThis.__phone");
  return w;
}
function open(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T);
}
const settle = async (w, m) => { await pump(w, 40); m.rerender(); };
const show = async (w, page = "compat:backup") => { const m = open(w, page); await settle(w, m); return m; };
const press = async (w, m, key) => { const r = byKey(m.tree, key); assert.ok(r, key + " in " + labelsOf(m.tree).join(" | ")); r.props.onPress(); await settle(w, m); };
const answer = async (w, m, yes = true) => { const a = w.T.alerts.at(-1); a.buttons.at(yes ? -1 : 0).onPress?.(); await settle(w, m); };
const toasts = (w) => JSON.stringify(w.T.toasts || []);
const all = (m) => JSON.stringify(collectElements(m.tree).map((e) => [e.props.label, e.props.subLabel, e.props.children]).flat(3));
const kept = (w) => Object.fromEntries(Object.entries(w.T.fs).filter(([k]) => /^(plugins|vendetta\/(storage|files|mmkv)|themes|looks|library)\//.test(k)));
async function backup(o = { config: CONFIG, files: HOME }) {
  const w = await phone(o);
  await press(w, await show(w), "backup-save");
  return w.phone.saved[0].text;
}
async function restore(w, text, yes = true) {
  w.phone.pickText = text;
  const m = await show(w);
  const asked = w.T.alerts.length;
  await press(w, m, "backup-restore");
  if (w.T.alerts.length > asked) await answer(w, m, yes);
  return m;
}

test("a backup is one file with plugins, settings, themes and icons, saved where you choose", async () => {
  const w = await phone({ config: CONFIG, files: HOME });
  const main = await show(w, "main");
  await press(w, main, "backup");
  assert.equal(w.T.navigation.pushes.at(-1).params.fushichoPage, "compat:backup");
  const m = await show(w);
  await press(w, m, "backup-save");
  const [file] = w.phone.saved;
  assert.match(file.name, /^fushicho-backup-\d{4}-\d\d-\d\d\.json$/);
  assert.equal(file.type, "application/json");
  assert.match(toasts(w), /Saved as fushicho-backup-/);
  const b = JSON.parse(file.text);
  assert.equal(b.fushicho, "backup");
  assert.equal(file.name, "fushicho-backup-" + b.made + ".json", "one day in both");
  assert.deepEqual(Object.keys(b.files).sort(), ["library/before/unbound-x.js", "looks/icons.json", "plugins/a.js", "plugins/lib-unbound-x.js", "themes/active.json", "themes/ocean-1.json", "vendetta/storage/one.json"]);
  assert.equal(b.config.plugins.settings.a.greeting, "hi");
  assert.deepEqual(b.config.plugins.enabled, ["vencord-translate"]);
  for (const own of ["safeMode", "devCore"]) assert.equal(own in b.config, false, own);
  for (const own of ["_finder", "_updates"]) assert.equal(own in b.config.plugins.settings, false, own);
  assert.deepEqual(Object.keys(w.phone.cache), [], "no copy of your keys is left in Discord's cache");
});

test("what a plugin saved a moment ago is in the backup too", async () => {
  let storage;
  const w = await phone({ plugin: (w) => w.fushicho.plugins.register({ id: "late", name: "Late", version: "1.0.0", start(api) { storage = api.storage; } }) });
  const m = await show(w);
  storage.set("n", 41);
  await press(w, m, "backup-save");
  assert.equal(JSON.parse(w.phone.saved[0].text).config.plugins.settings.late.n, 41);
});

test("restoring on another phone gives the same plugins, settings and themes, and restarts Discord", async () => {
  const text = await backup();
  const w = await phone({ config: { ...DEFAULT_NATIVE.config, devCore: true, plugins: { disabled: [], enabled: [], settings: { old: { x: 1 }, _updates: { core: 9 } } } }, files: { "plugins/old.js": "OLD", "themes/red-1.json": "{}", "fonts/active.json": "{\"v\":1}" } });
  const m = await show(w);
  w.phone.pickText = text;
  await press(w, m, "backup-restore");
  const ask = w.T.alerts.at(-1);
  assert.match(ask.message, /2 plugins/);
  assert.match(ask.message, /1 theme/);
  assert.match(ask.message, /only .*made yourself/i);
  assert.equal(w.T.fs["plugins/old.js"], "OLD", "nothing changes before the answer");
  await answer(w, m);
  const { "logs/core.log": _l, "fonts/active.json": _f, "fonts/f/0.ttf": _t, "vendetta/metro-cache.json": _m, "update/state": _u, ...expected } = HOME;
  assert.deepEqual(kept(w), expected);
  assert.equal(w.T.fs["fonts/active.json"], "{\"v\":1}", "fonts stay as they are");
  const c = w.savedConfig();
  assert.equal(c.plugins.settings.a.greeting, "hi");
  assert.equal(c.plugins.settings.old, undefined);
  assert.equal(c.themes.on, "ocean-1");
  assert.equal(c.tweaks.noTrack, false);
  assert.equal(c.devCore, true, "stays this phone's own");
  assert.equal(c.plugins.settings._updates.core, 9);
  assert.equal(w.T.restarts, 1);
  assert.deepEqual(Object.keys(w.phone.cache), [], "the copy of the file is gone");
});

test("a plugin that saves while the backup is put back can't write its old settings over it", async () => {
  const text = await backup();
  let storage;
  const w = await phone({ plugin: (w) => w.fushicho.plugins.register({ id: "a", name: "A", version: "1.0.0", start(api) { storage = api.storage; } }) });
  await restore(w, text);
  storage.set("greeting", "from before");
  w.tick(5000);
  await w.settle();
  assert.equal(w.savedConfig().plugins.settings.a.greeting, "hi");
});

test("the last restore can be undone", async () => {
  const text = await backup();
  const before = { "plugins/old.js": "OLD" };
  const w = await phone({ config: { ...DEFAULT_NATIVE.config, plugins: { disabled: [], enabled: [], settings: { old: { x: 1 } } } }, files: before });
  assert.equal(byKey((await show(w)).tree, "backup-undo"), undefined);
  await restore(w, text);
  const next = await phone({ config: w.savedConfig(), files: { ...w.T.fs } });
  const m = await show(next);
  await press(next, m, "backup-undo");
  await answer(next, m);
  assert.deepEqual(kept(next), before);
  assert.deepEqual(next.savedConfig().plugins.settings.old, { x: 1 });
  assert.equal(next.T.restarts, 1);
  const third = await phone({ config: next.savedConfig(), files: { ...next.T.fs } });
  assert.ok(byKey((await show(third)).tree, "backup-undo"), "undoing can be undone as well");
});

test("when a file can't be written, everything is as before", async () => {
  const text = await backup();
  const w = await phone({ files: { "plugins/old.js": "OLD" } });
  const before = [kept(w), { ...w.savedConfig(), plugins: { disabled: [], enabled: [], settings: {} } }];
  w.run(`(function () { var T = __test, r = T.fileReaderModule.readAsDataURL, n = 0; T.fileReaderModule.readAsDataURL = function (m) { var c = m.fushicho; if (c && c.method === "fs.write" && c.args[0] === "themes/ocean-1.json") return Promise.resolve({ error: "disk full" }); return r.apply(this, arguments); }; })()`);
  await restore(w, text);
  assert.match(toasts(w), /disk full/);
  assert.match(toasts(w), /as before/);
  assert.deepEqual([kept(w), w.savedConfig()], before);
  assert.equal(w.T.restarts, 0);
  assert.equal(byKey((await show(w)).tree, "backup-undo"), undefined, "there is nothing to undo");
  w.fushicho.storage.set("n", 1);
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig().plugins.settings._shared.n, 1, "saving works again");
});

test("a file that isn't a backup is refused with the reason, and a changed one can't reach other files", async () => {
  const good = JSON.parse(await backup());
  const w = await phone({ files: { "plugins/old.js": "OLD" } });
  for (const [text, why] of [
    ["not json", /isn't a Fushicho backup/], ["[]", /isn't a Fushicho backup/], [JSON.stringify({ settings: {}, quickCss: "" }), /isn't a Fushicho backup/], [JSON.stringify({ ...good, config: 5 }), /isn't a Fushicho backup/],
    [JSON.stringify({ ...good, v: 2 }), /newer Fushicho/],
  ]) {
    const n = w.T.alerts.length;
    await restore(w, text);
    assert.match(JSON.stringify((w.T.toasts || []).at(-1)), why);
    assert.equal(w.T.alerts.length, n);
  }
  assert.equal(w.T.fs["plugins/old.js"], "OLD");
  const odd = { "../fushicho.js": "1", "fushicho.js": "1", "config.json": "1", "plugins/../fushicho.js": "1", "plugins/sub/x.js": "1", "plugins/x.txt": "1", "plugins/.x.js": "1", "native.js": "1", "plugins/ok.js": "OK", "plugins/n.js": 5, "/plugins/y.js": "1", "logs/x": "1", "themes\\\\x.json": "1" };
  await restore(w, JSON.stringify({ ...good, files: odd }));
  assert.deepEqual(kept(w), { "plugins/ok.js": "OK" });
  for (const p of ["fushicho.js", "native.js", "logs/x"]) assert.notEqual(w.T.fs[p], "1", p);
});

test("closing Android's dialog, or saying no, changes nothing and says nothing", async () => {
  const text = await backup();
  const w = await phone({ files: { "plugins/old.js": "OLD" } });
  const m = await show(w);
  const before = toasts(w);
  w.phone.cancel = true;
  await press(w, m, "backup-save");
  await press(w, m, "backup-restore");
  assert.equal(toasts(w), before);
  w.phone.cancel = false;
  await restore(w, text, false);
  assert.equal(w.T.fs["plugins/old.js"], "OLD");
  assert.equal(w.T.restarts, 0);
  assert.equal(byKey((await show(w)).tree, "backup-undo"), undefined);
});

test("a file that couldn't be saved says so, and so does a Discord without those dialogs", async () => {
  const w = await phone();
  w.phone.saveError = "no space";
  await press(w, await show(w), "backup-save");
  assert.match(toasts(w), /no space/);
  assert.doesNotMatch(toasts(w), /Saved as/);
  const none = await phone({ noDialogs: true });
  const m = await show(none);
  assert.match(all(m), /can't open or save files/);
  assert.equal(byKey(m.tree, "backup-save"), undefined);
});

test("nothing is restored while the phone's settings can't be read", async () => {
  const w = await phone({ native: { safeModeReason: "config-unreadable" } });
  const m = await show(w);
  assert.match(all(m), /could not be read/);
  assert.equal(byKey(m.tree, "backup-restore"), undefined);
});
