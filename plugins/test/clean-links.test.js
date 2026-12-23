"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeCore, pluginPath } = require("./harness");

function makeMessages() {
  const sent = [];
  const edited = [];
  return {
    sent,
    edited,
    mod: {
      sendMessage(channelId, message) {
        sent.push({ channelId, content: message && message.content, message });
        return "sent";
      },
      editMessage(channelId, messageId, message) {
        edited.push({ channelId, messageId, content: message && message.content });
        return "edited";
      },
      receiveMessage() {},
    },
  };
}

function running() {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("clean-links.js"));
  const m = makeMessages();
  core.loadModule(m.mod);
  core.start("clean-links");
  const send = (content) => {
    m.mod.sendMessage("1", { content });
    return m.sent[m.sent.length - 1].content;
  };
  return { core, m, send };
}

test.describe("link cleaning (through the patched sendMessage)", () => {
  const { send } = running();
  const cases = [
    // [input, expected, why]
    ["https://example.com/a?utm_source=x&utm_medium=y", "https://example.com/a", "all utm_* removed, ? dropped"],
    ["https://example.com/a?id=5&utm_source=x", "https://example.com/a?id=5", "other params kept"],
    ["https://example.com/a?utm_source=x&id=5#top", "https://example.com/a?id=5#top", "fragment kept"],
    ["https://example.com/a?UTM_Source=x&b=1", "https://example.com/a?b=1", "case-insensitive keys"],
    ["see https://ex.com/?fbclid=abc.", "see https://ex.com/.", "sentence period kept"],
    ["[site](https://ex.com/p?gclid=1)", "[site](https://ex.com/p)", "markdown link closing paren kept"],
    ["<https://ex.com/p?utm_campaign=z>", "<https://ex.com/p>", "suppressed embed kept"],
    ["https://youtu.be/abc?si=TRACK&t=42", "https://youtu.be/abc?t=42", "youtube si removed, t kept"],
    ["https://www.youtube.com/watch?v=abc&si=X", "https://www.youtube.com/watch?v=abc", "www subdomain matched"],
    ["https://open.spotify.com/track/1?si=abc", "https://open.spotify.com/track/1", "spotify si"],
    ["https://x.com/u/status/1?s=20&t=abc", "https://x.com/u/status/1", "x share params"],
    ["https://example.com/?si=keep&s=1&t=2", "https://example.com/?si=keep&s=1&t=2", "site params kept elsewhere"],
    ["https://notyoutube.com/?si=keep", "https://notyoutube.com/?si=keep", "look-alike domain not matched"],
    ["https://ex.com/?q=a%20b&&utm_id=1", "https://ex.com/?q=a%20b", "encoded values and empty parts"],
    ["https://ex.com/?utm_=1", "https://ex.com/?utm_=1", "bare prefix is not a tracking key"],
    ["https://ex.com/?utm_source", "https://ex.com/", "key without value"],
    ["https://ex.com/path?a=1&b=2", "https://ex.com/path?a=1&b=2", "nothing to remove: byte for byte"],
    ["https://ex.com/?q=(a)&b=1", "https://ex.com/?q=(a)&b=1", "parens inside a kept value"],
    ["https://ex.com/app#/page?utm_source=x", "https://ex.com/app#/page?utm_source=x", "? only inside the #fragment: unchanged"],
    ["https://ex.com/#a?fbclid=1&b=2", "https://ex.com/#a?fbclid=1&b=2", "fragment-only ? is not a query"],
    ["https://ex.com/p?utm_source=x#/r?gclid=2", "https://ex.com/p#/r?gclid=2", "query cleaned, fragment with ? kept as written"],
    ["https://en.wikipedia.org/wiki/Foo_(bar)", "https://en.wikipedia.org/wiki/Foo_(bar)", "no query untouched"],
    ["two https://a.com/?fbclid=1 and http://b.com/?igshid=2 links", "two https://a.com/ and http://b.com/ links", "several links"],
    ["https://user@ex.com:8080/?utm_source=x", "https://user@ex.com:8080/", "userinfo and port"],
    ["no links here, just ?utm_source=x text", "no links here, just ?utm_source=x text", "not a link"],
    ["`https://ex.com/?utm_source=x`", "`https://ex.com/?utm_source=x`", "inline code untouched"],
    ["```\nhttps://ex.com/?utm_source=x\n```", "```\nhttps://ex.com/?utm_source=x\n```", "code block untouched"],
    ["a https://ex.com/?utm_source=1 `https://ex.com/?utm_source=2` b", "a https://ex.com/ `https://ex.com/?utm_source=2` b", "mixed code and text"],
    ["", "", "empty message"],
    ["日本語 https://ex.com/?utm_source=x 不死鳥", "日本語 https://ex.com/ 不死鳥", "non-ASCII text around"],
  ];
  for (const [input, expected, why] of cases) {
    test(why, () => assert.equal(send(input), expected));
  }
});

