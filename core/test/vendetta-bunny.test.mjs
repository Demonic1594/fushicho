// The global `bunny` (src/compat/bunny.ts) that newer Vendetta-format plugins
// use next to `vendetta`, mapped onto Fushicho's own parts. The calls are the
// ones published plugins make; the plugins and Discord modules here are ours.
import assert from "node:assert/strict";
import { test } from "node:test";
import { plain, pump, vdWorld } from "./helpers/vendetta.mjs";

/** A plugin whose onLoad gets `bunny` the way published ones read it (while their code runs). */
const plugin = (onLoad, top = "") => `(function () { ${top}; return { onLoad: function () { ${onLoad} }, onUnload: function () {} }; })()`;

const pathModule = (id, path, body) => ({ id, code: `${body}\nrequire(9050).fileFinishedImporting(${JSON.stringify(path)});` });
const importTracker = { id: 9050, code: `module.exports = { fileFinishedImporting: function () {} };` };

test("bunny is there while a plugin's code runs, with the finders, common modules, components, ui and utils", async () => {
  const { w } = await vdWorld({ code: plugin(`
    __test.out = {
      sameFinder: bunny.metro.findByProps === vendetta.metro.findByProps,
      common: bunny.metro.common.React === vendetta.metro.common.React && bunny.metro.common.ReactNative === vendetta.metro.common.ReactNative,
      row: typeof bunny.metro.common.components.TableRow, rowSame: bunny.metro.common.components.TableRow === vendetta.ui.components.TableRow,
      ui: bunny.ui.toasts === vendetta.ui.toasts, tree: bunny.utils.findInReactTree === vendetta.utils.findInReactTree,
      viaWindow: globalThis.bunny === bunny, asset: typeof bunny.api.assets.findAssetId,
    };`) });
  const out = plain(w.T.out);
  assert.equal(out.rowSame, true);
  delete out.row;
  delete out.rowSame;
  assert.deepEqual(out, { sameFinder: true, common: true, ui: true, tree: true, viaWindow: true, asset: "function" });
});

test("findByFilePath loads the module with that path; its second argument picks the default export", async () => {
  const extraModules = [
    importTracker,
    pathModule(9000, "modules/action_sheet/native/Sheet.tsx", `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = { isDefault: true }; exports.other = 1; __test.sheetLoads = (__test.sheetLoads || 0) + 1;`),
    pathModule(9001, "design/Plain.tsx", `module.exports = { plainOne: 1 };`),
  ];
  const { w } = await vdWorld({ extraModules, code: plugin(`
    var m = bunny.metro;
    var sheet = m.findByFilePath("modules/action_sheet/native/Sheet.tsx", false);
    __test.out = { module: sheet && sheet.other, def: m.findByFilePath("modules/action_sheet/native/Sheet.tsx", true).isDefault,
      byDefaultTheModule: "default" in m.findByFilePath("modules/action_sheet/native/Sheet.tsx"),
      plain: m.findByFilePath("design/Plain.tsx").plainOne, lazy: m.findByFilePathLazy("design/Plain.tsx").plainOne,
      missing: m.findByFilePath("no/such/File.tsx") === undefined };`) });
  assert.deepEqual(plain(w.T.out), { module: 1, def: true, byDefaultTheModule: true, plain: 1, lazy: 1, missing: true });
  assert.equal(w.T.sheetLoads, 1);
});

test("createFilterDefinition makes filters the finders and createLazyModule take; byRaw gives the whole module", async () => {
  const extraModules = [{ id: 9000, code: `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = { type: { displayName: "ChatThing" }, mark: 5 }; exports.beside = 6;` }];
  const { w } = await vdWorld({ extraModules, code: plugin(`
    var m = bunny.metro;
    var byTypeDisplayName = m.factories.createFilterDefinition(function (args, x) { return !!(x && x.type && x.type.displayName === args[0]); }, function (args) { return "test." + args[0]; });
    __test.out = { found: m.find(byTypeDisplayName("ChatThing")).mark, lazy: m.lazy.createLazyModule(byTypeDisplayName("ChatThing")).mark,
      raw: m.lazy.createLazyModule(byTypeDisplayName.byRaw("ChatThing")).beside, none: m.find(byTypeDisplayName("Nope")) === undefined,
      simple: m.find(m.factories.createSimpleFilter(function (x) { return x.mark === 5; }, "test.mark")).mark };`) });
  assert.deepEqual(plain(w.T.out), { found: 5, lazy: 5, raw: 6, none: true, simple: 5 });
});

test("proxyLazy and lazyDestructure look things up on first use only", async () => {
  const { w } = await vdWorld({ code: plugin(`
    var lazy = bunny.utils.lazy, runs = 0;
    var one = lazy.proxyLazy(function () { runs++; return { hello: function (n) { return "hi " + n; } }; });
    var parts = lazy.lazyDestructure(function () { runs++; return { add: function (a, b) { return a + b; }, box: { v: 3 } }; });
    var add = parts.add, box = parts.box;
    var before = runs;
    __test.out = { before: before, hello: one.hello("x"), again: one.hello("y"), add: add(1, 2), box: box.v, runs: runs };
    var broken = lazy.proxyLazy(function () { return undefined; });
    try { broken.x; __test.out.broken = "no error"; } catch (e) { __test.out.broken = "threw"; }`) });
  assert.deepEqual(plain(w.T.out), { before: 0, hello: "hi x", again: "hi y", add: 3, box: 3, runs: 2, broken: "threw" });
});

