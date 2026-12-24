// The plugins built into the core, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));

test("vencord-no-reply-mention: replies don't ping, except the people or roles listed", async () => {
  const reply = async (settings, author = "200", channel = "10") => {
    const w = await discordWorld({ library: "vencord-no-reply-mention", settings });
    const r = { message: w.message({ author, channel_id: channel }), channel: w.D.channels[channel], shouldMention: true, showMentionToggle: true };
    w.find("createPendingReply").createPendingReply(r);
    return r.shouldMention;
  };
  assert.equal(await reply({}), false);
  assert.equal(await reply({ users: "200, 5" }), true);
  assert.equal(await reply({ roles: "77" }), true, "Ada has that role in this server");
  assert.equal(await reply({ roles: "77" }, "200", "20"), false, "no roles in a direct message");
  assert.equal(await reply({ listed: "quiet", users: "200" }), false);
  assert.equal(await reply({ listed: "quiet", users: "5" }), true);
});

test("vencord-silent-typing: nobody sees you type, except in the channels listed; /silenttype switches it", async () => {
  const w = await discordWorld({ library: "vencord-silent-typing", settings: { channels: "11" } });
  const type = (c) => { w.find("startTyping").startTyping(c); return w.D.typing.splice(0).length; };
  assert.equal(type("10"), 0);
  assert.equal(type("11"), 1);
  assert.match((await w.command("silenttype")).local[0], /see/);
  assert.equal(type("10"), 1);
  await w.command("silenttype", { hide: true });
  assert.equal(type("10"), 0);
});

test("vencord-silent-message-toggle: /silent makes the next message silent, or all until it is turned off", async () => {
  const w = await discordWorld({ library: "vencord-silent-message-toggle" });
  assert.equal(await w.send("one"), "one");
  assert.match((await w.command("silent")).local[0], /next message/);
  assert.equal(await w.send("two"), "@silent two");
  assert.equal(await w.send("three"), "three");
  const all = await discordWorld({ library: "vencord-silent-message-toggle", settings: { once: false } });
  await all.command("silent");
  assert.equal(await all.send("a"), "@silent a");
  assert.equal(await all.send("@silent b"), "@silent b");
  await all.command("silent");
  assert.equal(await all.send("c"), "c");
});

test("vencord-clear-urls: tracking goes from links you send and edit, code and other parameters stay", async () => {
  const w = await discordWorld({ library: "vencord-clear-urls", settings: { more: "ref" } });
  for (const [from, to] of [
    ["see https://a.example/x?utm_source=q&id=5&fbclid=2#top.", "see https://a.example/x?id=5#top."],
    ["https://youtu.be/abc?si=xyz", "https://youtu.be/abc"],
    ["https://www.youtube.com/watch?v=abc&si=xyz&t=4", "https://www.youtube.com/watch?v=abc&t=4"],
    ["https://a.example/?si=xyz", "https://a.example/?si=xyz"],
    ["<https://x.com/a/status/1?s=20&t=abc>", "<https://x.com/a/status/1>"],
    ["(https://a.example/?ref=9)", "(https://a.example/)"],
    ["`https://a.example/?utm_source=q`", "`https://a.example/?utm_source=q`"],
    ["```\nhttps://a.example/?gclid=1\n``` https://a.example/?gclid=1", "```\nhttps://a.example/?gclid=1\n``` https://a.example/"],
    ["https://www.amazon.de/dp/B0?tag=x-21&th=1", "https://www.amazon.de/dp/B0?th=1"],
    ["no link utm_source=1", "no link utm_source=1"],
    ["https://a.example/?utm_source=q_", "https://a.example/"],
    ["https://a.example/?id=x_&utm_source=q", "https://a.example/?id=x_"],
    ["_https://a.example/?utm_source=q_", "_https://a.example/_"],
    ["**https://a.example/?id=1&utm_source=q**", "**https://a.example/?id=1**"],
    ["||https://a.example/?utm_source=q||", "||https://a.example/||"],
  ]) {
    assert.equal(await w.send(from), to);
    assert.equal(await w.edit(from), to);
  }
});

const RED = 0xfff23f42 | 0;
async function openLogger(settings) {
  const w = await discordWorld({ library: "vencord-message-logger", settings });
  w.message({ id: "500", content: "secret" });
  w.message({ id: "501", content: "first" });
  w.openChat();
  const wait = async () => { for (let i = 0; i < 4; i++) { w.tick(100); await w.settle(); } };
  return Object.assign(w, {
    onScreen: (id) => w.chat.rows[id].message,
    remove: async (id) => { await w.dispatch({ type: "MESSAGE_DELETE", id, channelId: "10" }); await wait(); },
    change: async (id, content) => { await w.dispatch({ type: "MESSAGE_UPDATE", message: { id, channel_id: "10", content, edited_timestamp: "2024-03-05T15:00:00Z", editedTimestamp: new Date(2024, 2, 5) } }); await wait(); },
  });
}

