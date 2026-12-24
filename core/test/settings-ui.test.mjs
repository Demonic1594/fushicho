import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, labelsOf, mount, repoRoot } from "./helpers/harness.mjs";

const ROUTE = "FUSHICHO_SETTINGS";
const PAGE_ROUTE = "FUSHICHO_SETTINGS_PAGE";

function config(w) {
  return w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
}

function openPage(w, page, props = {}) {
  const Screen = config(w)[ROUTE].screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: page ? { fushichoPage: page } : undefined }, ...props }), w.T);
}

function rowIcon(w) {
  const Icon = config(w)[ROUTE].IconComponent;
  return mount(w.T.React.createElement(Icon, null), w.T).tree;
}

/** Copies a value out of the test context, so deepEqual compares structure only. */
const plain = (v) => JSON.parse(JSON.stringify(v));

function find(tree, type, pred = () => true) {
  return collectElements(tree).find((e) => e.type === type && pred(e));
}

// ---------------------------------------------------------------- the row

test("row icon: Fushicho's own flame through Discord's TableRow.Icon, tinted by Discord", () => {
  const w = createWorld().loadCore().boot();
  const icon = find(rowIcon(w), "TableRowIcon");
  assert.ok(icon, "TableRow.Icon used");
  assert.match(icon.props.source.uri, /^data:image\/png;base64,iVBORw0KGgo/);
  assert.ok(w.hasLog(/flame icon drawn as own-png/));
});

test("row icon: Discord's own fire icon wins when this build has one", () => {
  const asset = createWorld({ options: { fireAsset: true } }).loadCore().boot();
  const byAsset = find(rowIcon(asset), "TableRowIcon");
  assert.equal(typeof byAsset.props.source, "number", "an asset id from React Native's registry");
  assert.ok(asset.hasLog(/flame icon drawn as discord-asset:FireIcon/));

  const comp = createWorld({ options: { fireComponent: true, fireAsset: true } }).loadCore().boot();
  const byComponent = find(rowIcon(comp), "TableRowIcon");
  assert.equal(byComponent.props.IconComponent.name, "FireIcon");
  assert.ok(comp.hasLog(/flame icon drawn as discord-component:FireIcon/));
});

test("row icon without Discord's components: own SVG in the theme's icon colour, else a tinted image", () => {
  const svg = createWorld({ options: { noDesign: true } }).loadCore().boot();
  const path = find(rowIcon(svg), "Path");
  assert.equal(path.props.fill, "dark:INTERACTIVE_ICON_DEFAULT", "colour resolved from Discord's token for the current theme");
  assert.equal(path.props.fillRule, "evenodd");
  assert.ok(svg.hasLog(/flame icon drawn as own-svg/));

  const img = createWorld({ options: { noDesign: true, noSvg: true, noTokens: true } }).loadCore().boot();
  const image = find(rowIcon(img), "Image");
  assert.match(image.props.source.uri, /^data:image\/png/);
  assert.equal(image.props.style.tintColor, "#b5bac1", "fallback palette for a dark theme");
});

test("the row shows the plugin count; the page route is registered but hidden from search", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "a", start() {} });
  w.fushicho.plugins.register({ id: "b", start() {} });
  w.boot();
  const c = config(w);
  assert.equal(c[ROUTE].useTrailing(), "2 plugins");
  assert.equal(c[PAGE_ROUTE].type, "route");
  assert.equal(c[PAGE_ROUTE].unsearchable, true);
  assert.equal(c[PAGE_ROUTE].parent, ROUTE);
  assert.equal(c[PAGE_ROUTE].screen.getComponent(), c[ROUTE].screen.getComponent());
  const none = createWorld().loadCore().boot();
  assert.equal(config(none)[ROUTE].useTrailing(), undefined);
});

// ---------------------------------------------------------------- navigation

test("rows push sub pages on Discord's navigation stack; the page sets its header title", () => {
  const w = createWorld().loadCore().boot();
  const m = openPage(w);
  byKey(m.tree, "plugins", "TableRow").props.onPress();
  assert.deepEqual(plain(w.T.navigation.pushes), [{ route: PAGE_ROUTE, params: { fushichoPage: "plugins", title: "Plugins" } }]);
  assert.deepEqual(plain(w.T.navigation.options.at(-1)), { title: "Fushicho" });
  // Discord renders the pushed route with its params
  const sub = openPage(w, "plugins");
  assert.ok(labelsOf(sub.tree).includes("Installed"));
  assert.deepEqual(plain(w.T.navigation.options.at(-1)), { title: "Plugins" });
  assert.equal(find(sub.tree, "TableRow", (e) => e.props.label === "Back"), undefined, "Discord's header has the back arrow");
});

