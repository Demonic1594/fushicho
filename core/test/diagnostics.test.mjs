import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { collectElements, createWorld, mount, repoRoot } from "./helpers/harness.mjs";
import { IDS } from "./helpers/bundle.mjs";
import { loadSrc } from "./helpers/unit.mjs";

const USER_ID = "123456789012345678";
const TOKEN = "MTIzNDU2Nzg5MDEyMzQ1Njc4.GxYz12.abcDEFghiJKLmnoPQRstuVWXyz0123456789_-";

function input(extra = {}) {
  return {
    generatedAt: "2026-12-16T01:02:03.000Z",
    core: "0.1.0",
    loader: "0.1.0",
    discord: "357.17 (357017)",
    react: "19.0.0",
    reactNative: "0.79.2",
    hermes: "for RN 0.79.2",
    bytecode: 96,
    android: "17",
    sdk: 37,
    safeMode: false,
    safeModeReason: null,
    bridgeProblem: null,
    moduleCount: 12000,
    pathCount: 11000,
    tweaks: [
      { id: "noTrack", enabled: true, state: "active", stateText: "Active", status: "12 blocked" },
      { id: "crashRecover", enabled: false, state: "off", stateText: "Off" },
    ],
    tweakSummary: "tweaks: noTrack=active crashRecover=off",
    plugins: [
      { id: "hello", name: "Hello", version: "1.0.0", enabled: true, running: true, error: null, hookErrors: 0 },
      { id: "vd.cool-a1b2c3", name: "Cool", version: "2.0", kind: "vendetta", enabled: true, running: false, error: "start failed: token " + TOKEN, hookErrors: 2 },
      { id: "off", name: "Off one", version: "", enabled: false, running: false, error: null },
    ],
    coreLog: ["12:00:00.000 I [Fushicho] core 0.1.0 loaded", "12:00:01.000 W [Fushicho:x] user " + USER_ID + " mail a@b.example"],
    loaderLog: "Loader 0.1.0 on Android 17\nGET https://u:p@example.com/x?secret=1\n",
    ...extra,
  };
}

test("diagnostics: versions, state, tweaks, plugins and both logs, in that order", async () => {
  const { buildDiagnostics } = await loadSrc("src/diagnostics.ts");
  const text = buildDiagnostics(input());
  const sections = text.split("\n").filter((l) => l.startsWith("== "));
  assert.deepEqual(sections, ["== Versions", "== State", "== Tweaks", "== Plugins (3)", "== Loader log (last 2 lines of logs/loader.log)", "== Core log (last 2 lines)"]);
  assert.match(text, /^Fushicho diagnostics, 2026-12-16T01:02:03\.000Z\n/);
  assert.match(text, /Fushicho core 0\.1\.0, loader 0\.1\.0\nDiscord 357\.17 \(357017\)\nReact 19\.0\.0, React Native 0\.79\.2, Hermes for RN 0\.79\.2 \(bytecode 96\)\nAndroid 17 \(SDK 37\)/);
  assert.match(text, /Safe mode: off\nLink to the loader: ok\nDiscord modules seen: 12000 \(11000 with paths\)/);
  assert.match(text, /tweaks: noTrack=active crashRecover=off\n- noTrack: active \(Active\); 12 blocked\n- crashRecover: off \(Off\)/);
  assert.match(text, /- hello "Hello" 1\.0\.0: on, running\n/);
  assert.match(text, /- vd\.cool-a1b2c3 "Cool" 2\.0 \(vendetta\): on, not running, error: start failed: token <token>, 2 hook errors\n/);
  assert.match(text, /- off "Off one" \?: off\n/);
});

test("diagnostics are scrubbed: tokens, emails, link credentials and queries, long IDs", async () => {
  const { buildDiagnostics } = await loadSrc("src/diagnostics.ts");
  const text = buildDiagnostics(input());
  for (const secret of [TOKEN, USER_ID, "a@b.example", "u:p@", "secret=1"]) assert.ok(!text.includes(secret), secret);
  assert.match(text, /user <id> mail <email>/);
  assert.match(text, /GET https:\/\/<credentials>@example\.com\/x\?<query>/);
  // Versions survive scrubbing.
  assert.match(text, /357\.17 \(357017\)/);
});

