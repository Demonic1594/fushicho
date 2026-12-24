// The tweak report (states, found/missing, the summary line), native tweak
// reports from the payload, tweakGuard, and every JS tweak with its targets
// present and absent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { byKey, collectElements, createWorld, DEFAULT_NATIVE, mount } from "./helpers/harness.mjs";

const DEADLINE = 30000;

// Discord-like modules for the "targets present" world (ids 300+).
const DISCORD = {
  analytics: { id: 300, code: "exports.AnalyticsActionHandlers = { handleTrack: function (a) { (__test.tracked || (__test.tracked = [])).push(a && a.event); return 'queued'; } };" },
  metrics: {
    id: 301,
    code: "module.exports = { _metrics: [], _intervalId: setInterval(function () { __test.flushes = (__test.flushes || 0) + 1; }, 1000)," +
      " increment: function (m) { this._metrics.push(m); }, distribution: function (m) { this._metrics.push(m); } };",
  },
  network: { id: 302, code: "exports.trackNetworkAction = function () { __test.networkActions = (__test.networkActions || 0) + 1; };" },
  initSentry: { id: 303, code: "exports.initSentry = function () { __test.sentryInit = (__test.sentryInit || 0) + 1; };" },
  sentryUtils: {
    id: 304,
    code: "exports.profiledRootComponent = function (C) { return function Profiled() { return C; }; };" +
      "exports.addBreadcrumb = function () { __test.crumbs = (__test.crumbs || 0) + 1; };" +
      "exports.setTags = function () { __test.tags = 1; }; exports.setUser = function () { __test.user = 1; };",
  },
  navigation: {
    id: 305,
    code: "var integ = { registerNavigationContainer: function () { __test.navRegistered = (__test.navRegistered || 0) + 1; } };" +
      "exports.reactNavigationIntegration = integ; exports.getReactNavigationIntegration = function () { return integ; };",
  },
  errorBoundary: {
    id: 306,
    code: "function ErrorBoundary(props) { this.props = props; this.state = { error: null, info: null }; }" +
      "ErrorBoundary.prototype.setState = function (s) { var n = {}; for (var k in this.state) n[k] = this.state[k]; for (var j in s) n[j] = s[j]; this.state = n; (__test.setStates || (__test.setStates = [])).push(s); };" +
      "ErrorBoundary.prototype.render = function () { return this.state.error ? 'discord-crash-screen' : this.props.children; };" +
      "module.exports = ErrorBoundary;",
  },
  dispatcher: {
    id: 307,
    code: "var subs = {}; module.exports = { _actionHandlers: {}," +
      " dispatch: function (a) { (subs[a.type] || []).slice().forEach(function (f) { f(a); }); }," +
      " subscribe: function (t, f) { (subs[t] = subs[t] || []).push(f); }," +
      " unsubscribe: function (t, f) { subs[t] = (subs[t] || []).filter(function (x) { return x !== f; }); }," +
      " count: function (t) { return (subs[t] || []).length; } };",
  },
  // As in Discord 357.17: mark(emoji, log, delta), and a report that reads every entry's text.
  appStart: { id: 308, code: "var logs = []; module.exports = { logs: logs, mark: function (emoji, log, delta) { logs.push({ emoji: emoji, prefix: '', log: log, delta: delta }); }, markAndLog: function () {}," +
    " report: function () { return logs.filter(function (e) { return e.log.startsWith('Require '); }).length; } };" },
  liveCrash: { id: 309, code: "exports.submitLiveCrashReport = function () { __test.liveCrash = 1; };" },
};

function bundleWith(names, mainExtra = "") {
  const mods = names.map((n) => DISCORD[n]);
  return { extraModules: mods, mainExtra: mods.map((m) => `require(${m.id});`).join("") + mainExtra };
}

const ALL = Object.keys(DISCORD);

function nativeWith(extra = {}, tweaks = {}) {
  return { ...DEFAULT_NATIVE, ...extra, config: { ...DEFAULT_NATIVE.config, tweaks: { ...DEFAULT_NATIVE.config.tweaks, ...tweaks } } };
}

function tweak(w, id) {
  return w.fushicho.tweaks.list().find((t) => t.id === id);
}

function present(tweaks = {}, mainExtra = "") {
  return createWorld({ native: nativeWith({}, tweaks), options: { hermesTracker: true } }).loadCore().boot(bundleWith(ALL, mainExtra));
}

function absent(tweaks = {}) {
  return createWorld({ native: nativeWith({}, tweaks) }).loadCore().boot();
}

