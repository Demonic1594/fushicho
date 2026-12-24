// Scopes (src/scope.ts): what an owner set up is kept in a Set (undone once,
// removed cleanly, newest first at dispose), and patches on objects that
// aren't a module's exports are held weakly.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { loadSrc } from "./helpers/unit.mjs";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc");

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const noMetro = { waitFor: () => () => {}, onEach: () => () => {}, waitForPath: () => () => {} };

async function make(isModule) {
  const { createPatcherCore } = await loadSrc("src/patcher.ts");
  const { createScope } = await loadSrc("src/scope.ts");
  const core = createPatcherCore(quiet);
  return createScope("plugin test", core.create("plugin test"), noMetro, quiet, isModule);
}

test("undos live in a Set: each undoes once, removes itself, and dispose goes newest first", async () => {
  const modules = new Set();
  const scope = await make((o) => modules.has(o));
  const mod = { f: () => 1 };
  modules.add(mod);
  const order = [];
  const u = scope.patcher.after(mod, "f", () => 2);
  scope.onDispose(() => order.push("first"));
  scope.onDispose(() => order.push("second"));
  assert.equal(scope.size, 3);
  assert.equal(mod.f(), 2);
  assert.equal(u(), true);
  assert.equal(u(), false, "only once");
  assert.equal(scope.size, 2, "removed from the scope");
  assert.equal(mod.f(), 1);
  // a hundred patches undone in any order leave nothing behind
  const us = [];
  for (let i = 0; i < 100; i++) us.push(scope.patcher.before(mod, "f", () => {}));
  for (let i = 0; i < 100; i += 2) us[i]();
  for (let i = 99; i > 0; i -= 2) us[i]();
  assert.equal(scope.size, 2);
  scope.dispose();
  assert.deepEqual(order, ["second", "first"]);
  assert.equal(scope.size, 0);
});

test("a patch on a short-lived object doesn't keep it alive; a living one is still undone at dispose", async () => {
  const scope = await make(() => false);
  let refs = [];
  (function () {
    for (let i = 0; i < 50; i++) {
      const props = { render: () => "x" };
      scope.patcher.after(props, "render", () => "patched");
      refs.push(new WeakRef(props));
    }
  })();
  const kept = { render: () => "own" };
  scope.patcher.after(kept, "render", () => "patched");
  assert.equal(kept.render(), "patched");
  await new Promise((r) => setTimeout(r, 0)); // WeakRef targets live until the job ends
  gc();
  assert.equal(refs.filter((r) => r.deref() !== undefined).length, 0, "all collected");
  assert.equal(scope.size, 1, "only the living object's patch is counted");
  scope.dispose();
  assert.equal(kept.render(), "own", "undone at dispose");
});

test("module exports are held directly; without the module check every patch is", async () => {
  const mod = { f: () => 1 };
  const scope = await make((o) => o === mod);
  scope.patcher.instead(mod, "f", () => 3);
  assert.equal(mod.f(), 3);
  scope.dispose();
  assert.equal(mod.f(), 1);
  const plain = await make(undefined);
  const o = { g: () => 1 };
  plain.patcher.before(o, "g", () => {});
  assert.equal(plain.size, 1);
  plain.dispose();
  assert.equal(plain.size, 0);
  // after dispose, a patch through the old scope is undone at once
  const late = plain.patcher.after(o, "g", () => 9);
  assert.equal(o.g(), 1);
  assert.equal(late(), false);
});

test("a module wait that called back is forgotten, so repeated waits don't pile up", async () => {
  const { createScope } = await loadSrc("src/scope.ts");
  let load = null;
  let cancelled = 0;
  const metro = {
    onEach: () => () => {},
    // "now" is loaded already, everything else when load() is called
    waitFor: (f, cb) => { if (f === "now") { cb(1); return () => {}; } load = cb; return () => { cancelled++; }; },
    waitForPath: (p, cb) => { cb(2); return () => {}; },
  };
  const scope = createScope("plugin test", null, metro, quiet);
  let calls = 0;
  for (let i = 0; i < 100; i++) {
    scope.waitFor("now", () => calls++);
    scope.waitForPath("x", () => calls++);
  }
  assert.equal(calls, 200);
  assert.equal(scope.size, 0);
  scope.waitFor("later", () => calls++);
  assert.equal(scope.size, 1, "a wait that is still open is kept");
  load(3);
  assert.equal(calls, 201);
  assert.equal(scope.size, 0);
  const cancel = scope.waitFor("later", () => calls++);
  cancelled = 0;
  cancel();
  assert.equal(cancelled, 1);
  scope.waitFor("later", () => calls++);
  scope.dispose();
  assert.equal(cancelled, 2, "dispose cancels an open wait");
});