test("editMessage content is cleaned too (third argument)", () => {
  const { m } = running();
  m.mod.editMessage("1", "2", { content: "https://ex.com/?utm_source=x" });
  assert.equal(m.edited[0].content, "https://ex.com/");
});

test("messages without a string content pass through untouched", () => {
  const { m } = running();
  assert.doesNotThrow(() => m.mod.sendMessage("1", undefined));
  assert.doesNotThrow(() => m.mod.sendMessage("1", null));
  assert.doesNotThrow(() => m.mod.sendMessage("1", { content: 42 }));
  assert.doesNotThrow(() => m.mod.sendMessage("1", { stickerIds: ["1"] }));
  assert.equal(m.sent[2].content, 42);
});

test("other message fields and the return value are preserved", () => {
  const { m } = running();
  const msg = { content: "https://ex.com/?utm_source=x", tts: false, invalidEmojis: [], validNonShortcutEmojis: [] };
  assert.equal(m.mod.sendMessage("1", msg, undefined, { nonce: "n" }), "sent");
  assert.equal(m.sent[0].message, msg);
  assert.deepEqual(Object.keys(msg), ["content", "tts", "invalidEmojis", "validNonShortcutEmojis"]);
});

test("very long message with many links stays fast", () => {
  const { send } = running();
  const input = Array.from({ length: 500 }, (_, i) => "https://ex.com/" + i + "?utm_source=x&k=" + i).join(" ");
  const t = process.hrtime.bigint();
  const out = send(input);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(!out.includes("utm_"));
  assert.ok(out.includes("https://ex.com/499?k=499"));
  assert.ok(ms < 200, "took " + ms + " ms");
});

test("stop restores sendMessage and editMessage", () => {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("clean-links.js"));
  const m = makeMessages();
  const { sendMessage, editMessage } = m.mod;
  core.loadModule(m.mod);
  core.start("clean-links");
  assert.notEqual(m.mod.sendMessage, sendMessage);
  core.stop("clean-links");
  assert.equal(m.mod.sendMessage, sendMessage);
  assert.equal(m.mod.editMessage, editMessage);
  m.mod.sendMessage("1", { content: "https://ex.com/?utm_source=x" });
  assert.equal(m.sent[0].content, "https://ex.com/?utm_source=x", "no cleaning after stop");
});

test("module appears late, and start/stop/start does not stack hooks", () => {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("clean-links.js"));
  core.start("clean-links");
  const m = makeMessages();
  core.loadModule(m.mod);
  assert.equal(core.activeHooks(), 2);
  core.stop("clean-links");
  core.start("clean-links");
  assert.equal(core.activeHooks(), 2);
  m.mod.sendMessage("1", { content: "https://ex.com/?utm_source=x" });
  assert.equal(m.sent[0].content, "https://ex.com/");
  core.stop("clean-links");
  assert.equal(core.activeHooks(), 0);
});

test("only sendMessage exists (editMessage renamed): patches what it can", () => {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("clean-links.js"));
  const sent = [];
  core.loadModule({ sendMessage: (c, msg) => sent.push(msg.content), editMessage: "renamed" });
  assert.doesNotThrow(() => core.start("clean-links"));
  assert.equal(core.activeHooks(), 1);
  core.stop("clean-links");
});