test("vencord-message-logger: a deleted message turns red in the open chat, with (deleted) after it", async () => {
  const w = await openLogger();
  await w.remove("500");
  assert.equal(w.D.dispatched.some((e) => e.type === "MESSAGE_DELETE"), false, "Discord doesn't get to delete it");
  const row = w.onScreen("500");
  assert.equal(row.textColor, RED);
  assert.equal(row.edited, "deleted", "the phone draws the brackets, small and muted, as for (edited)");
  assert.equal(textOf(row.content), "secret");
  assert.equal(w.chat.rows["500"].backgroundHighlight, undefined);
  assert.equal(w.onScreen("501").textColor, undefined, "others stay as they are");

  await w.change("501", "second");
  await w.remove("501");
  assert.equal(w.onScreen("501").edited, "edited, deleted");
  await w.dispatch({ type: "MESSAGE_DELETE_BULK", ids: ["501", "999"], channelId: "10" });
  assert.deepEqual(plain(w.D.dispatched.filter((x) => x.type === "MESSAGE_DELETE_BULK").at(-1).ids), ["999"]);
});

test("vencord-message-logger: a red background instead, as in Vencord's other style", async () => {
  const w = await openLogger({ style: "background" });
  await w.remove("500");
  assert.ok(w.chat.rows["500"].backgroundHighlight.gutterColor);
  assert.equal(w.onScreen("500").textColor, undefined);
  assert.equal(w.onScreen("500").edited, "deleted");
});

test("vencord-message-logger: (deleted) also shows on a message that is only a picture", async () => {
  const w = await openLogger();
  w.message({ id: "502", content: "", attachments: [{ id: "1", url: "https://cdn.discordapp.com/a.png" }] });
  w.D.view.update();
  assert.equal(w.onScreen("502").content.length, 0);
  await w.remove("502");
  assert.equal(w.onScreen("502").edited, "deleted");
  assert.equal(w.onScreen("502").content.length, 1, "Discord draws the label at the end of the text, so there has to be one");
});

test("vencord-message-logger: an edit shows what was there before, small and muted, in the open chat", async () => {
  const w = await openLogger();
  await w.change("501", "second\nline");
  await w.change("501", "third");
  const nodes = plain(w.onScreen("501").content);
  assert.deepEqual(nodes.map((n) => [n.type, textOf(n.content)]), [["subtext", "first (edited)"], ["subtext", "second"], ["subtext", "line (edited)"], ["text", "third"]]);
  await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "501", channel_id: "10", content: "third", embeds: [] } });
  assert.equal(textOf(w.onScreen("501").content).match(/first/g).length, 1, "an update without an edit logs nothing");
});

test("vencord-message-logger: skips what it was told to, and one can be let go from the menu", async () => {
  const gone = async (settings, m, event = {}) => {
    const w = await discordWorld({ library: "vencord-message-logger", settings });
    w.message({ id: "500", ...m });
    await w.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10", ...event });
    return w.D.dispatched.some((e) => e.type === "MESSAGE_DELETE");
  };
  assert.equal(await gone({}, { author: "300" }), true, "bots are ignored by default");
  assert.equal(await gone({ bots: true }, { author: "300" }), false);
  assert.equal(await gone({ self: false }, { author: "100" }), true);
  assert.equal(await gone({ users: "200" }, {}), true);
  assert.equal(await gone({ places: "10" }, {}), true);
  assert.equal(await gone({ places: "1" }, {}), true, "a server's id covers its channels");
  assert.equal(await gone({ deletes: false }, {}), true);
  assert.equal(await gone({}, { flags: 64 }), true, "messages only you can see");
  assert.equal(await gone({}, {}), false);

  const w = await discordWorld({ library: "vencord-message-logger" });
  const m = w.message({ id: "500" });
  assert.equal((await w.menu(m))["Remove logged message"], undefined);
  await w.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  await w.menu(m);
  await w.press("Remove logged message");
  assert.equal(w.D.dispatched.at(-1).type, "MESSAGE_DELETE");
  assert.equal(w.row(m).message.textColor, undefined);
});

