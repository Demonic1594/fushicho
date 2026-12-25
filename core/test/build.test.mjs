import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as acorn from "acorn";
import * as compiled from "../scripts/bytecode.mjs";
import { checkHermesSyntax } from "../scripts/check-syntax.mjs";
import { makeBundle } from "./helpers/bundle.mjs";
import { coreRoot, coreSource, createWorld, DEFAULT_NATIVE, distPath, repoRoot } from "./helpers/harness.mjs";

test("dist/fushicho.js: one script, ES2016 syntax, no classes, no module syntax, no Node globals", () => {
  const code = coreSource();
  assert.deepEqual(checkHermesSyntax(code), []);
  // Minified without renaming (scripts/build-options.mjs): a guard against accidental bloat, not a hard limit.
  // About 550 KiB with the plugin library, its built-in plugins, themes, fonts and icon packs. Those are functions
  // that don't run until a plugin or a theme is on: Discord's start took as long with them as without (bytecode, 7026 modules).
  assert.ok(code.length < 600 * 1024, "size " + code.length);
  assert.doesNotMatch(code, /\brequire\(["']/, "no CommonJS requires left");
  assert.doesNotMatch(code, /^\s*(import|export)\s/m, "no ES module syntax");
  assert.doesNotMatch(code, /\bprocess\.|\bBuffer\b|__dirname/, "no Node globals");
  assert.match(code, /Fushicho core 0\.1\.0/);
});

test("dist/fushicho.js is minified but keeps every name (stack traces and function names stay readable)", () => {
  const code = coreSource();
  // Whitespace is gone: the banner, then a few long lines.
  assert.ok(code.split("\n").length < 200, "lines " + code.split("\n").length);
  assert.match(code, /^\/\* Fushicho core 0\.1\.0(\+[0-9a-f]{7})? \*\/\n/);
  // Identifiers are not renamed: functions and variables keep their source names.
  for (const name of ["function createLogger(", "function createTweaks(", "function createMetro(", "function normalizeSource(", "function main("]) {
    assert.ok(code.includes(name), "keeps " + name);
  }
  // No keepNames helper: names cost nothing at run time.
  assert.doesNotMatch(code, /__name\(/);
});

function functionNames(code) {
  const out = [];
  (function walk(node) {
    if (!node || typeof node.type !== "string") return;
    if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression") && node.id) out.push(node.id.name);
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === "string") walk(v);
    }
  })(acorn.parse(code, { ecmaVersion: 2016, sourceType: "script" }));
  return out;
}

test("every function in dist/fushicho.js has the same name as in the unminified build", async () => {
  const { build } = await import("esbuild");
  const { coreBuildOptions } = await import("../scripts/build-options.mjs");
  const dir = mkdtempSync(join(tmpdir(), "fushicho-names-"));
  const plain = join(dir, "plain.js");
  await build(coreBuildOptions(plain, "none"));
  const before = functionNames(readFileSync(plain, "utf8"));
  const after = functionNames(coreSource());
  assert.ok(before.length > 500, "functions " + before.length);
  assert.deepEqual(after, before);
});

test("a published build names the commit it was made from, in its log and to nobody else", async () => {
  const { build } = await import("esbuild");
  const { buildSuffix, coreBuildOptions } = await import("../scripts/build-options.mjs");
  assert.equal(buildSuffix({}), "");
  assert.equal(buildSuffix({ GITHUB_SHA: "e14ee251f0c1b2a3948576aabbccddeeff001122" }), "+e14ee25");
  for (const bad of ["", "main", "e14ee2", '1234567";alert(1)//']) assert.equal(buildSuffix({ GITHUB_SHA: bad }), "", bad);

  const file = join(mkdtempSync(join(tmpdir(), "fushicho-build-")), "core.js");
  await build(coreBuildOptions(file, "names", "+e14ee25"));
  const source = readFileSync(file, "utf8");
  assert.ok(source.startsWith("/* Fushicho core 0.1.0+e14ee25 */\n"));
  const w = createWorld().loadCore(source);
  assert.ok(w.hasLog(/core 0\.1\.0\+e14ee25 loaded \(loader /), w.logs().join("\n").slice(0, 300));
  // Plugins compare versions: theirs stays plain.
  assert.equal(w.fushicho.version, "0.1.0");
  assert.equal(w.fushicho.app.info().version, "0.1.0");
});

test("an error thrown inside the built core names the core's own function in its stack", () => {
  const w = createWorld().loadCore();
  const stack = w.run("(function () { try { fushicho.onReady(null); } catch (e) { return String(e.stack); } return ''; })()", "probe.js");
  assert.match(stack, /onReady needs a function/);
  assert.match(stack, /at (Object\.)?onReady \(fushicho\.js:/, stack);
  // Function names read at run time stay too.
  assert.equal(w.run("fushicho.app.info.name"), "info");
});

test("the syntax check rejects what Hermes can't run", () => {
  assert.equal(checkHermesSyntax("class A {}").length, 1);
  assert.equal(checkHermesSyntax("var B = class {};").length, 1);
  assert.match(checkHermesSyntax("async function f() { await 1; }")[0], /ES2016/);
  assert.match(checkHermesSyntax("var a = b?.c;")[0], /ES2016/);
  assert.match(checkHermesSyntax("var a = { ...b };")[0], /ES2016/);
  assert.match(checkHermesSyntax("try {} catch {}")[0], /ES2016/);
  assert.deepEqual(checkHermesSyntax("var f = (a, ...b) => `x${a}`; function* g() { yield 1; } for (const x of []) {}"), []);
  // Hermes' patterns are ahead of its syntax (its doc/RegExp.md): what comes before, and names for groups.
  assert.deepEqual(checkHermesSyntax("var r = /(?<![a-z])(?<n>\\d+)/g;"), []);
  assert.equal(checkHermesSyntax("var r = /(?<n>a)(?<n>b/;").length, 1);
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

// Hermes' own rejection tracker, turned on by the rejections tweak before the bundle runs.
test("Hermes shell: an unhandled promise rejection reaches the core's log once, by Hermes' own tracker", { skip: hermes ? false : "set HERMES_BIN to run" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "fushicho-hermes-"));
  const file = join(dir, "rejection.js");
  writeFileSync(file, [
    "globalThis.__testOptions = {};",
    readFileSync(join(coreRoot, "test", "fixtures", "fake-env.js"), "utf8"),
    "globalThis.__fushicho_native = " + JSON.stringify(DEFAULT_NATIVE) + ";",
    readFileSync(distPath, "utf8"),
    "(0, eval)(" + JSON.stringify(makeBundle({})) + ");",
    `__test.tick(0);
     Promise.reject(new Error("smoke rejection"));
     Promise.reject(new TypeError("handled later")).then(undefined, function () {});
     Promise.resolve().then(function () {
       __test.tick(11000);
       print(JSON.stringify({
         lines: __test.logs.filter(function (l) { return /unhandled promise rejection/.test(l.text); }).map(function (l) { return l.text.split("\\n")[0]; }),
         state: fushicho.tweaks.list().filter(function (t) { return t.id === "rejections"; })[0].found,
       }));
     });`,
  ].join("\n;\n"));
  const out = execFileSync(hermes, ["-w", file], { encoding: "utf8" });
  const result = JSON.parse(out.trim().split("\n").pop());
  assert.deepEqual(result.state, ["rejection tracker"]);
  assert.deepEqual(result.lines, ["[Fushicho:tweak:rejections] unhandled promise rejection: Error: smoke rejection"]);
});

test("npm run build also writes the core as Hermes bytecode, made from this dist/fushicho.js", () => {
  const { bytecodeVersion, bytecodeVersions } = compiled;
  assert.deepEqual(bytecodeVersions, [98]);
  for (const version of bytecodeVersions) {
    const path = join(coreRoot, "dist", "fushicho." + version + ".hbc");
    const bytes = readFileSync(path);
    assert.equal(bytecodeVersion(bytes), version);
    assert.ok(statSync(path).mtimeMs >= statSync(distPath).mtimeMs, "not left over from an earlier build");
    // Names and places stay readable in stack traces: the file name the core has as plain JavaScript.
    assert.ok(bytes.includes("fushicho.js"), "keeps the source's name");
    const lost = functionNames(coreSource()).filter((n) => !bytes.includes(n));
    assert.deepEqual(lost, [], "keeps every function's name");
    assert.ok(!bytes.includes(coreRoot), "no path of the computer it was built on");
  }
  assert.equal(bytecodeVersion(readFileSync(distPath)), null, "JavaScript is not bytecode");
  assert.equal(bytecodeVersion(Buffer.alloc(4)), null);
});

test("hermesc compiles dist/fushicho.js to bytecode", { skip: hermesc ? false : "set HERMESC_BIN to run" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "fushicho-hermesc-"));
  execFileSync(hermesc, ["-emit-binary", "-out", join(dir, "fushicho.hbc"), distPath], { encoding: "utf8" });
});