test("without Discord's navigation the screen keeps its own stack, with a Back row and Android's back button", () => {
  const w = createWorld({ options: { noNavigation: true } }).loadCore().boot();
  const m = openPage(w);
  byKey(m.tree, "tweaks", "TableRow").props.onPress();
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Block tracking"), "tweaks page shown in place");
  const back = byKey(m.tree, "back", "TableRow");
  assert.equal(back.props.subLabel, "To Fushicho");
  assert.equal(w.T.backHandlers.length, 1);
  assert.equal(w.T.backHandlers[0](), true, "back press handled");
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Restart Discord"), "back on the main page");
  assert.equal(w.T.backHandlers.length, 0, "listener removed");
});

test("a failing navigation.push falls back to the in-screen stack, logged once", () => {
  const w = createWorld({ options: { pushThrows: true } }).loadCore().boot();
  const m = openPage(w);
  byKey(m.tree, "about", "TableRow").props.onPress();
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Versions"));
  assert.ok(w.hasLog(/opening a page on Discord's navigation failed/));
});

test("a navigator without Fushicho's page route: pages open in the screen instead of a push that does nothing", () => {
  const w = createWorld({ options: { routeNames: [ROUTE, "ACCOUNT"] } }).loadCore().boot();
  const m = openPage(w);
  byKey(m.tree, "tweaks", "TableRow").props.onPress();
  m.rerender();
  assert.equal(w.T.navigation.pushes.length, 0, "no push");
  assert.ok(labelsOf(m.tree).includes("Block tracking"), "tweaks page shown in place");
  assert.equal(byKey(m.tree, "back", "TableRow").props.subLabel, "To Fushicho");
  assert.ok(w.hasLog(/has no FUSHICHO_SETTINGS_PAGE route/));
  // a navigator that has it still gets the push
  const ok = createWorld({ options: { routeNames: [ROUTE, PAGE_ROUTE] } }).loadCore().boot();
  byKey(openPage(ok).tree, "tweaks", "TableRow").props.onPress();
  assert.equal(ok.T.navigation.pushes.length, 1);
});

test("openSettings opens a page by id and rejects unknown ids", () => {
  const w = createWorld().loadCore();
  const navigated = [];
  w.boot({ extraModules: [{ id: IDS.navigation, code: `module.exports = { getRootNavigationRef: function () { return { navigate: function () { __test.navArgs = (__test.navArgs || []).concat([Array.prototype.slice.call(arguments)]); } }; } };` }] });
  assert.equal(w.fushicho.ui.openSettings("plugins"), true);
  assert.equal(w.fushicho.ui.openSettings(), true);
  navigated.push(...w.T.navArgs);
  assert.deepEqual(JSON.parse(JSON.stringify(navigated)), [[ROUTE, { fushichoPage: "plugins" }], [ROUTE]]);
  assert.throws(() => w.fushicho.ui.openSettings("nope"), /unknown page/);
  assert.throws(() => w.fushicho.ui.openSettings("plugin:bad id"), /unknown page/);
});

// ---------------------------------------------------------------- plugin pages

function demoSettings(log) {
  return {
    title: "Demo settings",
    items: [
      { type: "section", title: "General" },
      { type: "switch", key: "enabled", title: "Do the thing", default: true, onChange: (v, ctx) => log.push(["enabled", v, ctx.get("level")]) },
      { type: "number", key: "level", title: "Level", default: 2, min: 1, max: 3 },
      { type: "select", key: "mode", title: "Mode", options: ["fast", { label: "Careful", value: "careful", description: "slower" }], default: "careful" },
      { type: "text", key: "name", title: "Name", placeholder: "Your name" },
      { type: "info", text: "Just so you know." },
      { type: "link", title: "Docs", url: "https://example.com/docs" },
      { type: "button", title: "Wipe", danger: true, confirm: "Really?", onPress: (ctx) => { log.push(["wipe"]); ctx.set("name", ""); } },
      {
        type: "page", id: "advanced", title: "Advanced", description: "More knobs",
        items: [
          { type: "switch", key: "verbose", title: "Verbose" },
          { type: "page", id: "expert", title: "Expert", page: { items: [{ type: "switch", key: "danger", title: "Danger zone", visible: (get) => get("verbose") }] } },
        ],
      },
      { type: "custom", render: (React, RN, ctx) => React.createElement(RN.Text, null, "custom " + ctx.get("mode")) },
    ],
  };
}

function demoWorld(options) {
  const log = [];
  const w = createWorld(options ? { options } : {}).loadCore();
  w.fushicho.plugins.register({ id: "demo", name: "Demo", version: "1.0.0", authors: ["Ann", "Bo"], description: "A demo", settings: demoSettings(log), start() {} });
  w.boot();
  return { w, log };
}

test("a plugin's page: details, enable switch, status, its settings and actions", () => {
  const { w } = demoWorld();
  const m = openPage(w, "plugin:demo");
  const labels = labelsOf(m.tree);
  for (const t of ["Demo", "Version 1.0.0 · By Ann, Bo", "A demo", "ID: demo", "Enabled", "Running", "Restart plugin", "General", "Do the thing", "Level", "Mode", "Name", "Just so you know.", "Docs", "Wipe", "Advanced", "Reset settings", "custom careful"]) {
    assert.ok(labels.includes(t), "missing " + t + " in " + labels.join(" | "));
  }
  assert.ok(w.T.navigation.options.some((o) => o.title === "Demo"));
  // enable switch
  byKey(m.tree, "enabled", "TableSwitchRow").props.onValueChange(false);
  assert.equal(w.fushicho.plugins.list()[0].enabled, false);
});

test("plugin settings: values are stored under the plugin's storage, with defaults and onChange", () => {
  const { w, log } = demoWorld();
  const m = openPage(w, "plugin:demo");
  const sw = find(m.tree, "TableSwitchRow", (e) => e.props.label === "Do the thing");
  assert.equal(sw.props.value, true, "default");
  sw.props.onValueChange(false);
  assert.deepEqual(log, [["enabled", false, 2]]);
  m.rerender();
  assert.equal(find(m.tree, "TableSwitchRow", (e) => e.props.label === "Do the thing").props.value, false);
  assert.equal(Array.from(w.fushicho.plugins.list()).filter((p) => !p.builtIn).length, 1);
  w.tick(2000);
  assert.equal(w.savedConfig().plugins.settings.demo.enabled, false);

  // number stepper, clamped to max
  const level = byKey(m.tree, "i2:level", "TableRow");
  const inc = collectElements(level.props.trailing).find((e) => e.props.key === "inc");
  inc.props.onPress();
  m.rerender();
  const level2 = byKey(m.tree, "i2:level", "TableRow");
  assert.ok(collectElements(level2.props.trailing).some((e) => e.type === "Text" && e.props.children === "3"));
  assert.equal(collectElements(level2.props.trailing).find((e) => e.props.key === "inc").props.disabled, true, "at max");

  // select
  const radio = find(m.tree, "TableRadioGroup");
  assert.equal(radio.props.value, "careful");
  assert.deepEqual(collectElements(radio.props.children).map((e) => e.props.label), ["fast", "Careful"]);
  radio.props.onChange("fast");
  radio.props.onChange("not an option");
  // text
  find(m.tree, "DTextInput").props.onChange("Zed");
  m.rerender();
  assert.equal(find(m.tree, "DTextInput").props.value, "Zed");
  assert.ok(labelsOf(m.tree).includes("custom fast"), "custom render sees the new value");
});

test("plugin settings: buttons confirm first, links open only when tapped", async () => {
  const { w, log } = demoWorld();
  const m = openPage(w, "plugin:demo");
  assert.equal((w.T.opened || []).length, 0, "nothing opened by rendering");
  byKey(m.tree, "i6", "TableRow").props.onPress();
  await w.settle();
  assert.deepEqual(plain(w.T.opened), ["https://example.com/docs"]);
  const wipe = byKey(m.tree, "i7", "TableRow");
  assert.equal(wipe.props.variant, "danger");
  wipe.props.onPress();
  assert.equal(log.length, 0, "waits for the confirmation");
  const alert = w.T.alerts.at(-1);
  assert.equal(alert.message, "Really?");
  alert.buttons[1].onPress();
  assert.deepEqual(log, [["wipe"]]);
});

test("plugin settings: page, sub page and sub sub page", () => {
  const { w } = demoWorld();
  const m = openPage(w, "plugin:demo");
  byKey(m.tree, "i8/advanced", "TableRow").props.onPress();
  assert.deepEqual(plain(w.T.navigation.pushes.at(-1)), { route: PAGE_ROUTE, params: { fushichoPage: "plugin:demo:advanced", title: "Advanced" } });
  const sub = openPage(w, "plugin:demo:advanced");
  assert.ok(labelsOf(sub.tree).includes("Verbose"));
  assert.ok(!labelsOf(sub.tree).includes("Do the thing"), "only the sub page's items");
  byKey(sub.tree, "i1/expert", "TableRow").props.onPress();
  assert.equal(w.T.navigation.pushes.at(-1).params.fushichoPage, "plugin:demo:advanced/expert");
  const deep = openPage(w, "plugin:demo:advanced/expert");
  assert.ok(!labelsOf(deep.tree).includes("Danger zone"), "hidden until verbose is on");
  find(sub.tree, "TableSwitchRow").props.onValueChange(true);
  deep.rerender();
  assert.ok(labelsOf(deep.tree).includes("Danger zone"));
  assert.ok(w.T.navigation.options.some((o) => o.title === "Expert"));
  // a page that doesn't exist (any more)
  assert.ok(labelsOf(openPage(w, "plugin:demo:nope").tree).includes("This settings page doesn't exist any more"));
  assert.ok(labelsOf(openPage(w, "plugin:gone").tree).includes("Plugin \"gone\" is not installed"));
});

test("plugin settings: reset puts every value back to its default after confirming", () => {
  const { w } = demoWorld();
  const storage = () => w.savedConfig();
  let m = openPage(w, "plugin:demo");
  find(m.tree, "TableSwitchRow", (e) => e.props.label === "Do the thing").props.onValueChange(false);
  find(m.tree, "DTextInput").props.onChange("x");
  byKey(m.tree, "reset", "TableRow").props.onPress();
  w.T.alerts.at(-1).buttons[1].onPress();
  m.rerender();
  assert.equal(find(m.tree, "TableSwitchRow", (e) => e.props.label === "Do the thing").props.value, true);
  assert.equal(find(m.tree, "DTextInput").props.value, "");
  assert.ok(w.T.toasts.some((t) => /Demo: settings reset/.test(t)));
  w.tick(2000);
  assert.deepEqual(storage().plugins.settings.demo, {});
});

test("bad settings definitions never break the screen: problems are listed, good items still work", () => {
  const w = createWorld().loadCore();
  const self = { title: "Loop", items: [] };
  self.items.push({ type: "page", id: "loop", title: "Loop", page: self });
  w.fushicho.plugins.register({
    id: "bad", name: "Bad", start() {},
    settings: {
      items: [
        { type: "switch", key: "ok", title: "Fine" },
        { type: "switch", key: "ok", title: "Same key" },
        { type: "wat" },
        null,
        { type: "button", title: "No handler" },
        { type: "link", title: "Evil", url: "javascript:alert(1)" },
        { type: "select", key: "s", options: [] },
        { type: "number", key: "n", min: 5, max: 1 },
        { type: "page", id: "bad id", title: "x", items: [] },
        { type: "page", id: "loop", title: "Loop", page: self },
        { type: "custom", render: () => { throw new Error("boom"); } },
      ],
    },
  });
  w.fushicho.plugins.register({ id: "worse", name: "Worse", settings: "nope", start() {} });
  w.boot();
  const m = openPage(w, "plugin:bad");
  const labels = labelsOf(m.tree);
  assert.ok(labels.includes("Fine"));
  assert.ok(labels.includes("Problems in this plugin's settings"));
  for (const re of [/already used/, /unknown type "wat"/, /item 4: must be an object/, /needs an onPress/, /needs a `url`/, /needs `options`/, /min is larger than max/, /needs an `id`/, /contains itself/]) {
    assert.ok(labels.some((t) => re.test(t)), "missing problem " + re + " in " + labels.join(" | "));
  }
  assert.ok(labels.some((t) => /custom setting failed to render: boom/.test(t)), "custom component's own boundary");
  assert.ok(w.hasLog(/plugin bad has \d+ problems in its settings/));
  assert.ok(labelsOf(openPage(w, "plugin:worse").tree).some((t) => /must be an object/.test(t)));
});

test("a settings definition whose getter throws is reported on the page, not thrown", () => {
  const w = createWorld().loadCore();
  let explode = true;
  w.fushicho.plugins.register({
    id: "crashy", name: "Crashy", start() {},
    settings: { get items() { if (explode) throw new Error("getter exploded"); return []; } },
  });
  w.boot();
  const labels = labelsOf(openPage(w, "plugin:crashy").tree);
  assert.ok(labels.some((t) => /reading the settings page failed: getter exploded/.test(t)), labels.join(" | "));
  explode = false;
});

test("plugins page search filters by name, author and description", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "alpha", name: "Alpha", authors: ["Zed"], start() {} });
  w.fushicho.plugins.register({ id: "beta", name: "Beta", description: "about cats", start() {} });
  w.fushicho.plugins.register({ id: "broken", name: "Broken", start() { throw new Error("nope"); } });
  w.boot();
  const m = openPage(w, "plugins");
  // The built-in plugins (test/library) have ids like vencord-….
  const rows = () => collectElements(m.tree).filter((e) => e.type === "TableRow" && /^p:(?!vencord-|aliucord-)/.test(e.props.key)).map((e) => e.props.label);
  assert.deepEqual(rows(), ["Alpha", "Beta", "Broken"]);
  assert.ok(labelsOf(m.tree).includes("3 plugins · 2 running · 1 failed"));
  assert.match(byKey(m.tree, "p:broken", "TableRow").props.subLabel, /Failed: nope/);
  find(m.tree, "DTextInput").props.onChange("cats");
  m.rerender();
  assert.deepEqual(rows(), ["Beta"]);
  find(m.tree, "DTextInput").props.onChange("zed");
  m.rerender();
  assert.deepEqual(rows(), ["Alpha"]);
  find(m.tree, "DTextInput").props.onChange("zzz");
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("No plugin matches \"zzz\""));
  assert.ok(byKey(m.tree, "none", "TableRow"));
});