test("diagnostics: unknown versions, safe mode, a broken link and a log that couldn't be read", async () => {
  const { buildDiagnostics } = await loadSrc("src/diagnostics.ts");
  const text = buildDiagnostics(input({
    react: undefined, reactNative: undefined, hermes: undefined, bytecode: undefined, android: undefined, sdk: undefined, loader: null, discord: null,
    safeMode: true, safeModeReason: "crash-loop", bridgeProblem: "no FileReaderModule", plugins: [], coreLog: [],
    loaderLog: "(the loader log could not be read: nope)",
  }));
  assert.match(text, /Fushicho core 0\.1\.0, loader unknown\nDiscord unknown\nReact unknown, React Native unknown, Hermes unknown \(bytecode unknown\)/);
  assert.match(text, /Safe mode: on \(crash-loop\)\nLink to the loader: not working: no FileReaderModule/);
  assert.match(text, /== Plugins \(0\)\nnone/);
  assert.match(text, /== Loader log \(last 0 lines of logs\/loader\.log\)\n\(the loader log could not be read: nope\)/);
  assert.match(text, /== Core log \(last 0 lines\)\nnone\n$/);
});

test("diagnostics stay under the size limit by dropping the oldest log lines first", async () => {
  const { buildDiagnostics, CORE_LINES, LOADER_LINES } = await loadSrc("src/diagnostics.ts");
  const core = Array.from({ length: 400 }, (_, i) => "core line " + i + " " + "c".repeat(150));
  const loader = Array.from({ length: 400 }, (_, i) => "loader line " + i + " " + "l".repeat(150)).join("\n");
  const full = buildDiagnostics(input({ coreLog: core, loaderLog: loader }), 1e9);
  assert.match(full, new RegExp("last " + CORE_LINES + " lines\\)\\ncore line 250 "));
  assert.match(full, new RegExp("last " + LOADER_LINES + " lines of logs/loader\\.log\\)\\nloader line 250 "));
  const small = buildDiagnostics(input({ coreLog: core, loaderLog: loader }), 20000);
  assert.ok(small.length <= 20000, "length " + small.length);
  assert.match(small, /core line 399 /, "the newest core line stays");
  assert.match(small, /loader line 399 /, "the newest loader line stays");
  assert.match(small, /== Plugins \(3\)/, "the head stays whole");
});

// ------------------------------------------------------------ in the core
const CLIPBOARD = { id: 950, code: "module.exports = { setString: function (s) { __test.clipboard = s; }, getString: function () { return __test.clipboard; } };" };

function bootWith(options = {}, source) {
  const w = createWorld({ options })
    .loadCore(source)
    .loadPlugin(join(repoRoot, "plugins", "hello.js"))
    .boot({ extraModules: [CLIPBOARD], mainExtra: "require(950);" });
  return w;
}

function logsTree(w) {
  return pageTree(w, "logs");
}

function pageTree(w, page) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  return mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: page } } }), w.T).tree;
}

function press(tree, key) {
  const el = collectElements(tree).find((e) => e.type === "TableRow" && e.props.key === key);
  assert.ok(el, "no row " + key);
  el.props.onPress();
}

test("Logs page: Copy diagnostics puts the scrubbed text on the clipboard", async () => {
  const w = bootWith();
  await w.settle();
  w.T.fs["logs/loader.log"] = "loader start\nreading https://user:pw@example.com/p?q=1\n";
  w.fushicho.log.warn("a plugin logged " + TOKEN + " and " + USER_ID);
  const tree = logsTree(w);
  const labels = collectElements(tree).filter((e) => e.type === "TableRow").map((e) => e.props.label);
  assert.ok(labels.includes("Share diagnostics") && labels.includes("Copy diagnostics"), labels.join(" | "));
  press(tree, "diag-copy");
  await w.settle(10);
  const text = w.T.clipboard;
  assert.equal(typeof text, "string");
  assert.match(text, /^Fushicho diagnostics, /);
  assert.match(text, /Discord 300\.0 \(300000\)/);
  assert.match(text, /- hello "Hello" 1\.0\.0: on, running/);
  assert.match(text, /- rejections: /);
  assert.match(text, /reading https:\/\/<credentials>@example\.com\/p\?<query>/);
  assert.match(text, /a plugin logged <token> and <id>/);
  assert.ok(!text.includes(TOKEN) && !text.includes(USER_ID));
  assert.ok(w.T.toasts.some((t) => /Copied the diagnostics/.test(t)), w.T.toasts.join("|"));
  assert.equal((w.T.shared || []).length, 0);
});