// ------------------------------------------------------------ the report
test("report: waiting before the deadline, then found/missing and a state per tweak; one summary line", async () => {
  const w = absent({ crashRecover: true, quietStartup: true });
  assert.equal(tweak(w, "noTrack").state, "waiting");
  assert.equal(tweak(w, "noTrack").stateText, "Waiting for Discord…");
  assert.equal(w.logs().filter((t) => /\] tweaks: /.test(t)).length, 0, "no summary yet");
  w.tick(DEADLINE + 5);
  const n = tweak(w, "noTrack");
  assert.equal(n.state, "partial");
  assert.deepEqual([...n.found], ["xhr"]);
  assert.deepEqual([...n.missing], ["analyticsHandler", "metrics", "networkActions"]);
  assert.match(n.stateText, /^Partly active: 1 of 4 \(missing: analyticsHandler, metrics, networkActions\)$/);
  assert.equal(tweak(w, "sentryOff").state, "notFound");
  assert.equal(tweak(w, "sentryOff").stateText, "Not found in Discord 300.0 (300000): this tweak does nothing here");
  assert.equal(tweak(w, "crashRecover").state, "notFound");
  assert.equal(tweak(w, "quietStartup").state, "active");
  assert.equal(tweak(w, "tweakGuard").state, "active");
  assert.equal(tweak(w, "startNotice").state, "off");
  assert.equal(tweak(w, "blockCrashReporting").state, "unknown");
  assert.ok(w.hasLog(/tweak sentryOff: notFound \(missing initSentry, sentryUtils, navigation, liveCrashReport\) on Discord 300\.0 \(300000\)/, 2));
  assert.ok(w.hasLog(/tweak noTrack: found xhr \(React Native's XMLHttpRequest module\)/, 1));
  const summary = w.logs().filter((t) => /\] tweaks: /.test(t));
  assert.equal(summary.length, 1);
  assert.equal(summary[0], "[Fushicho] tweaks: noTrack=partial sentryOff=notFound tweakGuard=active crashLog=partial crashRecover=notFound " +
    "rejections=notFound badValues=notFound startupTimings=partial quietStartup=active startNotice=off pinReactNative=unknown blockCrashReporting=unknown blockAttribution=unknown fastCore=unknown");
  w.tick(1000);
  await w.settle();
  w.tick(1000);
  assert.ok(w.T.loaderLog.some((l) => / I \[Fushicho\] tweaks: noTrack=partial /.test(l)), "the summary reaches loader.log");
  w.tick(DEADLINE * 3);
  assert.equal(w.logs().filter((t) => /\] tweaks: /.test(t)).length, 1, "once per start");
  assert.equal(w.fushicho.tweaks.list().length, 14);
});

test("report: the summary waits for every tweak's deadline, even when ready callbacks take time", () => {
  // Reading the global XMLHttpRequest at ready (noTrack's onReady) takes 5 ms here, so noTrack's
  // deadline timer is armed 5 ms after the first ready callbacks ran.
  const w = createWorld({ native: nativeWith() }).loadCore().boot({
    mainExtra: "(function () { var X = globalThis.XMLHttpRequest; Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true," +
      " get: function () { __test.now += 5; return X; }, set: function (v) { X = v; } }); })();",
  });
  w.tick(DEADLINE + 20);
  const summary = w.logs().filter((t) => /\] tweaks: /.test(t));
  assert.equal(summary.length, 1);
  assert.match(summary[0], /\] tweaks: noTrack=partial /, "not noTrack=waiting");
  assert.ok(!/=waiting/.test(summary[0]), summary[0]);
});

test("report: every target present makes the tweaks active", () => {
  const w = present({ crashRecover: true, quietStartup: true });
  w.run("__r(307).dispatch({ type: 'CONNECTION_OPEN' })");
  w.tick(DEADLINE + 5);
  for (const id of ["noTrack", "sentryOff", "crashLog", "crashRecover", "rejections", "startupTimings", "quietStartup", "tweakGuard"]) {
    assert.equal(tweak(w, id).state, "active", id + ": " + tweak(w, id).stateText);
  }
  assert.ok(w.hasLog(/\] tweaks: noTrack=active sentryOff=active tweakGuard=active crashLog=active crashRecover=active rejections=active badValues=notFound startupTimings=active quietStartup=active /));
  assert.deepEqual([...tweak(w, "sentryOff").found], ["initSentry", "sentryUtils", "navigation", "liveCrashReport"]);
});

test("report: a target that loads after the deadline turns partial into active", () => {
  const w = createWorld({ native: nativeWith() }).loadCore().boot(bundleWith(["analytics", "network", "initSentry", "sentryUtils", "navigation", "liveCrash"]));
  w.tick(DEADLINE + 5);
  assert.equal(tweak(w, "noTrack").state, "partial");
  w.run(`__d(function (g, r, a, b, module) { ${DISCORD.metrics.code.replace("module.exports", "module.exports")} }, 301, []); __r(301);`);
  assert.equal(tweak(w, "noTrack").state, "active");
  assert.ok(w.hasLog(/tweak noTrack: found metrics \(.*\) after all/));
});

test("report: safe mode shows JS tweaks off; native tweaks keep the loader's state", () => {
  const w = createWorld({ native: nativeWith({ safeModeReason: "crash-loop", nativeTweaks: { blockAttribution: { state: "active", found: ["AppsFlyerLib.start"], missing: [], note: null } } }) }).loadCore().boot();
  w.tick(DEADLINE + 5);
  assert.equal(tweak(w, "noTrack").state, "off");
  assert.equal(tweak(w, "blockAttribution").state, "active");
  assert.ok(w.hasLog(/\] tweaks: noTrack=off sentryOff=off .* blockAttribution=active fastCore=unknown$/));
});

test("report: a JS tweak switched on after start gets its own deadline; off is off", () => {
  const w = absent();
  w.tick(DEADLINE + 5);
  w.fushicho.tweaks.setEnabled("crashRecover", true);
  assert.equal(tweak(w, "crashRecover").state, "waiting");
  w.tick(DEADLINE + 5);
  assert.equal(tweak(w, "crashRecover").state, "notFound");
  w.fushicho.tweaks.setEnabled("crashRecover", false);
  assert.equal(tweak(w, "crashRecover").state, "off");
  assert.equal(tweak(w, "crashRecover").stateText, "Off");
});

