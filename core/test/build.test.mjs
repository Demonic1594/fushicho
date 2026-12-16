import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkHermesSyntax } from "../scripts/check-syntax.mjs";
import { makeBundle } from "./helpers/bundle.mjs";
import { coreRoot, coreSource, DEFAULT_NATIVE, distPath, repoRoot } from "./helpers/harness.mjs";

test("dist/fushicho.js: one script, ES2016 syntax, no classes, no module syntax, no Node globals", () => {
  const code = coreSource();
  assert.deepEqual(checkHermesSyntax(code), []);
  // Unminified on purpose (readable stack traces); a guard against accidental bloat, not a hard limit.
  // About 420 KiB since the Vendetta layer gained its API coverage, guard and finder cache work.
  assert.ok(code.length < 512 * 1024, "size " + code.length);
  assert.doesNotMatch(code, /\brequire\(["']/, "no CommonJS requires left");
  assert.doesNotMatch(code, /^\s*(import|export)\s/m, "no ES module syntax");
  assert.doesNotMatch(code, /\bprocess\.|\bBuffer\b|__dirname/, "no Node globals");
  assert.match(code, /Fushicho core 0\.1\.0/);
});

test("the syntax check rejects what Hermes can't run", () => {
  assert.equal(checkHermesSyntax("class A {}").length, 1);
  assert.equal(checkHermesSyntax("var B = class {};").length, 1);
  assert.match(checkHermesSyntax("async function f() { await 1; }")[0], /ES2016/);
  assert.match(checkHermesSyntax("var a = b?.c;")[0], /ES2016/);
  assert.match(checkHermesSyntax("var a = { ...b };")[0], /ES2016/);
  assert.match(checkHermesSyntax("try {} catch {}")[0], /ES2016/);
  assert.deepEqual(checkHermesSyntax("var f = (a, ...b) => `x${a}`; function* g() { yield 1; } for (const x of []) {}"), []);
});

// Runs the real Hermes engine when available. Set HERMES_BIN to a `hermes`
// shell binary (for example from the hermes-engine-cli npm package) and/or
// HERMESC_BIN to a `hermesc` compiler (from the hermes-compiler npm package).
const hermes = process.env.HERMES_BIN;
const hermesc = process.env.HERMESC_BIN;

function smokeScript(bundleOptions) {
  return [
    "globalThis.__testOptions = {};",
    readFileSync(join(coreRoot, "test", "fixtures", "fake-env.js"), "utf8"),
    "globalThis.__fushicho_native = " + JSON.stringify(DEFAULT_NATIVE) + ";",
    readFileSync(distPath, "utf8"),
    // The loader runs each file as its own script; indirect eval does the same
    // here (one file would hoist the bundle's `var`s above the core).
    "(0, eval)(" + JSON.stringify(readFileSync(join(repoRoot, "plugins", "hello.js"), "utf8")) + ");",
    "(0, eval)(" + JSON.stringify(makeBundle(bundleOptions)) + ");",
    `__test.tick(0);
     var x1 = new XMLHttpRequest(); x1.open("POST", "https://discord.com/api/v9/science"); x1.send("{}");
     var x2 = new XMLHttpRequest(); x2.open("GET", "https://discord.com/api/v9/users/@me"); x2.send();
     __test.tick(11000);
     var obj = { f: function (a) { return a + 1; } };
     var un = fushicho.patcher.after(obj, "f", function (args, r) { return r * 10; });
     var patched = obj.f(1); un();
     var Screen = __r(7).SETTING_RENDERER_CONFIG.FUSHICHO_SETTINGS.screen.getComponent();
     var boundary = Screen(); var inst = new boundary.type(boundary.props); var content = inst.render();
     var screenTree = content.type(content.props);
     var opened = fushicho.ui.openSettings();
     function Foo(x) { this.x = x; } var holder = { Foo: Foo };
     fushicho.patcher.after(holder, "Foo", function (a, r) { r.y = 1; });
     var inst2 = new holder.Foo(2); var ctorOk = inst2 instanceof Foo && inst2.x === 2 && inst2.y === 1;
     Promise.resolve().then(function () {
       print(JSON.stringify({ ready: fushicho.ready, modules: fushicho.metro.moduleCount, toasts: __test.toasts,
         sent: __test.requests.map(function (r) { return r.url; }), blockedStatus: x1.status, patched: patched,
         restored: obj.f(1), bootOk: __test.bootOk, screen: screenTree.type, nav: __test.navigations, ctorOk: ctorOk, errors: __test.logs.filter(function (l) { return l.level === 3; }).length }));
     });`,
  ].join("\n;\n");
}

for (const variant of [{ name: "default", opts: {} }, { name: "Metro >= 0.88 globals, empty prefix", opts: { modern: true } }]) {
  test("Hermes shell runs the core with a fake bundle (" + variant.name + ")", { skip: hermes ? false : "set HERMES_BIN to run" }, () => {
    const dir = mkdtempSync(join(tmpdir(), "fushicho-hermes-"));
    const file = join(dir, "smoke.js");
    writeFileSync(file, smokeScript(variant.opts));
    const out = execFileSync(hermes, ["-w", file], { encoding: "utf8" });
    const result = JSON.parse(out.trim().split("\n").pop());
    assert.equal(result.ready, true);
    assert.ok(result.modules >= 17);
    assert.deepEqual(result.toasts, ["Fushicho is running"]);
    assert.deepEqual(result.sent, ["https://discord.com/api/v9/users/@me"]);
    assert.equal(result.blockedStatus, 204);
    assert.equal(result.patched, 20);
    assert.equal(result.restored, 2);
    assert.equal(result.bootOk, 1);
    assert.equal(result.screen, "ScrollView");
    assert.equal(result.ctorOk, true);
    assert.deepEqual(result.nav, ["FUSHICHO_SETTINGS"]);
    assert.equal(result.errors, 0);
  });
}

// Real Hermes var semantics (no emulation): the bundle's `var __METRO_GLOBAL_PREFIX__`
// replaces the core's accessor, and metro >= 0.88 calls `dc___r`, not `__r`.
// The shell's own setTimeout is replaced by the fake timers, either before the
// core (bridgeless React Native installs timers natively) or by the bundle's
// InitializeCore (older React Native).
for (const timers of [{ name: "timers before the core", code: "__test.installTimers();" }, { name: "timers from InitializeCore", code: "delete globalThis.setTimeout; delete globalThis.clearTimeout;" }]) {
  test("Hermes shell: non-empty Metro prefix with prefixed __r still becomes ready (" + timers.name + ")", { skip: hermes ? false : "set HERMES_BIN to run" }, () => {
    const dir = mkdtempSync(join(tmpdir(), "fushicho-hermes-"));
    const file = join(dir, "prefix.js");
    writeFileSync(file, [
      "globalThis.__testOptions = { nativeModuleLocation: \"proxy\" };",
      readFileSync(join(coreRoot, "test", "fixtures", "fake-env.js"), "utf8"),
      timers.code,
      "globalThis.__fushicho_native = " + JSON.stringify(DEFAULT_NATIVE) + ";",
      readFileSync(distPath, "utf8"),
      "(0, eval)(" + JSON.stringify(makeBundle({ prefix: "dc_", modern: true })) + ");",
      `__test.tick(0);
       var readyAt0 = fushicho.ready;
       __test.tick(11000);
       dc___r(100);
       Promise.resolve().then(function () {
         print(JSON.stringify({ mainRan: __test.mainRan === true, ready: readyAt0, modules: fushicho.metro.moduleCount, bootOk: __test.bootOk,
           prefixLogged: __test.logs.some(function (l) { return /Metro global prefix 'dc_'/.test(l.text); }) }));
       });`,
    ].join("\n;\n"));
    const out = execFileSync(hermes, ["-w", file], { encoding: "utf8" });
    const result = JSON.parse(out.trim().split("\n").pop());
    assert.equal(result.mainRan, true);
    assert.equal(result.ready, true);
    assert.equal(result.bootOk, 1);
    assert.ok(result.modules >= 1, "segment module defined after the prefix was found is tracked");
    assert.equal(result.prefixLogged, true);
  });
}

// Old-architecture React Native installs setTimeout with polyfillGlobal
// (Object.defineProperty with a lazy getter), which replaces the core's
// accessor without calling its setter, and its bridge module can only be built
// after the bundle defines __fbGenNativeModule. The bridge answer, which comes
// after the bundle's synchronous code (here: promise jobs after the script),
// starts the Metro probe.
for (const location of ["legacy", "proxy"]) {
  test("Hermes shell: timers via polyfillGlobal (old architecture, bridge " + location + ") with a Metro prefix still become ready", { skip: hermes ? false : "set HERMES_BIN to run" }, () => {
    const dir = mkdtempSync(join(tmpdir(), "fushicho-hermes-"));
    const file = join(dir, "polyfill.js");
    writeFileSync(file, [
      "globalThis.__testOptions = { nativeModuleLocation: " + JSON.stringify(location) + ", timersVia: \"polyfillGlobal\" };",
      readFileSync(join(coreRoot, "test", "fixtures", "fake-env.js"), "utf8"),
      "delete globalThis.setTimeout; delete globalThis.clearTimeout;",
      "globalThis.__fushicho_native = " + JSON.stringify(DEFAULT_NATIVE) + ";",
      readFileSync(distPath, "utf8"),
      "(0, eval)(" + JSON.stringify(makeBundle({ prefix: "dc_", modern: true })) + ");",
      `var viaGetter = typeof Object.getOwnPropertyDescriptor(globalThis, "setTimeout").get === "function";
       __test.tick(0);
       var readyInScript = fushicho.ready;
       function later(n, fn) { if (n <= 0) fn(); else Promise.resolve().then(function () { later(n - 1, fn); }); }
       later(20, function () {
         __test.tick(0);
         var readyAfter = fushicho.ready;
         __test.tick(11000);
         later(20, function () {
           print(JSON.stringify({ viaGetter: viaGetter, mainRan: __test.mainRan === true, readyInScript: readyInScript, ready: readyAfter,
             bootOk: __test.bootOk, degraded: __test.logs.some(function (l) { return /starting anyway/.test(l.text); }) }));
         });
       });`,
    ].join("\n;\n"));
    const out = execFileSync(hermes, ["-w", file], { encoding: "utf8" });
    const result = JSON.parse(out.trim().split("\n").pop());
    assert.equal(result.viaGetter, true, "setTimeout came from polyfillGlobal");
    assert.equal(result.mainRan, true);
    assert.equal(result.readyInScript, false, "the timer setter never ran");
    assert.equal(result.ready, true);
    assert.equal(result.degraded, false);
    assert.equal(result.bootOk, 1);
  });
}

test("hermesc compiles dist/fushicho.js to bytecode", { skip: hermesc ? false : "set HERMESC_BIN to run" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "fushicho-hermesc-"));
  execFileSync(hermesc, ["-emit-binary", "-out", join(dir, "fushicho.hbc"), distPath], { encoding: "utf8" });
});