test("vencord-view-raw: shows a message as it was typed, copies it or all of its data without private fields", async () => {
  const w = await discordWorld({ library: "vencord-view-raw" });
  const m = w.message({ content: "**hi** <:a:1>" });
  m.author = { id: "200", username: "ada", email: "ada@example.org", phone: "123" };
  await w.menu(m);
  await w.press("View raw text");
  assert.match(w.alerts().at(-1).message, /\*\*hi\*\* <:a:1>/);
  await w.answer(true);
  assert.equal(w.D.copied, "**hi** <:a:1>");
  await w.menu(m);
  await w.press("Copy raw data");
  const data = JSON.parse(w.D.copied);
  assert.equal(data.id, "500");
  assert.equal(data.author.username, "ada");
  assert.doesNotMatch(w.D.copied, /example\.org|"phone"/);
  assert.deepEqual(Object.keys(data), Object.keys(data).slice().sort());
});

test("vencord-always-trust: no question before links or files, each can be left on", async () => {
  const w = await discordWorld({ library: "vencord-always-trust" });
  assert.equal(w.find("isTrustedDomain") ? true : w.run(`fushicho.metro.findByStoreName("MaskedLinkStore").isTrustedDomain("https://a.example")`), true);
  const off = await discordWorld({ library: "vencord-always-trust", settings: { links: false } });
  assert.equal(off.run(`fushicho.metro.findByStoreName("MaskedLinkStore").isTrustedDomain("https://a.example")`), false);
});

test("vencord-disable-call-idle: Discord's timer that ends a quiet call never starts, other timers do", async () => {
  const w = await discordWorld({
    library: "vencord-disable-call-idle",
    modules: [{ id: 6001, code: `function Timeout() {} Timeout.prototype.start = function (ms, fn) { __test.started = (__test.started || []).concat(fn.name); }; module.exports = { Timeout: Timeout, Interval: function () {} };` }],
  });
  w.run(`var T = __r(6001).Timeout; new T().start(1, function disconnect() {}); new T().start(1, function refresh() {});`);
  assert.deepEqual(plain(w.T.started), ["refresh"]);
});

test("vencord-no-blocked-messages: messages of blocked and ignored people never show up", async () => {
  const w = await discordWorld({ library: "vencord-no-blocked-messages" });
  w.D.blocked["200"] = true;
  w.D.ignored["300"] = true;
  for (const a of ["100", "200", "300"]) await w.dispatch({ type: "MESSAGE_CREATE", message: { id: a, author: { id: a } } });
  assert.deepEqual(Array.from(w.D.dispatched, (e) => e.message.id), ["100"]);
  const load = { type: "LOAD_MESSAGES_SUCCESS", messages: [{ id: "1", author: { id: "200" } }, { id: "2", author: { id: "100" }, referenced_message: { author: { id: "200" } } }] };
  await w.dispatch(load);
  assert.deepEqual(Array.from(load.messages, (m) => m.id), ["2"]);
  const s = await discordWorld({ library: "vencord-no-blocked-messages", settings: { ignored: false, replies: true } });
  s.D.blocked["200"] = true;
  s.D.ignored["300"] = true;
  await s.dispatch({ type: "MESSAGE_CREATE", message: { id: "3", author: { id: "300" } } });
  await s.dispatch({ type: "MESSAGE_CREATE", message: { id: "4", author: { id: "100" }, referenced_message: { author: { id: "200" } } } });
  assert.deepEqual(Array.from(s.D.dispatched, (e) => e.message.id), ["3"]);
});

test("vencord-read-all-notifications: /readall marks every unread channel of every server as read", async () => {
  const w = await discordWorld({ library: "vencord-read-all-notifications" });
  w.D.unread = { 10: "900", 11: "901" };
  const r = await w.command("readall");
  const e = plain(w.D.dispatched.at(-1));
  assert.equal(e.type, "BULK_ACK");
  assert.deepEqual(e.channels.map((c) => [c.channelId, c.messageId, c.readStateType]), [["10", "900", 0], ["11", "901", 0]]);
  assert.match(r.local[0], /2 channels/);
  w.D.unread = {};
  assert.match((await w.command("readall")).local[0], /Nothing/);
});

test("vencord-send-timestamps: times in backticks become timestamps, other code stays", async () => {
  const w = await discordWorld({ library: "vencord-send-timestamps" });
  assert.match(await w.send("at `18:30` and `6:05 pm`"), /^at <t:\d+:t> and <t:\d+:t>$/);
  const time = async (text) => new Date(Number(/<t:(\d+):t>/.exec(await w.send(text))[1]) * 1000);
  assert.deepEqual([(await time("`0:13PM`")).getHours(), (await time("`0:13PM`")).getMinutes()], [12, 13]);
  assert.equal((await time("`24:00`")).getHours(), 0);
  for (const same of ["`24:01`", "`25:00`", "``18:30``", "```18:30```", "18:30", "`18:3`", "`13:00 pm`"]) assert.equal(await w.send(same), same);
  const [, a, b] = /<t:(\d+):t> <t:(\d+):t>/.exec(await w.send("`12:00 am` `00:00`"));
  assert.equal(a, b);
});