// ------------------------------------------------------------ native payload
test("native payload: nativeTweaks is read with validation", () => {
  const w = createWorld({
    native: nativeWith({
      startedAt: 1000,
      nativeTweaks: {
        blockCrashReporting: { state: "partial", found: ["SentryInitProvider.onCreate", 5], missing: ["CrashReporting"], note: "CrashReporting methods renamed" },
        blockAttribution: { state: "not found", found: [], missing: ["AppsFlyerLib", "Adjust"], note: null },
        other: { state: "weird", found: [], missing: [] },
        "bad id!": { state: "active", found: [], missing: [] },
      },
    }),
  }).loadCore().boot();
  const c = tweak(w, "blockCrashReporting");
  assert.equal(c.state, "partial");
  assert.equal(c.native, true);
  assert.deepEqual([...c.found], ["SentryInitProvider.onCreate"]);
  assert.deepEqual([...c.missing], ["CrashReporting"]);
  assert.equal(c.note, "CrashReporting methods renamed");
  assert.equal(c.stateText, "Partly active: 1 of 2 (missing: CrashReporting). CrashReporting methods renamed");
  const a = tweak(w, "blockAttribution");
  assert.equal(a.state, "notFound");
  assert.equal(a.name, "Block install tracking");
  assert.equal(a.default, true);
  assert.equal(a.active, false, "native tweaks never run in JS");
});

test("native payload: a tweak that did nothing says why, when the loader does", () => {
  const why = "Discord runs bytecode 99, which this Fushicho has no precompiled core for; the plain core is used";
  const w = createWorld({
    native: nativeWith({
      nativeTweaks: {
        fastCore: { state: "not found", found: [], missing: [], note: why },
        blockAttribution: { state: "not found", found: [], missing: ["AppsFlyerLib"], note: null },
      },
    }),
  }).loadCore().boot();
  const f = tweak(w, "fastCore");
  assert.equal(f.state, "notFound");
  assert.equal(f.stateText, "Not in use: " + why);
  assert.equal(f.group, "speed");
  assert.equal(f.native, true);
  assert.equal(f.default, true);
  assert.match(tweak(w, "blockAttribution").stateText, /^Not found in Discord .*: this tweak does nothing here$/, "no reason given: as before");
});

test("native payload: a missing field, a missing id or a bad entry is unknown; a switch changed since start needs a restart", () => {
  for (const nativeTweaks of [undefined, null, "x", [1], { blockCrashReporting: "active" }, { blockCrashReporting: { state: "active", found: "x", missing: [] } }]) {
    const w = createWorld({ native: nativeWith(nativeTweaks === undefined ? {} : { nativeTweaks }) }).loadCore().boot();
    assert.equal(tweak(w, "blockCrashReporting").state, "unknown", JSON.stringify(nativeTweaks));
  }
  const w = createWorld({ native: nativeWith({ nativeTweaks: { blockAttribution: { state: "active", found: [], missing: [], note: null } } }) }).loadCore().boot();
  assert.equal(tweak(w, "blockAttribution").state, "active");
  w.fushicho.tweaks.setEnabled("blockAttribution", false);
  assert.equal(tweak(w, "blockAttribution").state, "restartNeeded");
  assert.equal(tweak(w, "blockAttribution").stateText, "Applies after a restart");
  w.fushicho.tweaks.setEnabled("blockAttribution", true);
  assert.equal(tweak(w, "blockAttribution").state, "active");
  w.fushicho.tweaks.setEnabled("blockCrashReporting", false);
  assert.equal(tweak(w, "blockCrashReporting").state, "restartNeeded");
});

// ------------------------------------------------------------ tweakGuard
const THROWING_ACTION = "({ event: 'x', get resolve() { throw new Error('hostile action ' + (++__test.hostile)); } })";

test("tweakGuard: a tweak whose hooks throw 3 times is turned off for this start; config unchanged", async () => {
  const w = present();
  w.run("__test.hostile = 0;");
  const h = w.run("__r(300)").AnalyticsActionHandlers;
  assert.equal(h.handleTrack(w.run(THROWING_ACTION)), "queued", "the original ran instead");
  h.handleTrack(w.run(THROWING_ACTION));
  assert.equal(tweak(w, "noTrack").active, true);
  h.handleTrack(w.run(THROWING_ACTION));
  const n = tweak(w, "noTrack");
  assert.equal(n.active, false);
  assert.equal(n.enabled, true, "the switch stays on");
  assert.equal(n.state, "disabledByGuard");
  assert.equal(n.stateText, "Turned off after errors (tries again next start)");
  assert.ok(w.hasLog(/tweak noTrack turned off after 3 errors: hostile action 3/, 2));
  assert.match(tweak(w, "tweakGuard").status, /Turned off this start: Block tracking/);
  // its patches are gone: Discord runs as if it were off
  assert.equal(h.handleTrack({ event: "y" }), "queued");
  const xhr = new w.context.XMLHttpRequest();
  xhr.open("POST", "https://discord.com/api/v9/science");
  xhr.send("{}");
  assert.equal(w.T.requests.length, 1);
  w.tick(1000);
  await w.settle();
  const saved = w.savedConfig();
  assert.ok(!saved || !saved.tweaks || saved.tweaks.noTrack !== false, "config not changed");
  assert.ok(w.hasLog(/\] tweaks: noTrack=disabledByGuard /) === false);
  w.tick(DEADLINE + 5);
  assert.ok(w.hasLog(/\] tweaks: noTrack=disabledByGuard /));
  // switching it on by hand is a new try
  w.fushicho.tweaks.setEnabled("noTrack", true);
  assert.equal(tweak(w, "noTrack").active, true);
});