test("neither method is a function: warns, patches nothing", () => {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("clean-links.js"));
  core.loadModule({ sendMessage: 1, editMessage: 2 });
  core.start("clean-links");
  assert.equal(core.activeHooks(), 0);
  assert.ok(core.logs.some((l) => l.level === "warn"));
  core.stop("clean-links");
});

test.describe("settings", () => {
  function withSettings(values) {
    const r = running();
    r.core.settings.set("clean-links", { ...values });
    return r;
  }

  test("the settings page has a page, a sub page and a sub sub page", () => {
    const core = createFakeCore();
    core.loadPluginFile(pluginPath("clean-links.js"));
    const page = core.registered.get("clean-links").settings;
    const rules = page.items.find((i) => i.type === "page" && i.id === "rules");
    assert.ok(rules, "Rules page");
    const sites = rules.items.find((i) => i.type === "page" && i.id === "sites");
    assert.ok(sites, "Per-site rules page inside Rules");
    assert.deepEqual(Array.from(sites.items.filter((i) => i.type === "switch"), (i) => i.key), ["site.youtube", "site.spotify", "site.x", "site.reddit"]);
    // keys are unique and every default has the right type
    const d = core.defaultsOf(page);
    assert.deepEqual(d, {
      cleanSent: true, cleanEdited: true, mode: "standard", extraParams: "",
      "site.youtube": true, "site.spotify": true, "site.x": true, "site.reddit": true,
    });
    assert.equal(sites.visible((k) => (k === "mode" ? "global" : undefined)), false, "hidden when site rules are skipped");
    assert.equal(sites.visible(() => "standard"), true);
  });

  test("turning off sent messages leaves them alone; edits are still cleaned", () => {
    const { m, send } = withSettings({ cleanSent: false });
    assert.equal(send("https://ex.com/?utm_source=x"), "https://ex.com/?utm_source=x");
    m.mod.editMessage("1", "2", { content: "https://ex.com/?utm_source=x" });
    assert.equal(m.edited[0].content, "https://ex.com/");
  });

  test("turning off edited messages leaves edits alone", () => {
    const { m, send } = withSettings({ cleanEdited: false });
    m.mod.editMessage("1", "2", { content: "https://ex.com/?utm_source=x" });
    assert.equal(m.edited[0].content, "https://ex.com/?utm_source=x");
    assert.equal(send("https://ex.com/?utm_source=x"), "https://ex.com/");
  });

  test("extra parameter names are removed everywhere, case-insensitively", () => {
    const { send } = withSettings({ extraParams: " Ref , ,source" });
    assert.equal(send("https://ex.com/?ref=a&SOURCE=b&id=1"), "https://ex.com/?id=1");
  });

  test("per-site rules can be turned off one by one, or all with the mode", () => {
    const one = withSettings({ "site.youtube": false });
    assert.equal(one.send("https://youtu.be/a?si=X"), "https://youtu.be/a?si=X");
    assert.equal(one.send("https://open.spotify.com/t/1?si=X"), "https://open.spotify.com/t/1");
    const all = withSettings({ mode: "global" });
    assert.equal(all.send("https://youtu.be/a?si=X&utm_source=y"), "https://youtu.be/a?si=X");
  });

  test("a change takes effect on the next message, without a restart", () => {
    const { core, send } = running();
    assert.equal(send("https://ex.com/?ref=1"), "https://ex.com/?ref=1");
    core.settings.set("clean-links", { extraParams: "ref" });
    assert.equal(send("https://ex.com/?ref=1"), "https://ex.com/");
  });
});

test("a link followed by thousands of dots doesn't hold Discord up", () => {
  const { send } = running();
  const text = "http://" + ".".repeat(3990) + "a";
  const before = process.hrtime.bigint();
  for (let i = 0; i < 20; i++) assert.equal(send(text), text);
  const ms = Number(process.hrtime.bigint() - before) / 1e6;
  assert.ok(ms < 40, "20 messages took " + Math.round(ms) + " ms");
  assert.equal(send("(see https://ex.com/?fbclid=1)...?!"), "(see https://ex.com/)...?!");
});