test("api.settings: get with defaults, define at run time (undone on stop), open the plugin's page", () => {
  const w = createWorld().loadCore();
  let api;
  w.fushicho.plugins.register({
    id: "live", name: "Live", start(a) { api = a; },
    settings: { items: [{ type: "number", key: "count", title: "Count", default: 5, max: 10 }] },
  });
  w.boot();
  assert.equal(api.settings.get("count"), 5);
  api.settings.set("count", 7);
  assert.equal(api.settings.get("count"), 7);
  assert.throws(() => api.settings.set("count", 99), /setting "count" \(number\) must be a number of at most 10/);
  assert.throws(() => api.settings.set("count", "7"), /must be a number/);
  assert.equal(api.settings.get("count"), 7, "a rejected value isn't saved");
  api.storage.set("count", 99);
  assert.equal(api.settings.get("count"), 5, "out of range in storage: default");
  api.settings.set("count", undefined);
  assert.equal(api.storage.get("count"), undefined, "undefined removes the value");
  api.settings.set("free", { any: "json" });
  assert.deepEqual(plain(api.settings.get("free")), { any: "json" }, "undeclared keys take any JSON value");
  assert.equal(api.settings.get("unknown"), undefined);
  const problems = api.settings.define({ items: [{ type: "switch", key: "flag", title: "Flag", default: true }, { type: "nope" }] });
  assert.equal(problems.length, 1);
  assert.equal(api.settings.get("flag"), true);
  assert.ok(labelsOf(openPage(w, "plugin:live").tree).includes("Flag"));
  assert.throws(() => api.settings.define(null), /needs a page object/);
  w.fushicho.plugins.stop("live");
  assert.ok(labelsOf(openPage(w, "plugin:live").tree).includes("Count"), "back to the static page");
  assert.equal(api.settings.open("sub"), true);
  assert.deepEqual(w.T.navigations.at(-1), ROUTE);
});

