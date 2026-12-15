"use strict";
// silent-typing and silent-call both replace one method with a no-op on a
// module found by its properties. The same cases apply to both.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeCore, pluginPath } = require("./harness");

const CASES = [
  {
    file: "silent-typing.js",
    id: "silent-typing",
    // A stand-in for Discord's typing module.
    makeModule: () => ({ startTyping: spy("start"), stopTyping: spy("stop") }),
    blocked: "startTyping",
    untouched: ["stopTyping"],
    args: ["123456789012345678"],
  },
  {
    file: "silent-call.js",
    id: "silent-call",
    makeModule: () => ({ call: spy("call"), ring: spy("ring"), stopRinging: spy("stopRinging") }),
    blocked: "ring",
    untouched: ["call", "stopRinging"],
    args: ["123456789012345678", null],
  },
];

function spy(name) {
  const fn = function (...args) {
    fn.calls.push(args);
    return name + "-result";
  };
  fn.calls = [];
  return fn;
}

for (const c of CASES) {
  test.describe(c.file, () => {
    function setup() {
      const core = createFakeCore();
      core.loadPluginFile(pluginPath(c.file));
      return core;
    }

    test("module already loaded: patched on start, restored on stop", () => {
      const core = setup();
      const mod = core.loadModule(c.makeModule());
      const originals = Object.assign({}, mod);

      core.start(c.id);
      assert.notEqual(mod[c.blocked], originals[c.blocked], "blocked method should be wrapped");
      assert.equal(mod[c.blocked](...c.args), undefined);
      assert.equal(originals[c.blocked].calls.length, 0, "original must not run");
      for (const name of c.untouched) {
        assert.equal(mod[name], originals[name], name + " must not be patched");
      }

      core.stop(c.id);
      for (const name of Object.keys(originals)) {
        assert.equal(mod[name], originals[name], name + " should be the original function again");
      }
      assert.equal(mod[c.blocked](...c.args), c.blocked === "ring" ? "ring-result" : "start-result");
      assert.equal(originals[c.blocked].calls.length, 1);
      assert.equal(core.activeHooks(), 0);
    });

    test("module appears late (lazy load): patched when it loads", () => {
      const core = setup();
      core.start(c.id);
      assert.equal(core.waiters.length, 1, "should be waiting for the module");
      core.loadModule({ unrelated: () => {} });
      assert.equal(core.waiters.length, 1, "an unrelated module must not satisfy the wait");

      const fresh = c.makeModule();
      const original = fresh[c.blocked];
      const mod = core.loadModule(fresh);
      assert.equal(core.waiters.length, 0);
      assert.equal(core.activeHooks(), 1);
      assert.notEqual(mod[c.blocked], original);
      mod[c.blocked](...c.args);
      assert.equal(original.calls.length, 0, "blocked while running");
      core.stop(c.id);
      assert.equal(core.activeHooks(), 0);
      assert.equal(mod[c.blocked], original, "original restored on stop");
      mod[c.blocked](...c.args);
      assert.equal(original.calls.length, 1, "works normally after stop");
    });

    test("module never appears: stop cancels the wait, nothing is patched", () => {
      const core = setup();
      core.start(c.id);
      core.stop(c.id);
      assert.equal(core.waiters.length, 0);
      assert.equal(core.counters.patch, 0);
      // Loading it after stop must not patch anything.
      const mod = core.loadModule(c.makeModule());
      const before = mod[c.blocked];
      assert.equal(core.activeHooks(), 0);
      assert.equal(mod[c.blocked], before);
    });

    test("start, stop, start again: exactly one hook, working each time", () => {
      const core = setup();
      const mod = core.loadModule(c.makeModule());
      const original = mod[c.blocked];
      core.start(c.id);
      core.stop(c.id);
      core.start(c.id);
      assert.equal(core.activeHooks(), 1, "hooks must not pile up");
      mod[c.blocked](...c.args);
      assert.equal(original.calls.length, 0);
      core.stop(c.id);
      assert.equal(mod[c.blocked], original);
    });

    test("starting twice without stopping does not double-patch", () => {
      const core = setup();
      core.loadModule(c.makeModule());
      core.start(c.id);
      assert.equal(core.start(c.id), false);
      assert.equal(core.activeHooks(), 1);
      core.stop(c.id);
    });

    test("prop is not a function on this Discord version: warns, does not throw", () => {
      const core = setup();
      const mod = c.makeModule();
      mod[c.blocked] = "not a function";
      core.loadModule(mod);
      assert.doesNotThrow(() => core.start(c.id));
      assert.equal(core.counters.patch, 0);
      assert.ok(core.logs.some((l) => l.level === "warn" && l.id === c.id));
      core.stop(c.id);
    });

    test("module missing one of the props is not matched", () => {
      const core = setup();
      const mod = c.makeModule();
      delete mod[c.untouched[c.untouched.length - 1]];
      core.loadModule(mod);
      core.start(c.id);
      assert.equal(core.counters.patch, 0);
      assert.equal(core.waiters.length, 1);
      core.stop(c.id);
      assert.equal(core.waiters.length, 0);
    });

    test("keeps `this` and other hooks working when another plugin patches the same method", () => {
      const core = setup();
      const mod = core.loadModule(c.makeModule());
      core.start(c.id);
      // Another plugin's hook on the same method, then this plugin stops.
      const seen = [];
      const otherUnpatch = createOtherHook(core, mod, c.blocked, seen);
      core.stop(c.id);
      mod[c.blocked](...c.args);
      assert.equal(seen.length, 1, "the other plugin's hook still runs");
      otherUnpatch();
    });
  });
}

// Registers a tiny inline plugin through the same fake core and returns a
// function that stops it.
function createOtherHook(core, mod, method, seen) {
  core.registered.set("other", {
    id: "other",
    start(api) {
      api.patcher.before(mod, method, (args) => {
        seen.push(args);
      });
    },
    stop() {},
  });
  core.start("other");
  return () => core.stop("other");
}
