import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld } from "./helpers/harness.mjs";

function setup() {
  const w = createWorld().loadCore();
  return { w, p: w.fushicho.patcher };
}

test("before: replace args or keep them; after: replace result or keep it", () => {
  const { p } = setup();
  const obj = { add(a, b) { return a + b; } };
  const u1 = p.before(obj, "add", (args) => [args[0] * 10, args[1]]);
  const u2 = p.before(obj, "add", () => undefined);
  const u3 = p.after(obj, "add", (args, r) => r + 1);
  const u4 = p.after(obj, "add", () => undefined);
  assert.equal(obj.add(1, 2), 13);
  u1(); u2(); u3(); u4();
  assert.equal(obj.add(1, 2), 3);
});

test("this is preserved; args mutation inside before is visible", () => {
  const { p } = setup();
  const obj = { base: 5, get(o) { return this.base + o.n; } };
  p.before(obj, "get", function (args) { assert.equal(this, obj); args[0].n = 100; });
  assert.equal(obj.get({ n: 1 }), 105);
});

test("instead chains: newest outermost, each can call original(args) or skip it", () => {
  const { p } = setup();
  const calls = [];
  const obj = { f(x) { calls.push("orig:" + x); return x; } };
  p.instead(obj, "f", (args, original) => { calls.push("A"); return original([args[0] + 1]) * 2; });
  const uB = p.instead(obj, "f", (args, original) => { calls.push("B"); return original(args) + 100; });
  assert.equal(obj.f(1), 104);
  assert.deepEqual(calls, ["B", "A", "orig:2"]);
  uB();
  calls.length = 0;
  const uSkip = p.instead(obj, "f", () => "skipped");
  assert.equal(obj.f(1), "skipped");
  assert.deepEqual(calls, []);
  uSkip();
  // original() called with a plain argument list also works
  p.instead(obj, "f", (args, original) => original(7));
  assert.equal(obj.f(1), 16); // A: (7+1)*2
});

test("throwing hooks are logged and skipped; the original still runs once", () => {
  const { w, p } = setup();
  let runs = 0;
  const obj = { f(x) { runs++; return x * 2; } };
  p.before(obj, "f", () => { throw new Error("before broke"); });
  p.after(obj, "f", () => { throw new Error("after broke"); });
  assert.equal(obj.f(2), 4);
  assert.equal(runs, 1);
  // instead throws before calling original -> original runs (once)
  const u = p.instead(obj, "f", () => { throw new Error("instead broke"); });
  assert.equal(obj.f(3), 6);
  assert.equal(runs, 2);
  u();
  // instead throws AFTER calling original -> original's result, not a second run
  p.instead(obj, "f", (args, original) => { original(args); throw new Error("late"); });
  assert.equal(obj.f(5), 10);
  assert.equal(runs, 3);
  assert.ok(w.hasLog(/before-hook failed on f/, 3));
  assert.ok(w.hasLog(/after-hook failed on f/, 3));
  assert.ok(w.hasLog(/instead-hook failed on f/, 3));
});

test("errors from the original propagate unchanged and run it once", () => {
  const { p } = setup();
  let runs = 0;
  const err = new Error("original failed");
  const obj = { f() { runs++; throw err; } };
  let afterRan = false;
  p.instead(obj, "f", (args, original) => original(args));
  p.after(obj, "f", () => { afterRan = true; });
  assert.throws(() => obj.f(), (e) => e === err);
  assert.equal(runs, 1);
  assert.equal(afterRan, false);
});

test("constructors: new works, prototype and instanceof kept, statics copied", () => {
  const { p } = setup();
  function Foo(x) { this.x = x; }
  Foo.prototype.double = function () { return this.x * 2; };
  Foo.staticThing = 9;
  const mod = { Foo };
  class Sub extends Foo {}
  p.before(mod, "Foo", (args) => [args[0] + 1]);
  p.after(mod, "Foo", (args, inst) => { inst.patched = true; });
  const inst = new mod.Foo(1);
  assert.equal(inst.x, 2);
  assert.equal(inst.patched, true);
  assert.equal(inst.double(), 4);
  assert.ok(inst instanceof Foo);
  assert.ok(inst instanceof mod.Foo);
  assert.equal(mod.Foo.staticThing, 9);
  assert.equal(mod.Foo.name, "Foo");
  // ES class as the target too
  const m2 = { Sub };
  p.after(m2, "Sub", (a, r) => r);
  const s = new m2.Sub(3);
  assert.ok(s instanceof Sub);
  assert.equal(s.double(), 6);
});

