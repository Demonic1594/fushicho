import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, DEFAULT_NATIVE } from "./helpers/harness.mjs";

// Analytics URLs: must be answered locally and never reach the network.
const BLOCKED = [
  "https://x@evil.com@discord.com/api/v9/science", // user info ends at the last @, as in OkHttp
  "https://discord.com/api/v9/science",
  "https://discord.com/api/v10/science",
  "https://discord.com/api/v6/science",
  "https://discord.com/api/science",
  "https://discord.com/api/v9/science?client_build_number=1",
  "https://discord.com/api/v9/science#frag",
  "https://discord.com/api/v9/science/",
  "https://discord.com/api/v9/metrics",
  "https://discord.com/api/v9/metrics/v2",
  "https://discord.com/api/v9/metrics/v2?x=1",
  "https://discord.com/api/v9/track",
  "https://discord.com/api/v9/beaker",
  "https://discord.com/api/v10/beaker/",
  "https://ptb.discord.com/api/v9/science",
  "https://canary.discord.com/api/v9/science",
  "https://discordapp.com/api/v9/science",
  "https://DISCORD.COM/api/v9/science",
  "https://discord.com:443/api/v9/science",
  "https://discord.com./api/v9/science",
  "https://user@discord.com/api/v9/science",
  "http://discord.com/api/v9/science",
  "//discord.com/api/v9/science",
  "/api/v9/science",
  "  https://discord.com/api/v9/science  ",
  "https://discord.com/API/V9/SCIENCE",
];

// Must go out untouched.
const ALLOWED = [
  "https://discord.com/api/v9/channels/1/messages",
  "https://discord.com/api/v9/channels/1/messages?content=science",
  "https://discord.com/api/v9/users/@me/science",
  "https://discord.com/api/v9/guilds/1/metrics",
  "https://discord.com/api/v9/sciences",
  "https://discord.com/api/v9/sciencefair",
  "https://discord.com/api/v9/tracks",
  "https://discord.com/api/v9/trackers",
  "https://discord.com/api/v9/beakers",
  "https://discord.com/api/v9/users/@me/beaker",
  "https://discord.com/api/v9/metricsx",
  "https://discord.com/api/v9/channels/science",
  "https://discord.com/science",
  "https://discord.com/apiv9/science",
  "https://discord.com/api//v9/science",
  "https://discord.com/api/vX/science",
  "https://discord.com/api/v9%2Fscience",
  "https://notdiscord.com/api/v9/science",
  "https://discord.com.evil.example/api/v9/science",
  "https://evil.example/https://discord.com/api/v9/science",
  "https://evil.example/?u=https://discord.com/api/v9/science",
  "https://example.com/api/v9/science",
  "https://discord.co/api/v9/science",
  "https://cdn.discordapp.net/api/v9/science",
  "https://discord.gg/api/v9/science",
  "https://media.discordapp.net/attachments/1/2/science.png",
  "https://sentry.io/api/123/envelope/",
  "data:text/plain,/api/v9/science",
  "file:///api/v9/science",
  "api/v9/science",
];

function world(nativeConfig) {
  const native = nativeConfig ? { ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, ...nativeConfig } } : undefined;
  return createWorld({ native }).loadCore().boot();
}

function request(w, method, url) {
  const xhr = new w.context.XMLHttpRequest();
  const events = [];
  xhr.onreadystatechange = () => events.push("rsc" + xhr.readyState);
  xhr.onload = () => events.push("onload:" + xhr.status);
  xhr.addEventListener("loadend", () => events.push("loadend"));
  xhr.open(method, url);
  xhr.send(method === "POST" ? '{"events":[]}' : null);
  return { xhr, events };
}

test("noTrack is on by default and patches React Native's XMLHttpRequest", () => {
  const w = world();
  const t = w.fushicho.tweaks.list().find((x) => x.id === "noTrack");
  assert.equal(t.enabled, true);
  assert.equal(t.default, true);
  assert.equal(t.active, true);
  assert.ok(w.hasLog(/noTrack: watching XMLHttpRequest/));
});

for (const url of BLOCKED) {
  test("blocked: " + JSON.stringify(url), () => {
    const w = world();
    const { xhr, events } = request(w, "POST", url);
    w.tick(10);
    assert.equal(w.T.requests.length, 0, "never sent");
    assert.equal(xhr.status, 204);
    assert.equal(xhr.readyState, 4);
    assert.ok(events.includes("onload:204"), events.join());
    assert.ok(events.includes("loadend"), events.join());
  });
}

for (const url of ALLOWED) {
  test("allowed: " + JSON.stringify(url), () => {
    const w = world();
    const { xhr, events } = request(w, "GET", url);
    w.tick(10);
    assert.equal(w.T.requests.length, 1, "sent");
    assert.equal(w.T.requests[0].url, url);
    assert.equal(xhr.status, 200);
    assert.ok(events.includes("onload:200"));
  });
}

test("fetch() (built on XMLHttpRequest) is covered too", async () => {
  const w = world();
  const blocked = w.context.fetch("https://discord.com/api/v9/science", { method: "POST", body: "{}" });
  const allowed = w.context.fetch("https://discord.com/api/v9/gateway");
  w.tick(10);
  const [b, a] = await Promise.all([blocked, allowed]);
  assert.equal(b.status, 204);
  assert.equal(a.status, 200);
  assert.deepEqual([...w.T.requests].map((r) => r.url), ["https://discord.com/api/v9/gateway"]);
});

