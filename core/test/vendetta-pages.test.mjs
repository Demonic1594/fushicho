// Pages Vendetta-format plugins open with navigation.push("VendettaCustomPage",
// { title, render }) (src/compat/pages.ts, ui/settings.ts): a hidden settings
// route when Discord's route table is there, else the page opens inside the
// plugin's settings page. Only our own fixture plugin runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { collectElements, labelsOf, mount } from "./helpers/harness.mjs";
import { plain, vdWorld } from "./helpers/vendetta.mjs";

const ROUTE = "VendettaCustomPage";

// Our fixture: a settings component that keeps the navigation it got from
// vendetta.metro.common.NavigationNative, and two page components.
const PAGES_PLUGIN = `(function () {
  var c = vendetta.metro.common;
  globalThis.__vd = vendetta;
  function Sub() { return c.React.createElement("Text", null, "Sub page"); }
  function Deeper() { return c.React.createElement("Text", null, "Deeper page"); }
  function Broken() { throw new Error("page broke"); }
  globalThis.__vdPages = { Sub: Sub, Deeper: Deeper, Broken: Broken };
  return {
    onLoad: function () {},
    settings: function PagesSettings() {
      globalThis.__vdNav = c.NavigationNative.useNavigation();
      return c.React.createElement("Text", null, "Plugin settings");
    },
  };
})()`;

const config = (w) => w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);

function pluginPage(w, id) {
  const Screen = config(w).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + id } } }), w.T);
}

test("VendettaCustomPage is a hidden settings route: no row, its screen renders params.render and sets the header from the other params", async () => {
  const { w } = await vdWorld({ code: PAGES_PLUGIN });
  const cfg = config(w);
  const row = cfg[ROUTE];
  assert.ok(row, "route registered");
  assert.equal(row.type, "route");
  assert.equal(row.unsearchable, true);
  assert.equal(row.screen.route, ROUTE);
  assert.ok(w.hasLog(/settings: hidden route added: VendettaCustomPage/));
  // no section lists it
  const sections = w.T.overviewNode.sections;
  assert.ok(sections.every((s) => s.settings.indexOf(ROUTE) === -1));

  const Screen = row.screen.getComponent();
  const nav = { options: [], setOptions(o) { this.options.push(o); } };
  const headerRight = () => null;
  const params = { title: "Presets", render: w.context.__vdPages.Sub, headerRight, noErrorBoundary: true };
  const m = mount(w.T.React.createElement(Screen, { navigation: nav, route: { params } }), w.T);
  assert.ok(labelsOf(m.tree).includes("Sub page"), labelsOf(m.tree).join(" | "));
  assert.equal(nav.options.length, 1);
  assert.deepEqual(Object.keys(nav.options[0]).sort(), ["headerRight", "title"], "render and noErrorBoundary are not header options");
  assert.equal(nav.options[0].title, "Presets");
  assert.equal(nav.options[0].headerRight, headerRight);

  // a page that throws stays inside Fushicho's boundary, also with noErrorBoundary
  const broken = mount(w.T.React.createElement(Screen, { navigation: nav, route: { params: { title: "Bad", render: w.context.__vdPages.Broken, noErrorBoundary: true } } }), w.T);
  assert.ok(labelsOf(broken.tree).some((t) => /The Bad page failed to render: page broke/.test(t)), labelsOf(broken.tree).join(" | "));
  // no render component: a plain note, no crash
  const empty = mount(w.T.React.createElement(Screen, { navigation: nav, route: { params: { title: "Nothing" } } }), w.T);
  assert.ok(labelsOf(empty.tree).some((t) => /nothing to show/.test(t)));
});

test("VendettaCustomPage pushed without params sets the header once, not on every render", async () => {
  const { w } = await vdWorld({ code: PAGES_PLUGIN });
  const Screen = config(w)[ROUTE].screen.getComponent();
  const nav = { options: [], setOptions(o) { this.options.push(o); } };
  const m = mount(w.T.React.createElement(Screen, { navigation: nav, route: {} }), w.T);
  m.rerender();
  m.rerender();
  assert.ok(labelsOf(m.tree).some((t) => /nothing to show/.test(t)));
  assert.equal(nav.options.length, 1, "setOptions re-renders the screen in React Navigation: once only, or it never stops");
});

