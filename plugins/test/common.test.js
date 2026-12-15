"use strict";
// Checks every plugin file in plugins/ against the plugin contract.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createFakeCore, pluginPath, PLUGIN_DIR } = require("./harness");

const files = fs.readdirSync(PLUGIN_DIR).filter((f) => f.endsWith(".js")).sort();

test("there are plugin files to check", () => {
  assert.ok(files.length >= 4, "expected hello, template and samples, got " + files.join(", "));
});

for (const file of files) {
  test.describe(file, () => {
    test("registers exactly one plugin with complete metadata", () => {
      const core = createFakeCore();
      core.loadPluginFile(pluginPath(file));
      assert.equal(core.registered.size, 1);
      const def = [...core.registered.values()][0];
      assert.match(def.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, "id should be lower-case words joined by -");
      for (const key of ["name", "description", "version"]) {
        assert.equal(typeof def[key], "string", key + " should be a string");
        assert.ok(def[key].length > 0, key + " should not be empty");
      }
      assert.match(def.version, /^\d+\.\d+\.\d+$/);
      assert.ok(Array.isArray(def.authors) && def.authors.length > 0, "authors should be a non-empty array");
      assert.equal(typeof def.start, "function");
      assert.equal(typeof def.stop, "function");
    });

    test("does nothing and does not throw when the core is missing", () => {
      const code = fs.readFileSync(pluginPath(file), "utf8");
      assert.doesNotThrow(() => vm.runInNewContext(code, {}, { filename: file }));
      assert.doesNotThrow(() => vm.runInNewContext(code, { fushicho: {} }, { filename: file }));
    });

    test("start and stop with no Discord modules loaded leave nothing behind", () => {
      const core = createFakeCore();
      core.loadPluginFile(pluginPath(file));
      const id = [...core.registered.keys()][0];
      assert.equal(core.start(id), true);
      assert.equal(core.stop(id), true);
      assert.equal(core.waiters.length, 0, "pending waits should be cancelled");
      assert.equal(core.activeHooks(), 0, "no hooks should remain");
      assert.equal(core.logs.filter((l) => l.level === "error").length, 0);
    });

    test("a second copy of the file does not register twice", () => {
      const core = createFakeCore();
      core.loadPluginFile(pluginPath(file));
      core.loadPluginFile(pluginPath(file));
      assert.equal(core.registered.size, 1);
    });
  });
}