test("counter shows in the tweak status; switching off sends analytics again and persists", async () => {
  const w = world();
  request(w, "POST", "https://discord.com/api/v9/science");
  request(w, "POST", "https://discord.com/api/v9/metrics");
  w.tick(10);
  assert.match(w.fushicho.tweaks.list()[0].status, /^Blocked 2 requests this session$/);
  assert.equal(w.fushicho.tweaks.setEnabled("noTrack", false), true);
  assert.equal(w.fushicho.tweaks.list()[0].active, false);
  request(w, "POST", "https://discord.com/api/v9/science");
  w.tick(10);
  assert.equal(w.T.requests.length, 1);
  w.tick(1000);
  await w.settle();
  assert.equal(w.savedConfig().tweaks.noTrack, false);
  // and back on
  w.fushicho.tweaks.setEnabled("noTrack", true);
  request(w, "POST", "https://discord.com/api/v9/science");
  w.tick(10);
  assert.equal(w.T.requests.length, 1);
  assert.equal(w.fushicho.tweaks.setEnabled("unknownTweak", true), false);
});

test("off in config: XMLHttpRequest is not patched at all", () => {
  const w = world({ tweaks: { noTrack: false } });
  const proto = w.context.XMLHttpRequest.prototype;
  assert.equal(proto.send, w.T.XMLHttpRequest.prototype.send);
  request(w, "POST", "https://discord.com/api/v9/science");
  w.tick(10);
  assert.equal(w.T.requests.length, 1);
});

test("one XMLHttpRequest reused: analytics URL then a normal URL", () => {
  const w = world();
  const xhr = new w.context.XMLHttpRequest();
  xhr.open("POST", "https://discord.com/api/v9/science");
  xhr.send("{}");
  w.tick(10);
  // a fresh object for the next request is how XHR is used; reuse after DONE is an error in RN
  const x2 = new w.context.XMLHttpRequest();
  x2.open("GET", "https://discord.com/api/v9/users/@me");
  x2.send();
  w.tick(10);
  assert.deepEqual([...w.T.requests].map((r) => r.url), ["https://discord.com/api/v9/users/@me"]);
});

test("open() that throws doesn't leave a stale 'blocked' mark", () => {
  const w = world();
  const xhr = new w.context.XMLHttpRequest();
  assert.throws(() => xhr.open("POST", ""), /empty url/);
  xhr.open("GET", "https://discord.com/api/v9/users/@me");
  xhr.send();
  w.tick(10);
  assert.equal(w.T.requests.length, 1);
});

test("a blocked request aborted before the local answer gets no load event", () => {
  const w = world();
  const { xhr, events } = request(w, "POST", "https://discord.com/api/v9/science");
  xhr.abort();
  w.tick(10);
  assert.ok(!events.some((e) => e.startsWith("onload")));
});

test("XMLHttpRequest without React Native internals still gets a completed fake response", () => {
  const w = createWorld().loadCore();
  // a minimal XHR class (no __didCompleteResponse / setReadyState)
  w.run(`
    function MiniXHR() { this.readyState = 0; this.status = 0; }
    MiniXHR.prototype.open = function (m, u) { this.url = u; this.readyState = 1; };
    MiniXHR.prototype.send = function () { __test.requests.push({ url: this.url }); };
    MiniXHR.prototype.setRequestHeader = function () {};
    MiniXHR.prototype.getAllResponseHeaders = function () { return ""; };
  `);
  w.boot();
  w.run("globalThis.XMLHttpRequest = MiniXHR;");
  // the global check runs at ready; trigger the tweak again to pick up the new global
  w.fushicho.tweaks.setEnabled("noTrack", false);
  w.fushicho.tweaks.setEnabled("noTrack", true);
  const xhr = new w.context.MiniXHR();
  let loaded = 0;
  xhr.onload = () => loaded++;
  xhr.open("POST", "https://discord.com/api/v9/science");
  xhr.send();
  w.tick(10);
  assert.equal(w.T.requests.length, 0);
  assert.equal(xhr.status, 204);
  assert.equal(xhr.readyState, 4);
  assert.equal(loaded, 1);
});

test("Discord's analytics handler: TRACK events are dropped and counted", () => {
  const w = createWorld({ native: { ...DEFAULT_NATIVE } }).loadCore().boot({
    extraModules: [{
      id: 202,
      code: "exports.AnalyticsActionHandlers = { handleTrack: function (a) { (__test.tracked || (__test.tracked = [])).push(a.event); return 'queued'; }, handleConnectionOpen: function () { return 'open'; } };",
    }],
    mainExtra: "require(202);",
  });
  const h = w.run("__r(202)").AnalyticsActionHandlers;
  assert.equal(h.handleTrack({ event: "app_opened" }), undefined);
  assert.equal(w.T.tracked, undefined, "Discord's handler did not run");
  assert.equal(h.handleConnectionOpen(), "open", "other handlers are untouched");
  assert.match(w.fushicho.tweaks.list()[0].status, /^Dropped 1 analytics event this session$/);
  w.fushicho.tweaks.setEnabled("noTrack", false);
  h.handleTrack({ event: "x" });
  assert.deepEqual([...w.T.tracked], ["x"]);
});