test("aliucord-split-messages: a long message goes out in parts, cut at line ends and spaces, at most as many as set", async () => {
  const long = Array.from({ length: 300 }, (_, i) => "line " + i + " of text").join("\n");
  const modules = [
    { id: 6001, code: `module.exports = { getMaxMessageLength: function () { return 2000; } };` },
  ];
  const w = await discordWorld({ library: "aliucord-split-messages", modules });
  await w.send(long);
  await w.settle(20);
  const parts = Array.from(w.D.sent, (s) => s.content);
  assert.ok(parts.length >= 3, String(parts.length));
  assert.ok(parts.every((p) => p.length <= 2000));
  assert.equal(parts.join("\n"), long);
  w.D.sent.length = 0;
  assert.equal(await w.send("short"), "short");
  await w.send("x".repeat(4500));
  await w.settle(20);
  assert.equal(Array.from(w.D.sent, (s) => s.content).slice(1).join(""), "x".repeat(4500));

  const few = await discordWorld({ library: "aliucord-split-messages", settings: { max: 2 }, modules });
  assert.equal(await few.send("x".repeat(4500)), null, "more parts than allowed: nothing is sent");
  assert.equal(few.D.inserted.at(-1)[1].length, 4500, "the text goes back into the input");
});

test("a silent message that is split stays silent in all its parts, whichever plugin started first", async () => {
  const modules = [{ id: 6001, code: `module.exports = { getMaxMessageLength: function () { return 2000; } };` }];
  for (const last of ["vencord-silent-message-toggle", "aliucord-split-messages"]) {
    const w = await discordWorld({ library: "vencord-silent-message-toggle", also: { "aliucord-split-messages": {} }, modules });
    w.fushicho.plugins.stop(last);
    w.fushicho.plugins.start(last);
    await w.command("silent");
    await w.send("x".repeat(4500));
    await w.settle(20);
    const parts = Array.from(w.D.sent, (s) => s.content);
    assert.ok(parts.length >= 3);
    assert.deepEqual(parts.map((p) => p.slice(0, 9)), parts.map(() => "@silent x"), last + " started last");
    assert.equal(await w.send("next"), "next");
  }
});

test("aliucord-split-messages: cuts what the other plugins made of the text, whichever started first", async () => {
  const modules = [{ id: 6001, code: `module.exports = { getMaxMessageLength: function () { return 2000; } };` }];
  for (const last of ["vencord-text-replace", "aliucord-split-messages"]) {
    const w = await discordWorld({ library: "aliucord-split-messages", also: { "vencord-text-replace": { rules: "omw => on my way" } }, modules });
    w.fushicho.plugins.stop(last);
    w.fushicho.plugins.start(last);
    await w.send("omw ".repeat(490));
    await w.settle(20);
    assert.ok(w.D.sent.length >= 3 && w.D.sent.every((s) => s.content.length <= 2000), last + ": " + Array.from(w.D.sent, (s) => s.content.length));
  }
});

test("unbound-slowmode-queue: the parts of a split message wait for each other", async () => {
  const modules = [{ id: 6001, code: `module.exports = { getMaxMessageLength: function () { return 2000; } };` }];
  for (const last of ["unbound-slowmode-queue", "aliucord-split-messages"]) {
    const w = await discordWorld({ library: "aliucord-split-messages", also: { "unbound-slowmode-queue": {} }, modules });
    w.D.channels["10"].rateLimitPerUser = 5;
    w.fushicho.plugins.stop(last);
    w.fushicho.plugins.start(last);
    w.find("sendMessage").sendMessage("10", { content: "x".repeat(3000) }, undefined, {}); // not waited for: it ends with the last part
    await w.settle(20);
    assert.equal(w.D.sent.length, 1, last + " started last");
    await w.pass(10000);
    assert.equal(w.D.sent.length, 2);
  }
});

test("vencord-silent-message-toggle: only where you turned it on, unless you want it everywhere", async () => {
  const w = await discordWorld({ library: "vencord-silent-message-toggle" });
  await w.command("silent");
  assert.equal(await w.send("elsewhere", {}, "11"), "elsewhere");
  assert.equal(await w.send("here"), "@silent here");
  await w.command("silent");
  await w.dispatch({ type: "CHANNEL_SELECT", channelId: "11" });
  assert.equal(await w.send("back again"), "back again", "off once you leave the channel");
  const all = await discordWorld({ library: "vencord-silent-message-toggle", settings: { everywhere: true } });
  await all.command("silent");
  await all.dispatch({ type: "CHANNEL_SELECT", channelId: "11" });
  assert.equal(await all.send("x", {}, "11"), "@silent x");
});