test("plugin page actions: restart plugin", () => {
  const w = createWorld().loadCore();
  let starts = 0;
  w.fushicho.plugins.register({ id: "r", name: "R", start() { starts++; } });
  w.boot();
  byKey(openPage(w, "plugin:r").tree, "restart-plugin", "TableRow").props.onPress();
  assert.equal(starts, 2);
});

test("logs page shows the newest log lines; about page shows what was found", () => {
  const w = createWorld().loadCore().boot();
  const logs = labelsOf(openPage(w, "logs").tree);
  assert.ok(logs.some((t) => /settings ui: Discord's components/.test(t)), "recent lines shown");
  const about = labelsOf(openPage(w, "about").tree);
  for (const t of ["Fushicho core", "Loader", "Discord", "300.0 (300000)", "Drawn with Discord's components", "own-png"]) {
    assert.ok(about.includes(t), "missing " + t + " in " + about.join(" | "));
  }
});

test("without Discord's components the pages are drawn with plain views in the theme's colours", async () => {
  const { w } = demoWorld({ noDesign: true });
  const m = openPage(w, "plugin:demo");
  const els = collectElements(m.tree);
  assert.ok(!els.some((e) => /^Table/.test(e.type)), "no Discord components");
  const title = els.find((e) => e.type === "Text" && e.props.children === "Do the thing");
  assert.equal(title.props.style.color, "dark:TEXT_DEFAULT");
  // the innermost plain row holding both the label and a switch
  const rowsWith = els.filter((e) => e.type === "View" && collectElements(e.props.children).some((c) => c.type === "Text" && c.props.children === "Do the thing") &&
    collectElements(e.props.children).some((c) => c.type === "Switch"));
  const sw = collectElements(rowsWith.at(-1).props.children).find((c) => c.type === "Switch");
  sw.props.onValueChange(false);
  w.tick(2000);
  assert.equal(w.savedConfig().plugins.settings.demo.enabled, false);
  await w.settle();
  // radio fallback: rows with a marker
  const fast = els.filter((e) => e.type === "Pressable" && collectElements(e.props.children).some((c) => c.type === "Text" && c.props.children === "fast")).at(-1);
  fast.props.onPress();
  w.tick(2000);
  assert.equal(w.savedConfig().plugins.settings.demo.mode, "fast");
  assert.ok(w.hasLog(/plain React Native views/));
  // the plain text field
  const input = els.find((e) => e.type === "TextInput");
  input.props.onChangeText("plain");
  m.rerender();
  assert.equal(collectElements(m.tree).find((e) => e.type === "TextInput").props.value, "plain");
});

test("the sample clean-links plugin's settings open three levels deep", () => {
  const w = createWorld().loadCore().loadPlugin(join(repoRoot, "plugins", "clean-links.js")).boot();
  const root = openPage(w, "plugin:clean-links");
  const rootLabels = labelsOf(root.tree);
  assert.ok(!rootLabels.includes("Problems in this plugin's settings"), rootLabels.join(" | "));
  const pageRow = collectElements(root.tree).find((e) => e.type === "TableRow" && e.props.arrow && /\//.test(String(e.props.key)));
  pageRow.props.onPress();
  const sub = openPage(w, w.T.navigation.pushes.at(-1).params.fushichoPage);
  const subRow = collectElements(sub.tree).find((e) => e.type === "TableRow" && e.props.arrow && /\//.test(String(e.props.key)));
  subRow.props.onPress();
  const deepId = w.T.navigation.pushes.at(-1).params.fushichoPage;
  assert.equal(deepId.split(":")[2].split("/").length, 2, "a sub sub page");
  const deep = openPage(w, deepId);
  assert.ok(collectElements(deep.tree).some((e) => e.type === "TableSwitchRow"));
});

test("the plugin template's settings page is valid", () => {
  const w = createWorld().loadCore().loadPlugin(join(repoRoot, "plugins", "template.js")).boot();
  const page = openPage(w, "plugin:my-plugin");
  const labels = labelsOf(page.tree);
  assert.ok(!labels.includes("Problems in this plugin's settings"), labels.join(" | "));
  for (const t of ["Log calls", "Greeting", "Advanced"]) assert.ok(labels.includes(t), t);
  assert.ok(!w.hasLog(/problems in its settings/));
});

test("ctx.set checks values against the page; a rejected value is reported, not saved", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({
    id: "strict", name: "Strict", start() {},
    settings: { items: [
      { type: "select", key: "mode", title: "Mode", options: ["a", "b"] },
      { type: "button", title: "Bad", onPress: (ctx) => ctx.set("mode", "zzz") },
      { type: "button", title: "Good", onPress: (ctx) => ctx.set("mode", "b") },
    ] },
  });
  w.boot();
  const m = openPage(w, "plugin:strict");
  find(m.tree, "TableRow", (e) => e.props.label === "Bad").props.onPress();
  assert.ok(w.T.toasts.some((t) => /must be one of "a", "b"/.test(t)), w.T.toasts.join(" | "));
  find(m.tree, "TableRow", (e) => e.props.label === "Good").props.onPress();
  m.rerender();
  assert.equal(find(m.tree, "TableRadioGroup").props.value, "b");
});

test("a custom setting keeps its own state when the page redraws; redraws asked for during render are dropped", () => {
  const w = createWorld().loadCore();
  let refreshInRender = false;
  w.fushicho.plugins.register({
    id: "cust", name: "Cust", start() {},
    settings: { items: [
      { type: "switch", key: "flag", title: "Flag" },
      { type: "custom", render: (React, RN, ctx) => {
        const st = React.useState(0);
        if (refreshInRender) ctx.refresh();
        return React.createElement(RN.Pressable, { onPress: () => st[1](st[0] + 1) }, React.createElement(RN.Text, null, "count " + st[0]));
      } },
    ] },
  });
  w.boot();
  const m = openPage(w, "plugin:cust");
  find(m.tree, "Pressable", (e) => labelsOf(e).includes("count 0")).props.onPress();
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("count 1"));
  // the page redraws (a switch changed): the custom component is the same component
  find(m.tree, "TableSwitchRow", (e) => e.props.label === "Flag").props.onValueChange(true);
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("count 1"), "state kept: " + labelsOf(m.tree).join(" | "));
  refreshInRender = true;
  const before = w.T.stateUpdates || 0;
  m.rerender();
  m.rerender();
  assert.equal(w.T.stateUpdates || 0, before, "no update scheduled while rendering");
  assert.equal(w.logs().filter((t) => /during render\(\) doesn't redraw/.test(t)).length, 1, "warned once");
});

test("disabled items do nothing when pressed, even if Discord's row ignores `disabled`", async () => {
  const w = createWorld().loadCore();
  const pressed = [];
  w.fushicho.plugins.register({
    id: "dis", name: "Dis", start() {},
    settings: { items: [
      { type: "link", title: "Site", url: "https://example.com/", disabled: true },
      { type: "button", title: "Go", disabled: () => true, onPress: () => pressed.push("go") },
      { type: "page", id: "sub", title: "Sub", disabled: true, items: [] },
      { type: "switch", key: "sw", title: "Sw", disabled: true },
    ] },
  });
  w.boot();
  const m = openPage(w, "plugin:dis");
  for (const label of ["Site", "Go", "Sub"]) {
    const row = find(m.tree, "TableRow", (e) => e.props.label === label);
    assert.equal(row.props.disabled, true, label);
    row.props.onPress();
  }
  find(m.tree, "TableSwitchRow", (e) => e.props.label === "Sw").props.onValueChange(true);
  await w.settle();
  assert.equal((w.T.opened || []).length, 0, "link not opened");
  assert.deepEqual(pressed, []);
  assert.equal(w.T.navigation.pushes.length, 0, "sub page not opened");
  w.tick(2000);
  assert.equal(((w.savedConfig() || {}).plugins || { settings: {} }).settings.dis, undefined, "nothing saved");
});

test("settings.define through the api of a stopped run doesn't replace the page of the next run", () => {
  const w = createWorld().loadCore();
  const apis = [];
  w.fushicho.plugins.register({
    id: "gen", name: "Gen", start(a) { apis.push(a); a.settings.define({ items: [{ type: "info", text: "run " + apis.length }] }); },
  });
  w.boot();
  w.fushicho.plugins.stop("gen");
  w.fushicho.plugins.start("gen");
  assert.equal(apis.length, 2);
  apis[0].settings.define({ items: [{ type: "info", text: "stale" }] });
  const labels = labelsOf(openPage(w, "plugin:gen").tree);
  assert.ok(labels.includes("run 2") && !labels.includes("stale"), labels.join(" | "));
  assert.ok(w.hasLog(/is stopped: settings.define\(\) through its old api is ignored/));
  // defining many times keeps one cleanup; stopping goes back to no page
  for (let i = 0; i < 5; i++) apis[1].settings.define({ items: [{ type: "info", text: "again " + i }] });
  assert.ok(labelsOf(openPage(w, "plugin:gen").tree).includes("again 4"));
  w.fushicho.plugins.stop("gen");
  assert.ok(labelsOf(openPage(w, "plugin:gen").tree).includes("This plugin has no settings"));
});

test("crashes page: empty list says so; the logs page links to it", () => {
  const w = createWorld().loadCore().boot();
  assert.ok(labelsOf(openPage(w, "crashes").tree).includes("No crashes recorded"));
  assert.ok(labelsOf(openPage(w, "logs").tree).includes("Crashes"));
});

test("a page that comes back from below another one shows what was changed there", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "p", name: "P", start() {} });
  w.boot();
  const listeners = { focus: [], blur: [] };
  let removed = 0;
  w.T.navigation.addListener = (ev, fn) => { listeners[ev].push(fn); return () => { removed++; }; };
  const m = openPage(w, "plugins");
  const sw = () => byKey(m.tree, "p:p", "TableRow").props.trailing.props.value;
  assert.equal(sw(), true);
  const updates = () => w.T.stateUpdates || 0;
  let before = updates();
  listeners.focus[0]();
  assert.equal(updates(), before, "its first focus, as it opens, doesn't draw it twice");
  // The plugin's own page opens above it, and the plugin is turned off there.
  listeners.blur[0]();
  w.fushicho.plugins.setEnabled("p", false);
  before = updates();
  listeners.focus[0]();
  assert.equal(updates(), before + 1, "asks to be drawn again");
  m.rerender();
  assert.equal(sw(), false);
  assert.equal(listeners.focus.length, 1, "listens once, however often it is drawn");
});