test("tweakGuard: a tweak it turned off and the user then switches off shows as off", () => {
  const w = present();
  w.run("__test.hostile = 0;");
  const h = w.run("__r(300)").AnalyticsActionHandlers;
  for (let i = 0; i < 3; i++) h.handleTrack(w.run(THROWING_ACTION));
  assert.equal(tweak(w, "noTrack").state, "disabledByGuard");
  w.fushicho.tweaks.setEnabled("noTrack", false);
  const n = tweak(w, "noTrack");
  assert.equal(n.state, "off", "not \"tries again next start\": the switch is off now");
  assert.equal(n.stateText, "Off");
  assert.equal(tweak(w, "tweakGuard").status, "");
});

test("tweakGuard off: errors are only logged, the tweak stays on", () => {
  const w = present({ tweakGuard: false });
  w.run("__test.hostile = 0;");
  const h = w.run("__r(300)").AnalyticsActionHandlers;
  for (let i = 0; i < 5; i++) h.handleTrack(w.run(THROWING_ACTION));
  assert.equal(tweak(w, "noTrack").active, true);
  assert.ok(w.hasLog(/instead-hook from tweak noTrack failed on handleTrack/, 3));
});

test("tweakGuard: a plugin's hook errors are counted and shown, the plugin keeps running", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "oops", start(api) { const o = { f() { return 1; } }; api.patcher.after(o, "f", () => { throw new Error("plugin bug"); }); w.context.__oops = o; } });
  w.boot();
  for (let i = 0; i < 3; i++) assert.equal(w.context.__oops.f(), 1);
  const p = w.fushicho.plugins.list().find((x) => x.id === "oops");
  assert.equal(p.running, true);
  assert.equal(p.hookErrors, 3);
  assert.ok(w.hasLog(/plugin oops: its hooks failed 3 times this session/, 2));
});

// ------------------------------------------------------------ noTrack v2
test("noTrack: a TRACK action's resolve is called, so nothing waits forever", () => {
  const w = present();
  const h = w.run("__r(300)").AnalyticsActionHandlers;
  let resolved = 0;
  assert.equal(h.handleTrack({ event: "voice_debug", resolve: () => resolved++ }), undefined);
  assert.equal(resolved, 1);
  assert.equal(h.handleTrack({ event: "no_resolve" }), undefined);
  assert.equal(w.T.tracked, undefined, "Discord's handler did not run");
});

test("noTrack: the metrics collector does nothing and its timer is stopped; trackNetworkAction is a no-op", () => {
  const w = present();
  const m = w.run("__r(301)");
  m.increment("a");
  m.distribution("b");
  assert.equal(m._metrics.length, 0);
  w.tick(5000);
  assert.equal(w.T.flushes, undefined, "the metrics timer never fired");
  assert.ok(w.hasLog(/noTrack: stopped Discord's metrics timer/));
  w.run("__r(302)").trackNetworkAction({});
  assert.equal(w.T.networkActions, undefined);
});

test("noTrack: without those modules the report says so and Discord's modules are untouched", () => {
  const w = absent();
  w.tick(DEADLINE + 5);
  assert.ok(w.hasLog(/tweak noTrack: partial \(found xhr; missing analyticsHandler, metrics, networkActions\)/, 2));
  assert.equal(w.logs(3).filter((t) => /noTrack/.test(t)).length, 0, "no error");
});

// ------------------------------------------------------------ sentryOff
test("sentryOff: initSentry, breadcrumbs, the root profiler and navigation spans are off; switching off restores them", () => {
  const w = present({}, "require(303).initSentry();");
  assert.equal(w.T.sentryInit, undefined, "Discord's initSentry never ran");
  const u = w.run("__r(304)");
  const C = function App() {};
  assert.equal(u.profiledRootComponent(C), C);
  u.addBreadcrumb({});
  u.setTags({});
  u.setUser({});
  assert.equal(w.T.crumbs, undefined);
  assert.equal(w.T.tags, undefined);
  const nav = w.run("__r(305)");
  nav.getReactNavigationIntegration().registerNavigationContainer({});
  nav.reactNavigationIntegration.registerNavigationContainer({});
  assert.equal(w.T.navRegistered, undefined);
  w.run("__r(309)").submitLiveCrashReport();
  assert.equal(w.T.liveCrash, undefined);
  assert.equal(tweak(w, "sentryOff").status, "Skipped 1 breadcrumb this session");
  w.fushicho.tweaks.setEnabled("sentryOff", false);
  u.addBreadcrumb({});
  assert.equal(w.T.crumbs, 1, "addBreadcrumb restored");
  assert.notEqual(u.profiledRootComponent(C), C);
  const s = tweak(w, "sentryOff");
  assert.equal(s.state, "restartNeeded", "applied at start, so Sentry stays off until a restart");
  assert.match(s.stateText, /^Applies after a restart\. Sentry stays off until Discord restarts$/);
});

test("sentryOff switched off after start: its page offers Reload Discord, a JavaScript tweak needs no restart", async () => {
  const w = present({}, "require(303).initSentry();");
  w.fushicho.tweaks.setEnabled("sentryOff", false);
  assert.equal(tweak(w, "sentryOff").state, "restartNeeded");
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const page = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "tweak:sentryOff" } } }), w.T);
  const apply = byKey(page.tree, "apply", "TableRow");
  assert.equal(apply.props.label, "Reload Discord");
  apply.props.onPress();
  await w.settle();
  assert.deepEqual([w.T.reloads, w.T.restarts], [1, 0]);
});