test("with the route there, a plugin's push goes to Discord's navigation unchanged", async () => {
  const { w, info } = await vdWorld({ code: PAGES_PLUGIN });
  const m = pluginPage(w, info.id);
  assert.ok(labelsOf(m.tree).includes("Plugin settings"), labelsOf(m.tree).join(" | "));
  const params = { title: "Sub", render: w.context.__vdPages.Sub };
  w.context.__vdNav.push(ROUTE, params);
  w.context.__vdNav.navigate({ name: ROUTE, params });
  const pushed = w.T.navigation.pushes.filter((p) => p.route === ROUTE);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].params, params);
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Plugin settings"), "the settings page stays");
  assert.ok(!w.hasLog(/isn't a route/));
});

test("when the navigator has no such route, the page opens inside the plugin's settings page, with Back and the back button", async () => {
  // The navigator lists its routes and VendettaCustomPage isn't one (as if Discord ignored the hidden route).
  const { w, info } = await vdWorld({ code: PAGES_PLUGIN, options: { routeNames: ["FUSHICHO_SETTINGS", "FUSHICHO_SETTINGS_PAGE"] } });
  const m = pluginPage(w, info.id);
  assert.ok(labelsOf(m.tree).includes("Plugin settings"));
  const pushesBefore = w.T.navigation.pushes.length;
  w.context.__vdNav.push(ROUTE, { title: "Sub", render: w.context.__vdPages.Sub });
  m.rerender();
  let labels = labelsOf(m.tree);
  assert.ok(labels.includes("Sub page"), labels.join(" | "));
  assert.ok(!labels.includes("Plugin settings"), "shown in place of the settings");
  assert.ok(labels.includes("Back") && labels.includes("To ApiProbe"), labels.join(" | "));
  assert.equal(w.T.navigation.pushes.length, pushesBefore, "nothing pushed on Discord's navigation");
  assert.ok(w.T.navigation.options.some((o) => o.title === "Sub" && !("render" in o)), JSON.stringify(plain(w.T.navigation.options)));
  assert.equal(w.logs().filter((t) => /VendettaCustomPage isn't a route in this Discord's settings/.test(t)).length, 1);

  // a page can open another one (the object form of navigate too); Back returns one step
  w.context.__vdNav.navigate({ name: ROUTE, params: { title: "Deeper", render: w.context.__vdPages.Deeper } });
  m.rerender();
  labels = labelsOf(m.tree);
  assert.ok(labels.includes("Deeper page") && labels.includes("To Sub"), labels.join(" | "));
  collectElements(m.tree).find((e) => e.props && e.props.label === "Back").props.onPress();
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Sub page"));
  // the hardware back button closes the last one
  const handlers = w.T.backHandlers || [];
  assert.ok(handlers.length >= 1, "back button handled while a page is open");
  assert.equal(handlers[handlers.length - 1](), true);
  m.rerender();
  assert.ok(labelsOf(m.tree).includes("Plugin settings"));
  assert.equal(w.T.navigation.options[w.T.navigation.options.length - 1].title, "ApiProbe", "the header is the plugin's again");
  // other navigation calls still reach Discord's navigation
  w.context.__vdNav.push("SOMETHING_ELSE", { a: 1 });
  assert.equal(w.T.navigation.pushes[w.T.navigation.pushes.length - 1].route, "SOMETHING_ELSE");
  assert.equal(w.context.__vdNav.setOptions, w.T.navigation.setOptions);
});

test("without Discord's settings route table the route can't be added, and the log says so", async () => {
  const { w } = await vdWorld({ code: PAGES_PLUGIN, extraModules: [{ id: IDS.rendererConfig, code: `exports.notTheRendererConfig = 1;` }] });
  assert.ok(!w.hasLog(/hidden route added/));
  w.tick(30000);
  await w.settle();
  assert.ok(w.hasLog(/VendettaCustomPage not registered either; Vendetta plugin pages open inside the plugin's settings page instead/));
});

test("plugins that never push get Discord's NavigationNative members unchanged", async () => {
  const { w, vd } = await vdWorld({ code: PAGES_PLUGIN });
  const N = vd.metro.common.NavigationNative;
  const real = w.run(`__r(${IDS.navigationNative})`);
  assert.equal(N.NavigationContainer, real.NavigationContainer);
  assert.equal(N.useRoute, real.useRoute);
  assert.equal(N, vd.metro.common.NavigationNative, "the same object each time");
  // outside a plugin's settings page (no host) useNavigation returns Discord's object itself
  assert.equal(N.useNavigation(), w.T.navigation);
});