test("bunny's patches belong to the plugin: they count for it and are undone when it stops", async () => {
  const { w, info } = await vdWorld({ code: plugin(`
    globalThis.__target = { f: function () { return 1; }, later: function () { return 10; } };
    P.after("f", __target, function (args, ret) { return ret + 1; });
    P.instead.await("later", Promise.resolve(__target), function (args, orig) { return orig.apply(this, args) + 5; });`, "var P = bunny.api.patcher") });
  await pump(w);
  assert.equal(w.context.__target.f(), 2);
  assert.equal(w.context.__target.later(), 15);
  w.fushicho.plugins.setEnabled(info.id, false);
  await pump(w);
  assert.equal(w.context.__target.f(), 1);
  assert.equal(w.context.__target.later(), 10);
});

test("onJsxCreate changes elements of the named component, and Discord's jsx is back to its own afterwards", async () => {
  const extraModules = [{ id: 9000, code: `module.exports = { jsx: function (type, props) { return { type: type, props: props }; }, jsxs: function (type, props) { return { type: type, props: props }; }, Fragment: 1 }; globalThis.__jsx = module.exports; __test.plainJsx = module.exports.jsx;` }];
  const { w, info } = await vdWorld({ extraModules, code: plugin(`
    var jsx = bunny.api.react.jsx;
    function first(Component, ret) { ret.props.seen = Component.name; }
    function second(Component, ret) { return { type: ret.type, props: { replaced: ret.props.seen } }; }
    jsx.onJsxCreate("Badge", first); jsx.onJsxCreate("Badge", second);
    __test.removeSecond = function () { jsx.deleteJsxCreate("Badge", second); };
    __test.removeFirst = function () { jsx.deleteJsxCreate("Badge", first); };`) });
  const make = () => plain(w.run(`(function () { function Badge() {} function Other() {} var j = __jsx; return [j.jsx(Badge, { a: 1 }).props, j.jsxs({ type: Badge }, { a: 2 }).props, j.jsx(Other, { a: 3 }).props, j.jsx("View", { a: 4 }).props]; })()`));
  assert.deepEqual(make()[0], { replaced: "Badge" });
  assert.deepEqual(make().slice(2), [{ a: 3 }, { a: 4 }]);
  w.T.removeSecond();
  assert.deepEqual(make()[0], { a: 1, seen: "Badge" });
  w.T.removeFirst();
  assert.equal(w.context.__jsx.jsx, w.T.plainJsx, "no hook on every element once nobody listens");
  w.fushicho.plugins.setEnabled(info.id, false);
  await pump(w);
  assert.equal(w.context.__jsx.jsx, w.T.plainJsx);
});

test("themes and fonts are honestly empty: reading works, choosing one says it isn't supported", async () => {
  const { w } = await vdWorld({ code: plugin(`
    var b = globalThis.bunny;
    __test.out = { fonts: Object.keys(b.fonts.fonts), themes: Object.values(b.themes.themes), current: b.themes.getCurrentTheme(), fromLoader: b.themes.getThemeFromLoader() };
    b.themes.selectTheme(null);
    try { b.themes.selectTheme({ id: "x", data: {} }); __test.out.select = "no error"; } catch (e) { __test.out.select = e.message; }`) });
  const out = plain(w.T.out);
  assert.match(out.select, /Themes aren't supported/);
  delete out.select;
  assert.deepEqual(out, { fonts: [], themes: [], current: null, fromLoader: null });
});

test("a part of bunny that Fushicho lacks reads as undefined and is named in the log once", async () => {
  const { w } = await vdWorld({ code: plugin(`__test.out = [bunny.api.flux, bunny.api.flux, bunny.nonsense, "metro" in bunny, "nonsense" in bunny];`) });
  assert.deepEqual([...w.T.out], [undefined, undefined, undefined, true, false]);
  assert.equal(w.T.logs.filter((l) => /bunny\.api\.flux/.test(l.text)).length, 1);
});

test("without a Vendetta plugin there is no bunny, and one that is already there is left alone", async () => {
  const { w } = await vdWorld({ before: `globalThis.bunny = { mine: true };`, code: plugin(`__test.out = bunny.mine;`) });
  assert.equal(w.T.out, true);
  const { createWorld } = await import("./helpers/harness.mjs");
  const plainWorld = createWorld().loadCore();
  plainWorld.boot({});
  assert.equal("bunny" in plainWorld.context, false);
});

// 10 of 116 published plugins register a command next to what they really do.
test("a Discord without the command list costs a plugin its command, not everything else", async () => {
  const { w, info } = await vdWorld({ code: plugin(`
    var undo = vendetta.commands.registerCommand({ name: "hi", description: "x", execute: function () {} });
    __test.out = { undo: typeof undo, twice: [undo(), undo()] };
    globalThis.__t = { f: function () { return 1; } };
    vendetta.patcher.after("f", __t, function () { return 2; });`) });
  assert.equal(info.running, true);
  assert.equal(w.context.__t.f(), 2);
  assert.deepEqual(plain(w.T.out), { undo: "function", twice: [true, false] });
  assert.ok(w.T.logs.some((l) => /command \/hi .*command list was not found/.test(l.text)));
});