test("sentryOff: switched on after start it is partial; without targets it is not found", () => {
  const w = present({ sentryOff: false });
  w.fushicho.tweaks.setEnabled("sentryOff", true);
  w.tick(DEADLINE + 5);
  const s = tweak(w, "sentryOff");
  assert.equal(s.state, "partial");
  assert.match(s.stateText, /^Partly active\. Switched on after Discord started/);
  const a = absent();
  a.tick(DEADLINE + 5);
  assert.equal(tweak(a, "sentryOff").state, "notFound");
});

test("sentryOff: profiledRootComponent with something unrenderable falls back to Discord's own", () => {
  const w = present();
  const out = w.run("__r(304)").profiledRootComponent(undefined);
  assert.equal(typeof out, "function");
});

// Discord's import tracker, and a SentryUtils module known only by its path, with another shape.
const SENTRY_PATH = "utils/SentryUtils.native.tsx";
const importTracker = { id: 200, code: "exports.fileFinishedImporting = function () {};" };
function sentryUtilsAt(id, body) {
  return { id, code: `var t = require(200); ${body} t.fileFinishedImporting(${JSON.stringify(SENTRY_PATH)});` };
}
function withSentryUtils(body) {
  const mod = sentryUtilsAt(310, body);
  return createWorld().loadCore().boot({ extraModules: [importTracker, mod], mainExtra: "require(310);" });
}

test("sentryOff: a module at the SentryUtils path with another shape counts as missing, and its keys are logged once", () => {
  const w = withSentryUtils("exports.track = function () {}; exports.level = 3; exports.default = { x: 1 };");
  w.tick(DEADLINE + 5);
  const s = tweak(w, "sentryOff");
  assert.ok(!s.found.includes("sentryUtils"), "not found: " + s.found.join(","));
  assert.ok(s.missing.includes("sentryUtils"));
  const keys = w.logs().filter((t) => /sentryUtils: the module at utils\/SentryUtils\.native\.tsx/.test(t));
  assert.equal(keys.length, 1, keys.join("|"));
  assert.match(keys[0], /doesn't have the expected shape; ignored \(keys: track:function, level:number, default:object; default keys: x:number\)/);
  assert.ok(w.hasLog(/tweak sentryOff: sentryUtils not found \(the module at utils\/SentryUtils\.native\.tsx has another shape\)/));
  assert.ok(!w.hasLog(/tweak sentryOff: found sentryUtils/));
});

test("sentryOff: the keys log shows at most 20 keys", () => {
  const body = Array.from({ length: 25 }, (_, i) => `exports.k${i} = ${i};`).join(" ");
  const w = withSentryUtils(body);
  const line = w.logs().find((t) => /sentryUtils: the module at/.test(t));
  assert.match(line, /k19:number, \+5 more\)/);
  assert.doesNotMatch(line, /k20:/);
});

