import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount, render, textsOf } from "./helpers/harness.mjs";

const ROUTE = "FUSHICHO_SETTINGS";

function overviewSections(w) {
  const el = w.run(`__r(${IDS.overview}).default()`);
  const list = collectElements(el).find((e) => e.type === "SettingsList");
  return list.props.node.sections;
}

test("adds a Fushicho row to SETTING_RENDERER_CONFIG and a section after the account section", () => {
  const w = createWorld().loadCore().boot();
  const config = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
  assert.ok(config.ACCOUNT, "Discord's rows kept");
  assert.equal(config[ROUTE].type, "route");
  assert.equal(config[ROUTE].title(), "Fushicho");
  assert.equal(config[ROUTE].screen.route, ROUTE);
  // stable identity while Discord's map doesn't change
  assert.equal(w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`), config);
  // Discord replacing its map keeps our row
  w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG = { OTHER: {} }`);
  const replaced = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
  assert.ok(replaced.OTHER && replaced[ROUTE]);

  const sections = overviewSections(w);
  assert.deepEqual([...sections].map((s) => s.label), ["User Settings", "Fushicho", "App"]);
  // rendering again doesn't add it twice
  assert.equal(overviewSections(w).filter((s) => s.label === "Fushicho").length, 1);
});

function screenOf(w) {
  return w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`)[ROUTE].screen.getComponent();
}

/** Mounts the Fushicho screen on a page ("main" when not given). */
function openPage(w, page, props = {}) {
  const Screen = screenOf(w);
  return mount(w.T.React.createElement(Screen, { route: page ? { params: { fushichoPage: page } } : { params: undefined }, ...props }), w.T);
}

test("the main page groups plugins, themes, updates, tweaks, logs and about; safe mode and restart work", async () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "demo", name: "Demo", description: "A demo", version: "1.2.3", start() {} });
  w.boot();
  const Screen = screenOf(w);
  assert.equal(typeof Screen, "function");
  const m = openPage(w);
  const labels = labelsOf(m.tree);
  for (const t of ["Fushicho", "Plugins", "Safe mode", "Tweaks", "Logs", "About", "Restart Discord", "1 plugin · 1 running"]) {
    assert.ok(labels.includes(t), "missing " + t + " in " + labels.join(" | "));
  }
  assert.deepEqual(collectElements(m.tree).filter((e) => e.type === "TableRowGroup").map((g) => g.props.title), ["Plugins", "Looks", "Updates", "Backup", "Tweaks", "Logs", "About"]);
  // safe mode switch
  byKey(m.tree, "safe", "TableSwitchRow").props.onValueChange(true);
  assert.equal(w.fushicho.app.safeMode, true);
  // restart row: the full restart, for native tweaks
  byKey(m.tree, "restart", "TableRow").props.onPress();
  await w.settle();
  assert.equal(w.T.restarts, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(w.T.restartArgs)), [{ ifCannotReopen: "close" }]);
  // reload row: Discord's JavaScript again, the app stays open
  assert.ok(labels.includes("Reload Discord"));
  byKey(m.tree, "reload", "TableRow").props.onPress();
  await w.settle();
  assert.deepEqual([w.T.restarts, w.T.reloads], [1, 1]);
});

test("a native tweak switched since start offers Restart Discord on its page", async () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, nativeTweaks: { blockAttribution: { state: "active", found: [], missing: [], note: null } } } }).loadCore().boot();
  w.fushicho.tweaks.setEnabled("blockAttribution", false);
  const page = openPage(w, "tweak:blockAttribution");
  const apply = byKey(page.tree, "apply", "TableRow");
  assert.equal(apply.props.label, "Restart Discord");
  apply.props.onPress();
  await w.settle();
  assert.deepEqual([w.T.restarts, w.T.reloads], [1, 0]);
  w.fushicho.tweaks.setEnabled("blockAttribution", true);
  assert.equal(byKey(openPage(w, "tweak:blockAttribution").tree, "apply", "TableRow"), undefined, "nothing to apply");
});

test("the tweaks page groups tweaks with a switch and a state line each; switches work", () => {
  const w = createWorld().loadCore().boot();
  const m = openPage(w, "tweaks");
  const groups = collectElements(m.tree).filter((e) => e.type === "TableRowGroup").map((g) => g.props.title);
  assert.deepEqual(groups, ["Privacy", "Stability", "Speed", "Other"]);
  const rows = collectElements(m.tree).filter((e) => e.type === "TableRow" && String(e.props.key).startsWith("t:"));
  assert.deepEqual(rows.map((e) => e.props.label), [
    "Block tracking", "Turn off Sentry in Discord's JavaScript", "Block crash reporting", "Block install tracking",
    "Tweak guard", "Log Discord's crashes", "Try again on Discord's crash screen", "Log unhandled promise rejections", "Catch bad values from plugins", "Keep Discord on React Native",
    "Log start-up timings", "Quiet start-up", "Start Fushicho precompiled", "Start notice",
  ]);
  const noTrack = byKey(m.tree, "t:noTrack", "TableRow");
  assert.match(noTrack.props.subLabel, /\n(Waiting for Discord…|Active|Partly active)/);
  assert.match(byKey(m.tree, "t:blockAttribution", "TableRow").props.subLabel, /State unknown: the loader didn't report it/);
  const sw = collectElements(noTrack.props.trailing).find((e) => e.props && typeof e.props.onValueChange === "function");
  sw.props.onValueChange(false);
  assert.equal(w.fushicho.tweaks.list()[0].enabled, false);
});

test("a tweak's own page shows its report and its sub-switches", () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE, nativeTweaks: { blockCrashReporting: { state: "partial", found: ["SentryInitProvider.onCreate"], missing: ["CrashReporting"], note: "methods renamed" } } } }).loadCore().boot();
  w.tick(31000);
  const tweaks = openPage(w, "tweaks");
  byKey(tweaks.tree, "t:quietStartup", "TableRow").props.onPress();
  const native = openPage(w, "tweak:blockCrashReporting");
  const labels = labelsOf(native.tree);
  assert.ok(labels.some((l) => /^Partly active: 1 of 2 \(missing: CrashReporting\)\. methods renamed/.test(l)), labels.join(" | "));
  assert.ok(labels.includes("SentryInitProvider.onCreate"));
  const quiet = openPage(w, "tweak:quietStartup");
  const opt = byKey(quiet.tree, "o:quests", "TableSwitchRow");
  assert.equal(opt.props.value, true);
  opt.props.onValueChange(false);
  assert.equal(w.fushicho.tweaks.list().find((t) => t.id === "quietStartup").options.find((o) => o.key === "quests").enabled, false);
  assert.ok(labelsOf(openPage(w, "tweak:nope").tree).includes("No tweak \"nope\""));
  assert.doesNotThrow(() => w.fushicho.ui.openSettings("tweak:noTrack"));
});

test("the plugins page lists plugins with version, author, status and a switch; the switch works", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "demo", name: "Demo", description: "A demo", version: "1.2.3", authors: ["Ann"], start() {} });
  w.boot();
  const m = openPage(w, "plugins");
  const row = byKey(m.tree, "p:demo", "TableRow");
  assert.equal(row.props.label, "Demo");
  assert.match(row.props.subLabel, /v1\.2\.3 · by Ann\nA demo\nRunning/);
  const sw = collectElements(row.props.trailing).find((e) => e.type === "FormSwitch");
  assert.equal(sw.props.value, true);
  sw.props.onValueChange(false);
  assert.equal(w.fushicho.plugins.list()[0].enabled, false);
});

test("screen with no plugins explains where to put them", () => {
  const w = createWorld().loadCore().boot();
  const labels = labelsOf(openPage(w, "plugins").tree);
  assert.ok(labels.some((t) => /Put \.js files in \/data\/user\/0\/com\.discord\/files\/fushicho\/plugins/.test(t)), labels.join("|"));
});

test("error boundary shows an error instead of crashing Discord's navigator", () => {
  const w = createWorld().loadCore().boot();
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`)[ROUTE].screen.getComponent();
  const boundaryEl = Screen();
  assert.equal(typeof boundaryEl.type.getDerivedStateFromError, "function");
  const forced = render(w.T.React.createElement(boundaryEl.type, { __forceError: true }));
  assert.match(textsOf(forced)[0], /failed to render/);
});