test("Share diagnostics and About name the build", async () => {
  const { build } = await import("esbuild");
  const { coreBuildOptions } = await import("../scripts/build-options.mjs");
  const made = await build(Object.assign(coreBuildOptions(undefined, "names", "+e14ee25"), { write: false }));
  const w = bootWith(undefined, made.outputFiles[0].text);
  await w.settle();
  press(pageTree(w, "logs"), "diag-copy");
  await w.settle(10);
  assert.match(w.T.clipboard, /\nFushicho core 0\.1\.0\+e14ee25, loader 0\.1\.0\n/);
  const row = collectElements(pageTree(w, "about")).find((e) => e.type === "TableRow" && e.props.key === "core");
  assert.equal(row.props.subLabel, "0.1.0+e14ee25");
});

test("Share diagnostics says which React, React Native, Hermes and Android this phone runs", async () => {
  const w = bootWith();
  await w.settle();
  w.run(`globalThis.HermesInternal = { getRuntimeProperties: function () { return { "OSS Release Version": "for RN 0.79.2", "Bytecode Version": 98 }; } };
    var RN = __r(${IDS.reactNative}); RN.Platform.constants = { Release: "17" }; RN.Platform.Version = 37; __test.React.version = "19.0.0";`);
  const before = w.fushicho.metro.moduleCount;
  press(logsTree(w), "diag-copy");
  await w.settle(10);
  assert.match(w.T.clipboard, /\nReact 19\.0\.0, React Native 0\.79\.2, Hermes for RN 0\.79\.2 \(bytecode 98\)\nAndroid 17 \(SDK 37\)\n/);
  assert.equal(w.fushicho.metro.moduleCount, before, "looking loads nothing");
});

test("Logs page: Share diagnostics uses Android's share sheet, and copies when there is none", async () => {
  const w = bootWith();
  await w.settle();
  w.T.fs["logs/loader.log"] = "loader start\n";
  press(logsTree(w), "diag-share");
  await w.settle(10);
  assert.equal(w.T.shared.length, 1);
  assert.equal(w.T.shared[0].title, "Fushicho diagnostics");
  assert.match(w.T.shared[0].message, /== Loader log \(last 1 lines of logs\/loader\.log\)\nloader start\n/);

  const w2 = bootWith({ noShare: true });
  await w2.settle();
  press(logsTree(w2), "diag-share");
  await w2.settle(10);
  assert.match(w2.T.clipboard, /^Fushicho diagnostics/);
});

test("Share diagnostics still works when the loader log can't be read", async () => {
  const w = bootWith();
  await w.settle();
  delete w.T.fs["logs/loader.log"];
  press(logsTree(w), "diag-copy");
  await w.settle(10);
  assert.match(w.T.clipboard, /== Loader log \(last 0 lines of logs\/loader\.log\)\n\(no loader log\)/);
});

test("diagnostics: a plugin's long error is scrubbed before it is cut, so no half token is left", async () => {
  const { buildDiagnostics } = await loadSrc("src/diagnostics.ts");
  for (let room = 1; room < TOKEN.length; room++) {
    const error = "x".repeat(299 - room) + " " + TOKEN; // the cut at 300 falls inside the token
    const text = buildDiagnostics(input({ plugins: [{ id: "p", name: "P", version: "1", enabled: true, running: false, error }] }));
    assert.ok(!/xxx MTIz/.test(text), "cut after " + room + " characters of the token");
  }
});

test("diagnostics: huge logs are trimmed before scrubbing and keep their newest lines", async () => {
  const { buildDiagnostics, DIAGNOSTICS_MAX } = await loadSrc("src/diagnostics.ts");
  const lines = (what) => Array.from({ length: 400 }, (_, i) => what + " " + i + " " + "word ".repeat(400));
  const text = buildDiagnostics(input({ coreLog: lines("core"), loaderLog: lines("loader").join("\n") }));
  assert.ok(text.length <= DIAGNOSTICS_MAX && text.length > DIAGNOSTICS_MAX * 0.9, "uses the room there is: " + text.length);
  assert.match(text, /^core 399 /m);
  assert.match(text, /^loader 399 /m);
});