test("number setting: plus and minus keep the value's own decimals", () => {
  const w = createWorld().loadCore();
  let api;
  w.fushicho.plugins.register({ id: "p", settings: { items: [
    { type: "number", key: "half", title: "Half", min: 0.5, max: 9.5, default: 0.5 },
    { type: "number", key: "tenth", title: "Tenth", step: 0.1, default: 0.2 },
    { type: "number", key: "tiny", title: "Tiny", step: 1e-7, default: 0 },
  ] }, start(a) { api = a; } });
  w.boot();
  const m = openPage(w, "plugin:p");
  const press = (row, which) => { byKey(byKey(m.tree, row, "TableRow").props.trailing, which).props.onPress(); m.rerender(); };
  press("i0:half", "inc");
  assert.equal(api.settings.get("half"), 1.5);
  press("i0:half", "inc");
  press("i0:half", "dec");
  press("i0:half", "dec");
  assert.equal(api.settings.get("half"), 0.5);
  press("i1:tenth", "inc");
  assert.equal(api.settings.get("tenth"), 0.3);
  press("i2:tiny", "inc");
  assert.equal(api.settings.get("tiny"), 1e-7);
});

test("settings items: visible hides an item unless it says yes; a page may have any allowed id", () => {
  const w = createWorld().loadCore();
  let api;
  w.fushicho.plugins.register({ id: "p", settings: { items: [
    { type: "text", key: "name", title: "Name" },
    { type: "switch", key: "s", title: "Only with a name", visible: (get) => get("name") },
    { type: "switch", key: "u", title: "Nothing returned", visible: () => {} },
    { type: "page", id: "constructor", title: "Builder", items: [] },
  ] }, start(a) { api = a; } });
  w.boot();
  const m = openPage(w, "plugin:p");
  assert.ok(!labelsOf(m.tree).includes("Only with a name"));
  assert.ok(!labelsOf(m.tree).includes("Nothing returned"));
  assert.ok(labelsOf(m.tree).includes("Builder"), labelsOf(m.tree).join("|"));
  api.settings.set("name", "x");
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Only with a name"));
});

