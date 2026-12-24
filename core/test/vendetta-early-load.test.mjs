// Finders of Vendetta plugins load modules Discord hasn't needed yet, most of
// them on a miss. Some of Discord's modules change something for everyone when
// they load; these are the ones that must not. The modules here are our own,
// shaped after what moment and React Native document.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld } from "./helpers/harness.mjs";
import { loadSrc, memLog } from "./helpers/unit.mjs";
import { installed, pump, vdWorld } from "./helpers/vendetta.mjs";

const MOMENT = { id: 300, code: `
  var current = "en", known = { en: 1 };
  function moment() {} moment.isMoment = function () {};
  moment.locale = function (l) { if (l && known[l]) current = l; return current; };
  moment.defineLocale = function (name, config) { known[name] = config; current = name; return config; };
  module.exports = moment; globalThis.__moment = moment;` };
const LOCALES = ["hi", "fr"].map((l, i) => ({ id: 301 + i, code: `module.exports = require(300).defineLocale("${l}", { months: [] });` }));
const MISS = `({ onLoad: function () { globalThis.__vd = vendetta; vendetta.metro.findByProps("nothingHasThisProp"); } })`;

test("a search that loads every language of moment leaves the language of Discord's times alone", async () => {
  const { w } = await vdWorld({ code: MISS, extraModules: [MOMENT, ...LOCALES] });
  assert.equal(w.context.__moment.locale(), "en");
  assert.equal(w.context.__moment.locale("hi"), "hi", "the languages are there");
  w.run(`__moment.defineLocale("de", {})`);
  assert.equal(w.context.__moment.locale(), "de", "Discord's own loading works as always");
});

const REGISTRY = { id: 310, code: `
  var views = {};
  exports.customBubblingEventTypes = {}; exports.customDirectEventTypes = {};
  exports.register = function (name, callback) { if (views[name]) throw new Error("Tried to register two views with the same name " + name); views[name] = callback; return name; };
  exports.get = function (name) { return views[name](); };
  globalThis.__registry = exports;` };

test("two modules that register the same native view both load: the one Discord needs later doesn't fail", async () => {
  const views = [311, 312].map((id) => ({ id, code: `module.exports = { view${id}: require(310).register("RNCThing", function () { return ${id}; }) };` }));
  const { w, vd } = await vdWorld({ code: MISS, extraModules: [REGISTRY, ...views] });
  assert.equal(vd.metro.findByProps("view312").view312, "RNCThing");
  assert.equal(w.run("__r(312)").view312, "RNCThing");
  assert.equal(w.context.__registry.get("RNCThing"), 311, "the first one stays");
  assert.throws(() => w.context.__registry.register("Bad", 5) && w.context.__registry.get("Bad"), "other mistakes still show");
});

test("a second copy of React's renderer is never loaded: it would take Discord's touch events", async () => {
  const renderer = (id, name) => ({ id, code: `(__test.renderers = __test.renderers || []).push("${name}"); exports.findHostInstance_DEPRECATED = function () {}; exports.render = function () {}; exports.${name} = 1;` });
  const flags = { id: 319, code: `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = { reactProfilingEnabled: false };` };
  for (const [first, second] of [["prod", "profiling"], ["profiling", "prod"]]) {
    for (const used of [320, 321]) {
      const plugin = await installed(`({ onLoad: function () { globalThis.__vd = vendetta; vendetta.metro.findAll(function () { return false; }); vendetta.metro.findByProps("nothingHasThisProp"); } })`);
      const w = createWorld().loadCore();
      w.run(plugin.text, plugin.file);
      w.boot({ extraModules: [flags, renderer(320, first), renderer(321, second), { id: 322, code: `module.exports = { after: 1 };` }], mainExtra: `require(319); require(${used});` });
      await pump(w);
      assert.equal(w.fushicho.plugins.list()[0].running, true);
      assert.deepEqual([...w.T.renderers], [used === 320 ? first : second]);
      assert.equal(w.context.__vd.metro.findByProps("after").after, 1);
      assert.equal(w.run(`__r(${used === 320 ? 321 : 320})`).findHostInstance_DEPRECATED !== undefined, true, "Discord itself still can");
    }
  }
});

test("the modules next to a renderer are only passed over, not remembered as broken", async () => {
  const { createEager } = await loadSrc("src/compat/eager.ts");
  const up = { 2: { findHostInstance_DEPRECATED: () => {} } };
  let text = null;
  const eager = createEager({
    ids: () => [1, 2, 3, 4], initialised: (id) => id in up, exportsOf: (id) => up[id],
    load: (id) => ({ ok: true, exports: (up[id] = { ["m" + id]: 1 }) }),
  }, memLog(), "1", { load: () => Promise.resolve(null), save: (t) => { text = t; } }, () => true);
  await eager.ready();
  assert.equal(eager.find(eager.filters.byProps("m1")), undefined);
  eager.flushCache();
  assert.equal(JSON.parse(text).broken, undefined);
  up[1] = { m1: 5 }; // Discord loaded it
  assert.equal(eager.find(eager.filters.byProps("m1")).m1, 5);
});

test("findByName(\"create\") gives the store maker plugins want (a default export), not any function of that name", async () => {
  const extraModules = [
    { id: 300, code: `module.exports = function create() { return "something else"; };` },
    { id: 301, code: `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = function create() { return "a store"; };` },
  ];
  const { vd } = await vdWorld({ extraModules });
  assert.equal(vd.metro.findByName("create")(), "a store");
  assert.equal(vd.metro.findByName("create", true)(), "something else", "asked for exactly: as it says");
  const alone = await vdWorld({ extraModules: [extraModules[0]] });
  assert.equal(alone.vd.metro.findByName("create")(), "something else");
});