test("openSettings navigates to the route when the row is installed", () => {
  const w = createWorld().loadCore().boot();
  assert.equal(w.fushicho.ui.openSettings(), true);
  assert.deepEqual([...w.T.navigations], [ROUTE]);
});

test("unknown Discord version: no renderer config module -> no section, Alert fallback", () => {
  const w = createWorld().loadCore();
  w.boot({ extraModules: [{ id: IDS.rendererConfig, code: "exports.SOMETHING_ELSE = {};" }] });
  const sections = overviewSections(w);
  assert.equal(sections.length, 2, "Discord's sections untouched (no unknown key)");
  assert.equal(w.fushicho.ui.openSettings(), true);
  assert.equal(w.T.navigations.length, 0);
  assert.equal(w.T.alerts.length, 1);
  const alert = w.T.alerts[0];
  assert.match(alert.title, /Fushicho/);
  assert.match(alert.message, /Safe mode: off/);
  // the Alert's buttons work
  alert.buttons[0].onPress();
  assert.equal(w.fushicho.app.safeMode, true);
  w.tick(30000);
  assert.ok(w.hasLog(/settings modules not seen yet/));
});

test("renderer config that can't be changed: logged, Discord's UI untouched", () => {
  const w = createWorld().loadCore();
  w.boot({
    extraModules: [{
      id: IDS.rendererConfig,
      code: `Object.defineProperty(exports, "SETTING_RENDERER_CONFIG", { enumerable: true, configurable: false, get: function () { return { ACCOUNT: {} }; } });`,
    }],
  });
  assert.ok(w.hasLog(/can't be changed; entry not added/));
  assert.equal(overviewSections(w).length, 2);
});

test("overview layout not recognised: warns once, renders Discord's tree unchanged", () => {
  const w = createWorld().loadCore();
  w.boot({
    extraModules: [{
      id: IDS.overview,
      code: `Object.defineProperty(exports, "__esModule", { value: true });
        exports.default = function SettingsOverviewScreen() { return { $$typeof: "react.element", type: "Other", props: { items: [1, 2] } }; };`,
    }],
  });
  const a = w.run(`__r(${IDS.overview}).default()`);
  w.run(`__r(${IDS.overview}).default()`);
  assert.equal(a.type, "Other");
  assert.equal(w.logs().filter((t) => /layout not recognised/.test(t)).length, 1);
});

test("settings stay available in safe mode", () => {
  const w = createWorld({ native: { ...JSON.parse(JSON.stringify(createWorldNative())), safeModeReason: "crash-loop" } }).loadCore().boot();
  const config = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
  assert.ok(config[ROUTE]);
  const texts = labelsOf(openPage(w).tree);
  assert.ok(texts.some((t) => /On because Discord kept crashing/.test(t)), texts.join("|"));
});

test("settings explain config-unreadable safe mode", () => {
  const w = createWorld({ native: { ...createWorldNative(), safeModeReason: "config-unreadable" } }).loadCore().boot();
  const config = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
  const texts = labelsOf(openPage(w).tree);
  assert.ok(texts.some((t) => /config file could not be read/.test(t)), texts.join("|"));
});

function createWorldNative() {
  return {
    loaderVersion: "0.1.0",
    config: { safeMode: false, devCore: false, tweaks: {}, plugins: { disabled: [], settings: {} } },
    discord: { versionName: "300.0", versionCode: 300000 },
    paths: { home: "/h", plugins: "/h/plugins" },
    safeModeReason: null,
    bridge: { version: 1 },
  };
}

function pressByKey(tree, key) {
  const el = collectElements(tree).find((e) => (e.type === "TableRow" || e.type === "Pressable") && e.props.key === key);
  assert.ok(el, "no button " + key);
  el.props.onPress();
}

function settingsTree(w) {
  return openPage(w, "logs").tree;
}

test("Share loader log sends the file's text through Android's share sheet", async () => {
  const w = createWorld().loadCore().boot();
  await w.settle();
  w.T.fs["logs/loader.log"] = "loader line 1\nloader line 2\n";
  pressByKey(settingsTree(w), "log-loader");
  await w.settle();
  assert.equal(w.T.shared.length, 1);
  assert.equal(w.T.shared[0].message, "loader line 1\nloader line 2\n");
  assert.match(w.T.shared[0].title, /loader log/);
});

test("Share log sends only the newest part of a long file", async () => {
  const w = createWorld().loadCore().boot();
  await w.settle();
  w.T.fs["logs/loader.log"] = "a".repeat(70000) + "END";
  pressByKey(settingsTree(w), "log-loader");
  await w.settle();
  const msg = w.T.shared[0].message;
  assert.ok(msg.length < 60100, "length " + msg.length);
  assert.match(msg, /^\[\.\.\. first \d+ characters cut\]/);
  assert.ok(msg.endsWith("END"));
});

test("Share core log with no file yet shows a toast", async () => {
  const w = createWorld().loadCore().boot();
  await w.settle();
  delete w.T.fs["logs/core.log"];
  pressByKey(settingsTree(w), "log-core");
  await w.settle();
  assert.equal((w.T.shared || []).length, 0);
  assert.ok(w.T.toasts.some((t) => /No core log yet/.test(t)), w.T.toasts.join("|"));
});

test("Share log copies the text when Android's share sheet isn't there", async () => {
  const w = createWorld({ options: { noShare: true } }).loadCore().boot();
  await w.settle();
  w.T.fs["logs/loader.log"] = "copied text";
  pressByKey(settingsTree(w), "log-loader");
  await w.settle();
  assert.equal((w.T.shared || []).length, 0);
  assert.ok(w.T.toasts.some((t) => /Copied the loader log|can't share or copy/.test(t)), w.T.toasts.join("|"));
});

// Discord 350+: an import tracker module, and an overview screen that is only
// known by its source path, returns <List node={node} /> and keeps node frozen.
const TRACKER_ID = 200;
const OVERVIEW_PATH = "modules/user_settings/overview/native/SettingsOverviewScreen.tsx";
const trackerModule = {
  id: TRACKER_ID,
  code: "exports.fileFinishedImporting = function (p) { (__test.imported || (__test.imported = [])).push(p); };",
};
const modernOverview = {
  id: IDS.overview,
  code: `
    Object.defineProperty(exports, "__esModule", { value: true });
    var tracker = require(${TRACKER_ID});
    var React = require(${IDS.react});
    var node = Object.freeze({ sections: Object.freeze([
      Object.freeze({ label: "Benutzereinstellungen", settings: ["ACCOUNT", "PRIVACY"] }),
      Object.freeze({ label: "App", settings: ["APPEARANCE"] }),
    ]) });
    __test.overviewNode = node;
    exports.default = function () { return React.createElement("SettingsList", { node: node }); };
    tracker.fileFinishedImporting(${JSON.stringify(OVERVIEW_PATH)});`,
};

test("modules are found by the source path they report", () => {
  const w = createWorld().loadCore().boot({ extraModules: [trackerModule, modernOverview] });
  assert.deepEqual([...w.T.imported], [OVERVIEW_PATH], "Discord's own tracker still runs");
  const exportsByPath = w.fushicho.metro.findByPath(OVERVIEW_PATH);
  assert.equal(exportsByPath, w.run(`__r(${IDS.overview})`));
  assert.equal(w.fushicho.metro.pathCount, 1);
  assert.equal(w.fushicho.metro.findByPath("modules/nope.tsx"), undefined);
  let got;
  w.fushicho.metro.waitForPath(OVERVIEW_PATH, (e) => { got = e; });
  assert.equal(got, exportsByPath, "an already loaded path calls back at once");
});

test("Discord 350+ overview: section added to a copy of the frozen node, found by path", () => {
  const w = createWorld().loadCore().boot({ extraModules: [trackerModule, modernOverview] });
  const el = w.run(`__r(${IDS.overview}).default()`);
  const node = el.props.node;
  assert.notEqual(node, w.T.overviewNode, "Discord's node is not changed");
  assert.deepEqual([...node.sections].map((s) => s.label), ["Benutzereinstellungen", "Fushicho", "App"]);
  assert.deepEqual([...node.sections[1].settings], [ROUTE]);
  assert.equal(w.T.overviewNode.sections.length, 2);
  // the same node gives the same copy, so Discord's list doesn't re-render for nothing
  assert.equal(w.run(`__r(${IDS.overview}).default()`).props.node, node);
});

test("settings row has useTitle and parent for Discord's 2026 settings renderer", () => {
  const w = createWorld().loadCore().boot();
  const row = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`)[ROUTE];
  assert.equal(row.useTitle(), "Fushicho");
  assert.equal(row.title(), "Fushicho");
  assert.equal(row.parent, null);
});

test("createList: the section is added to the overview's sections only", () => {
  const w = createWorld().loadCore().boot({
    extraModules: [{ id: 201, code: "exports.createList = function (config) { return { config: config }; };" }],
    mainExtra: `require(201);`,
  });
  const create = (sections) => w.run(`__r(201)`).createList({ sections, other: 1 });
  const out = create([{ label: "User Settings", settings: ["ACCOUNT"] }, { label: "App", settings: ["APPEARANCE"] }]);
  assert.deepEqual(out.config.sections.map((s) => s.label), ["User Settings", "Fushicho", "App"]);
  assert.equal(out.config.other, 1);
  const unrelated = create([{ label: "Voice", settings: ["VOICE"] }]);
  assert.deepEqual(unrelated.config.sections.map((s) => s.label), ["Voice"]);
  const twice = create([{ label: "User Settings", settings: ["ACCOUNT"] }, { label: "Fushicho", settings: [ROUTE] }]);
  assert.equal(twice.config.sections.length, 2);
});

test("a catch-all NativeModules proxy is never taken for Discord's settings config", () => {
  const w = createWorld().loadCore().boot({
    extraModules: [
      {
        // Like React Native's bridgeless NativeModules: claims every name, refuses writes.
        id: 203,
        code: `module.exports = new Proxy({}, {
          has: function () { return true; },
          get: function (t, k) { return k === "then" ? undefined : {}; },
          defineProperty: function () { throw new Error("Tried to insert a NativeModule into the bridge's NativeModule proxy."); },
          set: function () { throw new Error("Tried to insert a NativeModule into the bridge's NativeModule proxy."); },
          getOwnPropertyDescriptor: function (t, k) { return { value: {}, writable: true, enumerable: true, configurable: true }; },
        });`,
      },
      {
        id: IDS.rendererConfig,
        code: `require(203);
          exports.SETTING_RENDERER_CONFIG = { ACCOUNT: { type: "route", title: function () { return "Account"; } } };`,
      },
    ],
  });
  const config = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
  assert.equal(config[ROUTE].useTitle(), "Fushicho");
  assert.ok(!w.T.logs.some((l) => /adding the row failed/.test(l.text)), "the proxy was not tried");
  assert.equal(w.fushicho.metro.findByProps("SETTING_RENDERER_CONFIG"), w.run(`__r(${IDS.rendererConfig})`));
});