test("after a start in safe mode the pages say plugins aren't loaded, not that there are none", () => {
  const native = { ...DEFAULT_NATIVE, safeModeReason: "crash-loop" };
  const w = createWorld({ native }).loadCore().boot();
  assert.equal(byKey(openPage(w).tree, "plugins", "TableRow").props.subLabel, "Not loaded: Discord started in safe mode");
  let row = byKey(openPage(w, "plugins").tree, "skipped", "TableRow");
  assert.equal(row.props.label, "Your plugins aren't loaded");
  assert.match(row.props.subLabel, /Turn safe mode off, then reload Discord/);
  w.fushicho.app.setSafeMode(false);
  row = byKey(openPage(w, "plugins").tree, "skipped", "TableRow");
  assert.match(row.props.subLabel, /Reload Discord to load them/);
  // With an unreadable config file safe mode can't be turned off: only a restart helps.
  const unreadable = createWorld({ native: { ...DEFAULT_NATIVE, safeModeReason: "config-unreadable" } }).loadCore().boot();
  row = byKey(openPage(unreadable, "plugins").tree, "skipped", "TableRow");
  assert.match(row.props.subLabel, /Restart Discord to try again/);
});

test("the title a plugin gives its settings page is shown, unless it is the plugin's name", () => {
  const w = createWorld().loadCore();
  const items = [{ type: "info", text: "x" }];
  // Reading a setting first must not make the plugin's id its title.
  w.fushicho.plugins.register({ id: "a", name: "Plugin A", settings: { title: "Fancy options", items }, start(api) { api.settings.get("k"); } });
  w.fushicho.plugins.register({ id: "b", name: "Plugin B", settings: { items }, start(api) { api.settings.get("k"); } });
  w.fushicho.plugins.register({ id: "c", name: "Plugin C", settings: { title: "Plugin C", items }, start() {} });
  w.boot();
  const count = (page, text) => labelsOf(openPage(w, page).tree).filter((t) => t === text).length;
  assert.equal(count("plugin:a", "Fancy options"), 1);
  assert.equal(count("plugin:b", "b"), 0);
  assert.equal(count("plugin:c", "Plugin C"), 1, "not twice");
});