test("sentryOff: Sentry helpers under their usual names, also on a default export, are turned off", () => {
  const w = withSentryUtils(
    "exports.setTag = function () { __test.tag = 1; };" +
    "exports.default = { addBreadcrumb: function () { __test.crumbs = 1; }, captureException: function () { __test.captured = 1; return 'id'; }, setUser: function () { __test.user = 1; }, other: 2 };",
  );
  const m = w.run("__r(310)");
  m.setTag("a", "b");
  m.default.addBreadcrumb({});
  assert.equal(m.default.captureException(new Error("x")), undefined);
  m.default.setUser({});
  assert.equal(w.T.tag, undefined);
  assert.equal(w.T.crumbs, undefined);
  assert.equal(w.T.captured, undefined);
  assert.equal(w.T.user, undefined);
  assert.equal(tweak(w, "sentryOff").status, "Skipped 1 breadcrumb this session");
  assert.ok(w.hasLog(/sentryOff: Discord's Sentry utils have another shape; turned off setTag, default\.addBreadcrumb, default\.captureException, default\.setUser/));
  assert.ok(w.hasLog(/tweak sentryOff: found sentryUtils \(path utils\/SentryUtils\.native\.tsx \(other shape\)\)/));
  assert.ok(w.hasLog(/sentryUtils: the module at utils\/SentryUtils\.native\.tsx has another shape; patching what it has \(keys: setTag:function, default:object; default keys: addBreadcrumb:function/));
  w.tick(DEADLINE + 5);
  const s = tweak(w, "sentryOff");
  assert.ok(s.found.includes("sentryUtils"));
  assert.ok(!s.missing.includes("sentryUtils"));
  w.fushicho.tweaks.setEnabled("sentryOff", false);
  m.default.addBreadcrumb({});
  assert.equal(w.T.crumbs, 1, "restored when switched off");
});

test("sentryOff: liveCrashReport stays optional", () => {
  const w = present();
  w.tick(DEADLINE + 5);
  assert.equal(tweak(w, "sentryOff").state, "active");
  const def = createWorld().loadCore().boot(bundleWith(["initSentry", "sentryUtils", "navigation"]));
  def.tick(DEADLINE + 5);
  const s = tweak(def, "sentryOff");
  assert.equal(s.state, "active", s.stateText);
  assert.deepEqual([...s.missing], ["liveCrashReport"]);
});

test("a tweak that only waits for an optional part is active, not waiting", () => {
  const w = createWorld().loadCore().boot(bundleWith(["initSentry", "sentryUtils", "navigation"]));
  const s = tweak(w, "sentryOff");
  assert.deepEqual([s.state, s.stateText], ["active", "Active"]);
  const early = createWorld().loadCore().boot(bundleWith(["initSentry", "sentryUtils"]));
  assert.equal(tweak(early, "sentryOff").state, "waiting", "a part it needs is still missing");
});

// ------------------------------------------------------------ crashLog
test("crashLog: logs Discord's crash-screen error once, with the component stack; logs modules that fail to load", () => {
  const w = present();
  const EB = w.run("__r(306)");
  const inst = new EB({ children: "app" });
  assert.equal(inst.render(), "app");
  const error = w.run("(function () { var e = new TypeError('cannot read x'); return e; })()");
  inst.state = { error, info: { componentStack: "\n    in Chat\n    in App" } };
  assert.equal(inst.render(), "discord-crash-screen", "Discord's screen is unchanged");
  inst.render();
  const lines = w.logs(2).filter((t) => /crashLog: Discord showed its error screen/.test(t));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /\(Discord 300\.0 \(300000\)\): TypeError: cannot read x/);
  assert.match(lines[0], /component stack:\n {4}in Chat\n {4}in App/);
  assert.ok(w.hasLog(/crashLog: module 11 threw during init: Error: module 11 is broken/, 2));
  assert.equal(w.T.throwingModuleError, "module 11 is broken", "the error still reached Discord");
  assert.match(tweak(w, "crashLog").status, /Logged 1 crash screen, 1 module error this session/);
});

test("crashLog: names the plugin file and React error, keeps the crash for the Crashes page", async () => {
  const w = present();
  const EB = w.run("__r(306)");
  const inst = new EB({ children: "app" });
  const error = w.run("(function () { var e = new Error('Minified React error #185; visit https://react.dev/errors/185'); e.stack = 'Error: x\\n    at render (address at /data/user/0/com.discord/files/fushicho/plugins/vd-chat.js:1:20)'; return e; })()");
  inst.state = { error, info: null };
  inst.render();
  const line = w.logs(2).find((t) => /crashLog: Discord showed its error screen/.test(t));
  assert.match(line, /plugin file in the stack: vd-chat\.js/);
  assert.match(line, /React error #185\b/);
  w.tick(1000);
  await w.settle();
  w.tick(1000);
  await w.settle();
  const saved = JSON.parse(w.T.fs["crashes.json"]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].plugin, "vd-chat.js");
  assert.equal(saved[0].reactError, 185);
  assert.equal(saved[0].discord, "300.0 (300000)");
  // The Crashes page lists it.
  const config = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`);
  const Screen = config.FUSHICHO_SETTINGS.screen.getComponent();
  const page = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "crashes" } } }), w.T);
  const texts = collectElements(page.tree).map((e) => [e.props.label, e.props.subLabel, e.props.children]).flat().filter((t) => typeof t === "string");
  assert.ok(texts.includes("In plugin file vd-chat.js"), texts.join(" | "));
  assert.ok(texts.some((t) => /React error #185/.test(t)));
  const logs = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "logs" } } }), w.T);
  assert.ok(collectElements(logs.tree).some((e) => e.props.subLabel === "1 crash recorded"));
});

test("crashLog: without ErrorBoundary it is partial; off, it logs nothing", () => {
  const w = absent();
  w.tick(DEADLINE + 5);
  assert.equal(tweak(w, "crashLog").state, "partial");
  assert.deepEqual([...tweak(w, "crashLog").missing], ["ErrorBoundary"]);
  const off = createWorld({ native: nativeWith({}, { crashLog: false }) }).loadCore().boot();
  assert.ok(!off.hasLog(/crashLog: module 11/));
});

// ------------------------------------------------------------ crashRecover
function recoverWorld() {
  const w = present({ crashRecover: true });
  const EB = w.run("__r(306)");
  return { w, EB };
}

test("crashRecover: off by default", () => {
  const w = present();
  assert.equal(tweak(w, "crashRecover").enabled, false);
  const inst = new (w.run("__r(306)"))({});
  inst.state = { error: new Error("x") };
  assert.equal(inst.render(), "discord-crash-screen");
});

test("crashRecover: shows Try again; it clears the error; Show Discord's screen shows the original", () => {
  const { w, EB } = recoverWorld();
  const inst = new EB({ children: "app" });
  inst.state = { error: new Error("boom"), info: null };
  const el = inst.render();
  assert.notEqual(el, "discord-crash-screen");
  const buttons = collectElements(el).filter((e) => e.type === "Pressable");
  assert.deepEqual(buttons.map((b) => b.props.key), ["retry", "restart", "original"]);
  buttons[0].props.onPress();
  assert.deepEqual({ ...w.T.setStates[0] }, { error: null, info: null, errorInfo: null });
  assert.equal(inst.render(), "app");
  assert.ok(w.hasLog(/crashRecover: user chose Try again/));
  // later, another error (more than 1 s on)
  w.run("Date.__real = Date.now; Date.now = function () { return Date.__real() + 5000; };");
  inst.state = { error: new Error("again") };
  const el2 = inst.render();
  collectElements(el2).find((e) => e.props && e.props.key === "original").props.onPress();
  assert.equal(inst.render(), "discord-crash-screen");
  w.run("Date.now = Date.__real;");
});

test("crashRecover: two crashes within 1 s show Discord's own screen", () => {
  const { w, EB } = recoverWorld();
  const inst = new EB({});
  inst.state = { error: new Error("one") };
  assert.notEqual(inst.render(), "discord-crash-screen");
  inst.state = { error: new Error("two") };
  assert.equal(inst.render(), "discord-crash-screen");
  assert.ok(w.hasLog(/crashed twice within 1 s/, 2));
});

test("crashRecover: Restart Discord calls the loader", async () => {
  const { w, EB } = recoverWorld();
  const inst = new EB({});
  inst.state = { error: new Error("x") };
  collectElements(inst.render()).find((e) => e.props && e.props.key === "restart").props.onPress();
  await w.settle();
  assert.equal(w.T.restarts, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(w.T.restartArgs)), [{ ifCannotReopen: "fail" }], "a JavaScript crash: reload if Discord can't reopen");
});

test("crashRecover: when Discord can't reopen by itself, it reloads instead and says so", async () => {
  const { w, EB } = recoverWorld();
  w.T.restartBehavior = "refuse";
  const inst = new EB({});
  inst.state = { error: new Error("x") };
  collectElements(inst.render()).find((e) => e.props && e.props.key === "restart").props.onPress();
  await w.settle();
  w.tick(10);
  assert.deepEqual([w.T.restarts, w.T.reloads], [0, 1]);
  assert.ok(w.T.toasts.some((t) => /can't restart by itself right now, so it reloads instead/.test(t)), w.T.toasts.join(" | "));
});

// ------------------------------------------------------------ startupTimings
test("startupTimings: one line with the phases in order and Fushicho's own cost", () => {
  const w = createWorld({ native: nativeWith({ startedAt: Date.now() - 500 }) }).loadCore().boot(bundleWith(ALL));
  const own = w.run("__r(308)");
  assert.deepEqual([...own.logs].map((e) => typeof e.emoji + " " + e.log), ["string Fushicho core loaded"], "a mark in Discord's own timing log");
  assert.equal(own.report(), 0, "Discord's report reads the text of every mark: one without text makes it throw at every start");
  w.run("__r(307).dispatch({ type: 'CONNECTION_OPEN' })");
  const lines = w.logs(1).filter((t) => /\] startupTimings: /.test(t));
  assert.equal(lines.length, 1);
  const m = /startupTimings: loader \+(\d+) ms, core \+(\d+) ms, bundle \+(\d+) ms, main ran \+(\d+) ms, ready \+(\d+) ms, CONNECTION_OPEN \+(\d+) ms; Fushicho module work ([\d.]+) ms over (\d+) modules \((\d+) filter calls\)/.exec(lines[0]);
  assert.ok(m, lines[0]);
  const t = m.slice(1, 7).map(Number);
  for (let i = 1; i < t.length; i++) assert.ok(t[i] >= t[i - 1], lines[0]);
  assert.ok(t[1] >= 500);
  assert.ok(Number(m[8]) >= 30, "every module counted");
  assert.ok(Number(m[9]) > 0);
  assert.equal(w.run("__r(307).count('CONNECTION_OPEN')"), 0, "unsubscribed after the first");
  w.run("__r(307).dispatch({ type: 'CONNECTION_OPEN' })");
  w.tick(DEADLINE + 5);
  assert.equal(w.logs(1).filter((t2) => /\] startupTimings: /.test(t2)).length, 1, "once per start");
  assert.match(tweak(w, "startupTimings").status, /^Ready \d+ ms after the loader started, connected after \d+ ms · Fushicho's own work [\d.]+ ms$/);
});

test("startupTimings: the cost counter grows with the number of modules", () => {
  const small = absent();
  const big = createWorld({ native: nativeWith() }).loadCore().boot({
    extraModules: Array.from({ length: 50 }, (_, i) => ({ id: 400 + i, code: "exports.n = " + i + ";" })),
    mainExtra: Array.from({ length: 50 }, (_, i) => `require(${400 + i});`).join(""),
  });
  const count = (w) => Number(/over (\d+) modules/.exec(w.logs(1).find((t) => /\] startupTimings: /.test(t)))[1]);
  small.tick(DEADLINE + 5);
  big.tick(DEADLINE + 5);
  assert.equal(count(big) - count(small), 50);
});

test("startupTimings: without a dispatcher the line comes 30 s after ready and says so", () => {
  const w = absent();
  w.tick(DEADLINE + 5);
  assert.ok(w.hasLog(/startupTimings: core \+\d+ ms, bundle \+\d+ ms, main ran \+\d+ ms, ready \+\d+ ms, CONNECTION_OPEN not seen; Fushicho module work/));
  assert.equal(tweak(w, "startupTimings").state, "partial");
});

// ------------------------------------------------------------ quietStartup
const QUIET = [
  "https://discord.com/api/v9/promotions",
  "https://discord.com/api/v9/promotions?locale=en-US",
  "https://discord.com/api/v10/quests/@me",
  "https://discord.com/api/v9/quests/decision",
  "https://discord.com/api/v9/users/@me/collectibles-marketing",
  "https://discord.com/api/v9/oauth2/account-linking-campaigns",
  "https://discord.com/api/v9/oauth2/account-linking-campaigns/detectable-apps",
  "https://discord.com/api/v9/users/@me/virtual-currency/balance",
  "https://cdn.discordapp.com/changelogs/config_1.json",
  "https://cdn.discordapp.com/changelogs/mobile/1234/en-US.json",
  "/api/v9/promotions",
];

// Never touched: messages, sign-in, the gateway, voice, media, and real features.
const NEVER = [
  ["GET", "https://discord.com/api/v9/channels/1/messages"],
  ["POST", "https://discord.com/api/v9/channels/1/messages"],
  ["GET", "https://discord.com/api/v9/channels/1/messages?content=promotions"],
  ["GET", "https://discord.com/api/v9/users/@me"],
  ["POST", "https://discord.com/api/v9/auth/login"],
  ["POST", "https://discord.com/api/v9/auth/mfa/totp"],
  ["GET", "https://discord.com/api/v9/auth/location-metadata"],
  ["POST", "https://discord.com/api/v9/auth/logout"],
  ["GET", "https://discord.com/api/v9/gateway"],
  ["GET", "https://discord.com/api/v9/gateway/bot"],
  ["GET", "wss://gateway.discord.gg/?v=9&encoding=etf"],
  ["GET", "https://gateway-us-east1-b.discord.gg/"],
  ["GET", "https://discord.com/api/v9/voice/regions"],
  ["GET", "https://latency.discord.media/rtc"],
  ["POST", "https://discord.com/api/v9/channels/1/call/ring"],
  ["GET", "https://cdn.discordapp.com/attachments/1/2/promotions.png"],
  ["GET", "https://media.discordapp.net/attachments/1/2/changelogs.png"],
  ["GET", "https://cdn.discordapp.com/avatars/1/abc.png"],
  ["GET", "https://discord.com/api/v9/users/@me/connections"],
  ["GET", "https://discord.com/api/v9/users/@me/entitlements"],
  ["GET", "https://discord.com/api/v9/applications/public?application_ids=1"],
  ["POST", "https://discord.com/api/v9/quests/123/enroll"],
  ["POST", "https://discord.com/api/v9/promotions"],
  ["GET", "https://discord.com/api/v9/quests/123"],
  ["GET", "https://discord.com/api/v9/promotions/123/claim"],
  ["GET", "https://discord.com/api/v9/guilds/1/promotions"],
  ["GET", "https://discord.com/api/v9/users/@me/virtual-currency/balance/history"],
  ["GET", "https://discord.com/api/v9/__development/build_overrides?version=357.17"],
  ["GET", "https://evil.example/api/v9/promotions"],
  ["GET", "https://discord.com.evil.example/api/v9/promotions"],
  ["GET", "https://evil.example/changelogs/config_1.json"],
  ["GET", "https://discord.com/changelogs/config_1.json"],
  ["GET", "/changelogs/config_1.json"],
  ["GET", "https://discord.com/api/v9/science"],
];

function quietRequest(w, method, url) {
  const xhr = new w.context.XMLHttpRequest();
  const events = [];
  xhr.onerror = () => events.push("error");
  xhr.onload = () => events.push("load:" + xhr.status);
  xhr.addEventListener("loadend", () => events.push("loadend"));
  xhr.open(method, url);
  xhr.send(null);
  return { xhr, events };
}

for (const url of QUIET) {
  test("quietStartup skips GET " + url + " as a network failure; off, it goes out", () => {
    const w = absent({ quietStartup: true, noTrack: false });
    const { xhr, events } = quietRequest(w, "GET", url);
    w.tick(10);
    assert.equal(w.T.requests.length, 0, "not sent");
    assert.deepEqual(events, ["error", "loadend"]);
    assert.equal(xhr.status, 0);
    const off = absent({ noTrack: false });
    quietRequest(off, "GET", url);
    off.tick(10);
    assert.equal(off.T.requests.length, 1);
  });
}

test("quietStartup never matches messages, sign-in, gateway, voice or media (table)", () => {
  const w = absent({ quietStartup: true, noTrack: false });
  for (const [method, url] of NEVER) {
    const before = w.T.requests.length;
    quietRequest(w, method, url);
    w.tick(10);
    assert.equal(w.T.requests.length, before + 1, method + " " + url + " must be sent");
  }
});

test("quietStartup: a sub-switch turned off lets that request through; the counter and the log line", () => {
  const w = absent({ quietStartup: true, "quietStartup.quests": false });
  quietRequest(w, "GET", "https://discord.com/api/v9/quests/@me");
  quietRequest(w, "GET", "https://discord.com/api/v9/promotions");
  quietRequest(w, "GET", "https://discord.com/api/v9/promotions");
  w.tick(10);
  assert.deepEqual([...w.T.requests].map((r) => r.url), ["https://discord.com/api/v9/quests/@me"]);
  assert.equal(tweak(w, "quietStartup").status, "Skipped 2 requests this session (promotions ×2)");
  assert.equal(w.fushicho.tweaks.setOption("quietStartup", "quests", true), true);
  assert.equal(w.fushicho.tweaks.setOption("quietStartup", "nope", true), false);
  quietRequest(w, "GET", "https://discord.com/api/v9/quests/@me");
  w.tick(DEADLINE + 5);
  assert.equal(w.T.requests.length, 1);
  assert.ok(w.hasLog(/quietStartup: skipped 3 requests this start \(promotions ×2, quests\)/));
});

test("quietStartup is off by default", () => {
  const w = absent();
  assert.equal(tweak(w, "quietStartup").enabled, false);
  quietRequest(w, "GET", "https://discord.com/api/v9/promotions");
  w.tick(10);
  assert.equal(w.T.requests.length, 1);
});