test("unpatch: twice returns false, any order, original restored only when the last goes", () => {
  const { p } = setup();
  const orig = function f(x) { return x; };
  const obj = { f: orig };
  const a = p.after(obj, "f", (args, r) => r + "a");
  const b = p.after(obj, "f", (args, r) => r + "b");
  const c = p.before(obj, "f", (args) => [args[0] + "c"]);
  assert.equal(obj.f("x"), "xcab");
  assert.equal(b(), true);
  assert.equal(b(), false);
  assert.equal(obj.f("x"), "xca");
  assert.equal(c(), true);
  assert.notEqual(obj.f, orig);
  assert.equal(a(), true);
  assert.equal(obj.f, orig, "original put back");
  assert.equal(a(), false);
});

test("same hook function registered twice is two independent patches", () => {
  const { p } = setup();
  const obj = { f(x) { return x; } };
  const hook = (args, r) => r + 1;
  const u1 = p.after(obj, "f", hook);
  p.after(obj, "f", hook);
  assert.equal(obj.f(0), 2);
  u1();
  assert.equal(obj.f(0), 1);
});

test("method replaced by someone else: never clobbered; new patches wrap theirs", () => {
  const { p } = setup();
  const orig = (x) => "orig" + x;
  const obj = { f: orig };
  const u1 = p.after(obj, "f", (a, r) => r + "+1");
  const ours = obj.f;
  const theirs = function (x) { return "theirs(" + ours(x) + ")"; };
  obj.f = theirs;
  assert.equal(obj.f(1), "theirs(orig1+1)");
  const u2 = p.after(obj, "f", (a, r) => r + "+2");
  assert.equal(obj.f(1), "theirs(orig1+1)+2");
  u1(); // their wrapper now calls a pass-through
  assert.equal(obj.f(1), "theirs(orig1)+2");
  u2();
  assert.equal(obj.f, theirs, "their function stays");
});

test("getter-only, non-writable and frozen targets", () => {
  const { p } = setup();
  // getter without setter, configurable: patched via defineProperty, restored after
  const viaGetter = {};
  const fn = () => 1;
  Object.defineProperty(viaGetter, "f", { get: () => fn, configurable: true, enumerable: true });
  const u = p.after(viaGetter, "f", () => 2);
  assert.equal(viaGetter.f(), 2);
  u();
  assert.equal(viaGetter.f(), 1);
  assert.equal(typeof Object.getOwnPropertyDescriptor(viaGetter, "f").get, "function", "accessor restored");
  // non-configurable read-only: clear error
  const ro = {};
  Object.defineProperty(ro, "f", { value: () => 1, writable: false, configurable: false });
  assert.throws(() => p.after(ro, "f", () => 2), /read-only/);
  const frozen = Object.freeze({ f() { return 1; } });
  assert.throws(() => p.after(frozen, "f", () => 2), /read-only/);
  // bad inputs
  assert.throws(() => p.after(null, "f", () => 1), /target object is missing/);
  assert.throws(() => p.after({ f: 1 }, "f", () => 1), /not a function/);
  assert.throws(() => p.after({ f() {} }, "f", "nope"), /must be a function/);
});

test("patching an inherited (prototype) method through an instance, and the prototype itself", () => {
  const { p } = setup();
  const proto = { hi() { return "proto"; } };
  const inst = Object.create(proto);
  const u = p.after(inst, "hi", (a, r) => r + "!");
  assert.equal(inst.hi(), "proto!");
  assert.ok(Object.prototype.hasOwnProperty.call(inst, "hi"));
  u();
  assert.equal(Object.prototype.hasOwnProperty.call(inst, "hi"), false, "own copy removed again");
  assert.equal(inst.hi(), "proto");
  const other = Object.create(proto);
  const u2 = p.after(proto, "hi", (a, r) => r + "?");
  assert.equal(other.hi(), "proto?");
  u2();
  assert.equal(other.hi(), "proto");
});

