// Asset lookup for icons whose modules Discord hasn't loaded yet
// (src/compat/ui.ts, eager.loadAsset): asset modules are told apart by their
// one dependency (the asset registry) and loaded one at a time until the
// name shows up; the answer is cached as "asset:<name>". Fake modules only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { pump, vdWorld } from "./helpers/vendetta.mjs";

const CACHE = "vendetta/metro-cache.json";

// Like Discord's asset modules: one dependency, the registry, called with a packager asset.
const asset = (id, name, type = "png") => ({
  id,
  deps: [IDS.assets],
  code: `(__test.assetInits = __test.assetInits || []).push(${JSON.stringify(name)});
    module.exports = require(_dependencyMap[0]).registerAsset({ __packager_asset: true, name: ${JSON.stringify(name)}, type: ${JSON.stringify(type)}, httpServerLocation: "/assets/icons", width: 24, height: 24, scales: [1] });`,
});
// A module with one dependency that isn't the registry: never loaded for an asset.
const other = { id: 405, deps: [IDS.react], code: `(__test.assetInits = __test.assetInits || []).push("not-an-asset"); module.exports = { notAnAsset: true };` };
// A module whose one dependency Discord hasn't loaded: that dependency is never loaded just to see what it is.
const unloadedDep = { id: 407, code: `(__test.assetInits = __test.assetInits || []).push("dep-407"); module.exports = { registerAsset: function () { return 0; } };` };
const behindUnloaded = { id: 406, deps: [407], code: `(__test.assetInits = __test.assetInits || []).push("ic_hidden"); module.exports = require(_dependencyMap[0]).registerAsset({ name: "ic_hidden", type: "png" });` };
const MODULES = [asset(400, "ic_one"), asset(401, "ic_two"), other, asset(402, "ic_three"), asset(403, "ic_three", "svg"), behindUnloaded, unloadedDep];
// appRegistry: the probe's start then finds React Native without loading every module.
const OPTIONS = { appRegistry: true };

test("an icon whose module hasn't loaded is found by loading asset modules one by one, and only those", async () => {
  const { w, vd } = await vdWorld({ options: OPTIONS, extraModules: MODULES });
  assert.equal(w.T.assetInits, undefined, "no asset module loaded at start");
  const id = vd.ui.assets.getAssetIDByName("ic_two");
  assert.equal(typeof id, "number");
  assert.equal(vd.ui.assets.getAssetByID(id).name, "ic_two");
  assert.deepEqual([...w.T.assetInits], ["ic_one", "ic_two"], "stopped at the module that registered it");
  assert.equal(vd.ui.assets.getAssetByName("ic_two").httpServerLocation, "/assets/icons");

  // the search stops at the first module with the name (here its png; the svg module stays unloaded)
  const three = vd.ui.assets.getAssetIDByName("ic_three");
  assert.equal(vd.ui.assets.getAssetByID(three).type, "png");
  assert.ok(!w.T.assetInits.includes("not-an-asset"));
  // a name nobody registers: every asset module is loaded once, the other modules never
  assert.equal(vd.ui.assets.getAssetIDByName("ic_nope"), undefined);
  assert.deepEqual([...w.T.assetInits].sort(), ["ic_one", "ic_three", "ic_three", "ic_two"]);
  const walks = w.fushicho.vendetta.stats().walks;
  assert.equal(vd.ui.assets.getAssetIDByName("ic_nope"), undefined);
  assert.equal(w.fushicho.vendetta.stats().walks, walks, "asked again: answered without a search");
  // now that the svg is registered too, Android gets it
  assert.equal(vd.ui.assets.getAssetByID(vd.ui.assets.getAssetIDByName("ic_three")).type, "svg");

  w.tick(10000);
  await w.settle();
  const cache = JSON.parse(w.T.fs[CACHE]);
  assert.deepEqual(cache.keys["asset:ic_two"], { id: 401 });
  assert.ok(typeof cache.keys["asset:ic_nope"].none === "number");
  assert.equal(w.logs().filter((t) => /icon names? not found/.test(t)).length, 1);
  assert.ok(w.hasLog(/vendetta: 1 icon name not found in this Discord \(plugins get undefined\): ic_nope/));
});

test("a later start loads only the cached module, and a cached miss loads nothing", async () => {
  const first = await vdWorld({ options: OPTIONS, extraModules: MODULES });
  first.vd.ui.assets.getAssetIDByName("ic_three");
  first.vd.ui.assets.getAssetIDByName("ic_nope");
  first.w.tick(10000);
  await first.w.settle();
  const saved = { [CACHE]: first.w.T.fs[CACHE] };

  const { w, vd } = await vdWorld({ options: OPTIONS, extraModules: MODULES, fs: saved });
  await pump(w, 2);
  const id = vd.ui.assets.getAssetIDByName("ic_three");
  assert.equal(vd.ui.assets.getAssetByID(id).name, "ic_three");
  assert.deepEqual([...w.T.assetInits], ["ic_three"], "only the module the cache names");
  assert.equal(vd.ui.assets.getAssetIDByName("ic_nope"), undefined);
  assert.deepEqual([...w.T.assetInits], ["ic_three"], "the cached miss loads nothing");
  assert.ok(w.fushicho.vendetta.stats().cacheHits >= 2);
});

test("assets registered after a lookup are found without a walk (registerAsset is followed)", async () => {
  const { w, vd } = await vdWorld({ options: OPTIONS, extraModules: MODULES });
  assert.equal(vd.ui.assets.getAssetIDByName("ic_late"), undefined);
  const walks = w.fushicho.vendetta.stats().walks;
  assert.equal(w.run(`__r(${IDS.assets}).registerAsset.fushichoAssetHook`), true, "hooked");
  // Discord (or a plugin) registers one later
  const registered = w.run(`__r(${IDS.assets}).registerAsset({ name: "ic_late", type: "png", httpServerLocation: "/assets/late" })`);
  assert.equal(vd.ui.assets.getAssetIDByName("ic_late"), registered);
  assert.equal(w.fushicho.vendetta.stats().walks, walks, "no search for it");
  // the registry still returns Discord's own ids
  assert.equal(w.run(`__r(${IDS.assets}).getAssetByID(${registered}).name`), "ic_late");
});

test("without forced loading (switch off) an unloaded icon isn't searched for and nothing is cached", async () => {
  const { w, vd } = await vdWorld({ options: OPTIONS, extraModules: MODULES });
  w.fushicho.vendetta.setForceLoading(false);
  assert.equal(vd.ui.assets.getAssetIDByName("ic_two"), undefined);
  assert.equal(w.T.assetInits, undefined, "nothing loaded");
  w.tick(10000);
  await w.settle();
  const text = w.T.fs[CACHE];
  assert.ok(!text || !JSON.parse(text).keys["asset:ic_two"]);
});