test("unpatching inside a hook while the call runs doesn't skip other hooks", () => {
  const { p } = setup();
  const obj = { f() { return ""; } };
  const order = [];
  let uA;
  uA = p.after(obj, "f", () => { order.push("a"); uA(); });
  p.after(obj, "f", () => { order.push("b"); });
  obj.f();
  obj.f();
  assert.deepEqual(order, ["a", "b", "b"]);
});

test("hook lists are copy-on-write: removing or adding hooks mid-call skips none and calls none twice", () => {
  const { p } = setup();
  const obj = { f(x) { return x; } };
  const order = [];
  let uB;
  let uLater;
  // a removes b (not yet run): b is not called in this call; c still runs once
  p.before(obj, "f", () => { order.push("a"); if (uB) { uB(); uB = null; } });
  uB = p.before(obj, "f", () => { order.push("b"); });
  p.before(obj, "f", () => { order.push("c"); });
  // an after hook that adds another after hook: it runs from the next call on, once per call
  let added = false;
  p.after(obj, "f", () => {
    order.push("x");
    if (!added) { added = true; uLater = p.after(obj, "f", () => { order.push("late"); }); }
  });
  obj.f(1);
  assert.deepEqual(order, ["a", "c", "x"]);
  order.length = 0;
  obj.f(1);
  assert.deepEqual(order, ["a", "c", "x", "late"]);
  uLater();
  // an instead hook removed by a before hook in the same call is passed over
  const o2 = { g(x) { return "orig " + x; } };
  let uI = p.instead(o2, "g", () => "replaced");
  p.before(o2, "g", () => { if (uI) { uI(); uI = null; } });
  assert.equal(o2.g(1), "orig 1");
  assert.equal(o2.g(2), "orig 2");
});

test("symbol keys work", () => {
  const { p } = setup();
  const k = Symbol("k");
  const obj = { [k]() { return 1; } };
  const u = p.after(obj, k, () => 2);
  assert.equal(obj[k](), 2);
  u();
  assert.equal(obj[k](), 1);
});

test("the hook that runs after all others is Fushicho's own: plugins aren't offered it", () => {
  const { w } = setup();
  assert.deepEqual(Object.keys(w.fushicho.patcher).sort(), ["after", "before", "instead"]);
});

test("a patched function keeps its parameter count, which some code tells functions apart by", () => {
  const { p } = setup();
  const obj = { open(options) { return options; }, two(a, b) { return a + b; } };
  p.after(obj, "open", () => {});
  p.instead(obj, "two", (args, original) => original(args));
  assert.equal(obj.open.length, 1);
  assert.equal(obj.two.length, 2);
  assert.equal(obj.two.name, "two");
  assert.equal(obj.two(1, 2), 3);
});

test("a hook that keeps failing the same way doesn't fill the log; every failure is still counted", () => {
  const w = createWorld().loadCore();
  let message = "same";
  const fail = w.run("(function (m) { throw new Error(m); })");
  const target = { f: () => 1 };
  w.fushicho.plugins.register({ id: "p", start(api) { api.patcher.after(target, "f", () => fail(message)); } });
  w.boot();
  const failures = () => w.logs().filter((t) => /after-hook from plugin p failed on f/.test(t));
  for (let i = 0; i < 1000; i++) assert.equal(target.f(), 1);
  assert.equal(failures().length, 4, "in full once, then at 10, 100 and 1000");
  assert.match(failures()[3], /again \(1000 times so far\): same/);
  assert.equal(w.fushicho.plugins.list()[0].hookErrors, 1000);
  message = "another";
  target.f();
  target.f();
  assert.equal(failures().length, 5, "another failure is logged in full, once");
  assert.match(failures()[4], /failed on f: .*another/);
  for (let i = 0; i < 50; i++) { message = "id " + i; target.f(); }
  assert.ok(failures().length <= 8, "also when every message is different: " + failures().length);
});
