// Library plugins after Equicord ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "equicord-" + name, settings, ...o });
const answers = (table) => (url) => {
  const hit = Object.keys(table).find((k) => String(url).includes(k));
  return Promise.resolve(hit ? { status: 200, text: () => Promise.resolve(typeof table[hit] === "string" ? table[hit] : JSON.stringify(table[hit])) } : { status: 404, text: () => Promise.resolve("") });
};
const MINUTE = 60000;

test("at-someone: @someone becomes a loaded member of the server, or someone in the DM; code stays", async () => {
  const w = await world("at-someone");
  assert.match(await w.send("hey @someone and `@someone`"), /^hey <@(100|200)> and `@someone`$/);
  assert.match(await w.send("@someone hi", {}, "30"), /^<@(200|300)> hi$/);
  assert.equal(await w.send("nobody here"), "nobody here");
  w.D.members = {};
  assert.equal(await w.send("@someone"), "@someone", "no member is loaded");
});

test("google-that: a search link, plain, as text, or without a preview", async () => {
  assert.deepEqual((await (await world("google-that")).command("googlethat", { input: "cat & dog" })).sent, ["https://www.google.com/search?q=cat%20%26%20dog"]);
  assert.deepEqual((await (await world("google-that", { hyperlink: true, embed: false, engine: "DuckDuckGo" })).command("googlethat", { input: "cat" })).sent, ["[cat](<https://duckduckgo.com/?q=cat>)"]);
  assert.deepEqual((await (await world("google-that", { embed: false, custom: "https://search.example/?s=" })).command("googlethat", { input: "cat" })).sent, ["<https://search.example/?s=cat>"]);
});

test("signature: goes under what you send until /signature turns it off", async () => {
  const w = await world("signature", { name: "Ada", header: "-#" });
  assert.equal(await w.send("hello"), "hello\n-# Ada");
  assert.equal(await w.send(""), "", "a message with only a file gets none");
  assert.match((await w.command("signature")).local[0], /off/);
  assert.equal(await w.send("hello"), "hello");
  assert.match((await w.command("signature")).local[0], /on/);
  assert.equal(await (await world("signature", { header: "" })).send("a"), "a\na chronic discord user");
  assert.equal(await w.send("x".repeat(1998)), "x".repeat(1998), "it doesn't fit under the limit");
});

test("talk-in-reverse: /reverse turns it on and off; mentions, emojis and links still work", async () => {
  const w = await world("talk-in-reverse");
  assert.equal(await w.send("abc"), "abc");
  assert.match((await w.command("reverse")).local[0], /on/i);
  assert.equal(await w.send("abc 👍🏽 <@200> https://a.example/b?c"), "https://a.example/b?c <@200> 👍🏽 cba");
  await w.command("reverse");
  assert.equal(await w.send("abc"), "abc");
});

test("write-upper-case: each sentence starts with a capital, but not the words you list, links or code", async () => {
  const w = await world("write-upper-case");
  assert.equal(await w.send("hello. how are you?  fine! (\"yes.\") no"), "Hello. How are you?  Fine! (\"yes.\") No");
  assert.equal(await w.send("https://a.example is it. ok then. element"), "https://a.example is it. ok then. Element");
  assert.equal(await w.send("see `a. b` now. éa"), "See `a. b` now. Éa");
  assert.equal(await (await world("write-upper-case", { blocked: "iPhone" })).send("iphone. http"), "iphone. Http");
});

test("polish-wording: apostrophes by default; the rest when you ask for it", async () => {
  assert.equal(await (await world("polish-wording")).send("i dont think ITS CANT `dont`"), "i don't think ITS CAN'T `dont`");
  const all = await world("polish-wording", { capitals: true, periods: true, blocked: "ebay" });
  assert.equal(await all.send("im here. ebay is fine... and i know\nsee https://a.example"), "I'm here. ebay is fine... and I know.\nSee https://a.example");
  assert.equal(await all.send("e.g. this, wait... what? yes\n\nMr. bean"), "E.g. this, wait... what? Yes.\n\nMr. bean.");
  assert.equal(await (await world("polish-wording", { expand: true })).send("Dont, they're"), "Do not, they are");
  assert.equal(await (await world("polish-wording", { periods: true, frequency: 0 })).send("hello"), "hello");
});

test("ingtoninator: one word gets -ington, and only once", async () => {
  const w = await world("ingtoninator");
  assert.equal(await w.send("cat"), "catington");
  assert.equal(await w.send("CAT"), "CATINGTON");
  assert.equal(await w.send("running"), "runnington");
  assert.equal(await w.send("washington https://discord.example/cat a me"), "washington https://discord.example/cat a me");
  await w.command("ingtoninator");
  assert.equal(await w.send("cat"), "cat");
});

test("more-commands: choices, dice, coins, numbers, text and pictures", async () => {
  const w = await world("more-commands", {}, { fetch: answers({ "thecatapi.com": [{ url: "https://cdn.example/cat.jpg" }] }) });
  const say = async (name, args) => (await w.command(name, args)).sent[0];
  assert.match(await say("choose", { choices: "tea, milk ,," }), /^I choose: (tea|milk)$/);
  assert.match(await say("rolldice", { sides: 6 }), /^You rolled a [1-6]!$/);
  assert.match(await say("flipcoin"), /^The coin landed on: (Heads|Tails)$/);
  assert.match(await say("ask", { question: "Rain?" }), /^Rain\? - /);
  assert.match(await say("randomnumber", { min: 4, max: 3 }), /^Random number between 3 and 4: [34]$/);
  assert.equal(await say("transform", { text: "aB", to: "UPPER CASE" }), "AB");
  assert.equal(await say("transform", { text: "aB👍", to: "the same", repeat: 2, reverse: true }), "👍Ba👍Ba");
  assert.equal(await say("transform", { text: "\uFB01", to: "the same", normalize: "NFKC" }), "fi");
  assert.ok((await say("transform", { text: "abc", to: "the same", repeat: 1e9 })).length <= 2000);
  assert.equal((await w.command("wordcount", { message: "a b  c" })).local[0], "The message contains 3 words.");
  assert.equal(await say("slap", { victim: "<@200>" }), "<@100> slaps <@200> around a bit with a large trout");
  assert.equal(await say("lenny", { message: "ok" }), "ok ( \u0361\u00b0 \u035c\u0296 \u0361\u00b0)");
  assert.equal((await w.command("echo", { message: "psst" })).local[0], "psst");
  assert.equal(await say("randomanimal", { animal: "cat" }), "https://cdn.example/cat.jpg");
  assert.match((await w.command("randomanimal", { animal: "dog" })).local[0], /no picture/i);
});

test("more-commands: /countdown counts where only you see it, and stops with the plugin", async () => {
  const w = await world("more-commands");
  await w.command("countdown", { from: 2 });
  await w.pass(5000);
  assert.deepEqual(plain(w.D.local.map((s) => s.content)), ["Starting countdown from 2...", "2...", "1...", "\u{1F389} Go! \u{1F389}"]);
  assert.deepEqual(w.D.sent.length, 0);
  assert.match((await w.command("countdown", { from: 11 })).local[0], /1 and 10/);
  await w.command("countdown", { from: 5 });
  const before = w.D.local.length;
  w.stop();
  await w.pass(8000);
  assert.equal(w.D.local.length, before);
});

test("repeat-messages: sends it again with its files and stickers and without pinging, also as a reply", async () => {
  const w = await world("repeat-messages");
  const m = w.message({ id: "510", content: "hi <@100>", attachments: [{ id: "1", filename: "a.png", url: "https://cdn.example/a.png" }], stickerItems: [{ id: "7" }] });
  await w.menu(m);
  await w.press("Repeat");
  let s = plain(w.D.sent.at(-1));
  assert.equal(s.content, "hi <@100>\nAttachments:\n - a.png (https://cdn.example/a.png)");
  assert.deepEqual(s.options.allowedMentions, { parse: [], replied_user: false });
  assert.deepEqual(s.options.stickerIds, ["7"]);
  assert.equal(s.options.messageReference, undefined);
  await w.press("Repeat and reply");
  s = plain(w.D.sent.at(-1));
  assert.deepEqual(s.options.messageReference, { channel_id: "10", message_id: "510" });
  const own = await world("repeat-messages", { reply: false });
  assert.deepEqual(Object.keys(await own.menu({ content: "x" })), ["Repeat"]);
});

test("copy-user-mention: from a message's menu", async () => {
  const w = await world("copy-user-mention");
  await w.menu({ content: "x" });
  await w.press("Copy user mention");
  assert.equal(w.D.copied, "<@200>");
});

test("decode-base64: only where something can be read; shows it and copies it", async () => {
  const w = await world("decode-base64");
  await w.menu({ content: "look: aGVsbG8gd29ybGQ= and w7xiZXI=" });
  await w.press("Decode Base64");
  assert.match(w.alerts().at(-1).message, /hello world\n+über/);
  await w.answer(true);
  assert.equal(w.D.copied, "hello world\nüber");
  for (const no of ["just some plain words here", "https://a.example/path+to/thing", "12345678", ""]) assert.deepEqual(Object.keys(await w.menu(w.message({ id: "502", content: no }))), [], no);
});

test("draft-navigator: /drafts lists what you haven't sent, newest first, with links, and can search", async () => {
  const w = await world("draft-navigator", {}, { setup: `__r(5016).getState = function () { return { "100": {
    "10": { 0: { draft: "old text", timestamp: 1 } }, "20": { 0: { draft: "to Ada", timestamp: 9 }, 1: { draft: "thread", timestamp: 2 } }, "11": { 0: { draft: "  ", timestamp: 5 } }, "99": { 0: { draft: "gone", timestamp: 3 } } } }; };` });
  const all = (await w.command("drafts")).local[0];
  assert.ok(all.indexOf("to Ada") < all.indexOf("gone") && all.indexOf("gone") < all.indexOf("old text"), all);
  assert.match(all, /<#10>.*Home/);
  assert.match(all, /Ada/);
  assert.match(all, /https:\/\/discord\.com\/channels\/@me\/20/);
  assert.match(all, /3 unsent/);
  const some = (await w.command("drafts", { search: "OLD" })).local[0];
  assert.ok(/old text/.test(some) && !/to Ada/.test(some), some);
  assert.match((await w.command("drafts", { search: "zzz" })).local[0], /No draft/);
});

test("export-messages: one message as text, with its files and embeds", async () => {
  const w = await world("export-messages");
  w.T.shared = [];
  await w.menu({ content: "hello", attachments: [{ id: "1", filename: "a.png", url: "https://cdn.example/a.png" }], embeds: [{ rawTitle: "T", rawDescription: "D", url: "https://e.example" }] });
  await w.press("Export message");
  const text = w.alerts().length ? w.alerts().at(-1).message : w.D.copied || plain(w.T.shared).map((s) => s.message).join("");
  assert.match(text, /^\[2024-03-05 \d\d:\d\d:09\] ada: hello\n {2}Attachments:\n {4}- a\.png \(https:\/\/cdn\.example\/a\.png\)\n {2}Embeds:\n {4}Title: T\n {4}Description: D\n {4}URL: https:\/\/e\.example$/);
});

test("scheduled-messages: goes out when it's time, can be listed and taken back, and waits through a restart", async () => {
  const w = await world("scheduled-messages");
  assert.match((await w.command("schedule", { message: "later!", when: "2m" })).local[0], /<t:\d+:R>/);
  await w.command("schedule", { message: "never", when: "1h 30m" });
  assert.equal(w.D.sent.length, 0);
  assert.match((await w.command("scheduled")).local[0], /1\..*later!\n+.*2\..*never/s);
  assert.match((await w.command("unschedule", { number: 2 })).local[0], /never/);
  await w.wait(MINUTE);
  assert.equal(w.D.sent.length, 0);
  await w.wait(2 * MINUTE);
  assert.deepEqual(plain(w.D.sent.map((s) => [s.channelId, s.content])), [["10", "later!"]]);
  assert.match((await w.command("scheduled")).local[0], /nothing/i);
  for (const when of ["soon", "0m", "25:00", "5"]) assert.match((await w.command("schedule", { message: "x", when })).local[0], /10m/, when);
  assert.match((await w.command("schedule", { message: "x", when: "18:30" })).local[0], /<t:\d+/);
  await w.command("schedule", { message: "missed", when: "1m" }, "20");
  w.stop();
  await w.wait(5 * MINUTE);
  assert.equal(w.D.sent.length, 1);
  w.fushicho.plugins.start("equicord-scheduled-messages");
  await w.wait(MINUTE);
  assert.deepEqual([w.D.sent.at(-1).channelId, w.D.sent.at(-1).content], ["20", "missed"]);
});

test("scheduled-messages: what Discord refuses stays on the list, and many at once go out slowly", async () => {
  const w = await world("scheduled-messages");
  for (let i = 1; i <= 5; i++) await w.command("schedule", { message: "m" + i, when: "1m" });
  await w.wait(65000);
  assert.deepEqual(plain(w.D.sent.map((s) => s.content)), ["m1", "m2", "m3"]);
  await w.wait(MINUTE);
  assert.deepEqual(plain(w.D.sent.map((s) => s.content)), ["m1", "m2", "m3", "m4", "m5"]);
  await w.command("schedule", { message: "no", when: "1m" });
  w.find("sendMessage").sendMessage = w.run("(function () { return Promise.reject(new Error('refused')); })");
  await w.wait(2 * MINUTE);
  assert.match((await w.command("scheduled")).local[0], /no/);
  assert.match(w.toasts().at(-1), /couldn't/i);
});

test("custom-user-colors: a colour for a person's name, everywhere or only in DMs", async () => {
  const w = await world("custom-user-colors");
  w.message({ id: "500", content: "hi" });
  const chat = w.openChat();
  assert.match((await w.command("usercolor", { user: "200", color: "#00ff00" })).local[0], /Ada/);
  await w.draw();
  assert.equal(chat.rows["500"].message.usernameColor >>> 0, 0xff00ff00);
  assert.match((await w.command("usercolor", { user: "200", color: "green" })).local[0], /#/);
  await w.command("usercolor", { user: "200" });
  await w.draw();
  assert.equal(chat.rows["500"].message.usernameColor, -1);
  const dms = await world("custom-user-colors", { colors: { 200: "#00ff00" }, servers: false });
  assert.equal(dms.row({ content: "x" }).message.usernameColor, -1);
  assert.equal(dms.row(dms.message({ id: "7", channel_id: "20", content: "x" })).message.usernameColor >>> 0, 0xff00ff00);
});

test("friendship-ranks: how long you have been friends, in chat and with /friendship", async () => {
  const w = await world("friendship-ranks", { chat: true });
  assert.match(w.row({ content: "x" }).message.tagText, /Star|Royal|Besties/);
  w.D.friends["200"] = new Date(Date.now() - 40 * 86400000).toISOString();
  assert.match(w.row(w.message({ id: "2", content: "x" })).message.tagText, /Blooming/);
  assert.match((await w.command("friendship", { user: "200" })).local[0], /Blooming.*\n.*50 days to Burning/s);
  assert.match((await w.command("friendship", { user: "300" })).local[0], /not friends/);
  assert.equal(w.row(w.message({ id: "3", author: "300", content: "x" })).message.tagText, "APP");
});

test("ghosted: DMs whose last message waits for your answer", async () => {
  const w = await world("ghosted");
  w.message({ id: "1000", channel_id: "20", content: "are you there?" });
  w.message({ id: "1001", channel_id: "30", author: "100", content: "me last" });
  let list = (await w.command("ghosted")).local[0];
  assert.match(list, /Ada/);
  assert.match(list, /are you there\?/);
  assert.match(list, /https:\/\/discord\.com\/channels\/@me\/20/);
  assert.ok(!/Friends/.test(list), list);
  await w.command("unghost", { user: "200" });
  assert.match((await w.command("ghosted")).local[0], /nobody/i);
  w.message({ id: "1002", channel_id: "20", content: "hello??" });
  assert.match((await w.command("ghosted")).local[0], /hello\?\?/, "a new message counts again");
  const far = await world("ghosted");
  far.D.unread["20"] = String(BigInt(Date.now() - 1420070400000 - 86400000) << 22n);
  far.D.http = (verb, o) => ({ ok: true, body: o.url === "/channels/20/messages" ? [{ id: far.D.unread["20"], author: { id: "200" }, content: "not loaded yet" }] : [] });
  assert.match((await far.command("ghosted")).local[0], /not loaded yet/);
  const none = await world("ghosted", { exempt: "20" });
  none.message({ id: "1000", channel_id: "20", content: "?" });
  assert.match((await none.command("ghosted")).local[0], /nobody/i);
});

test("invite-defaults: new invites get your defaults; what you pick yourself stays", async () => {
  const w = await world("invite-defaults", { age: 3600, uses: 5, temporary: true });
  const url = "/channels/10/invites";
  const ask = async (body, to = url) => { await w.request("post", { url: to, body }); return plain(w.D.calls.filter((c) => c[0] === "http.post").at(-1)[1].body); };
  // The sheet opens: Discord asks for an invite at once.
  await w.dispatch({ type: "CREATE_INVITE_MODAL_INIT" });
  await w.dispatch({ type: "CREATE_INVITE_MODAL_GENERATE_INVITE" });
  assert.deepEqual(await ask({ max_age: 604800, max_uses: 0, target_type: null, temporary: false }), { max_age: 3600, max_uses: 5, target_type: null, temporary: true });
  // The user sets it as they like, also like Discord's own defaults.
  await w.dispatch({ type: "CREATE_INVITE_MODAL_UPDATE_SETTINGS", settings: { maxAge: 604800 } });
  await w.dispatch({ type: "CREATE_INVITE_MODAL_GENERATE_INVITE" });
  assert.deepEqual(await ask({ max_age: 604800, max_uses: 0, temporary: false }), { max_age: 604800, max_uses: 0, temporary: false });
  assert.equal((await ask({ max_age: 604800, max_uses: 0, temporary: false })).max_age, 3600, "only that one");
  await w.dispatch({ type: "CREATE_INVITE_MODAL_UPDATE_SETTINGS", settings: { maxAge: 0 } });
  await w.dispatch({ type: "CREATE_INVITE_MODAL_CLOSE" });
  assert.equal((await ask({ max_age: 604800, max_uses: 0, temporary: false })).max_age, 3600, "they left without making one");
  assert.equal((await ask({ max_age: 86400, target_type: 2, target_application_id: "5" })).max_age, 86400, "an invite to an activity");
  assert.deepEqual(await ask({ content: "x" }, "/channels/10/messages"), { content: "x" });
});

test("last-active: jumps to someone's last message in the channel", async () => {
  const asked = [];
  const w = await world("last-active");
  w.D.http = (verb, o) => { asked.push(plain(o)); return { ok: true, status: 200, body: { messages: o.query.author_id === "200" ? [[{ id: "777", author: { id: "200" } }]] : [] } }; };
  await w.menu({ content: "x" });
  await w.press("Jump to their last message");
  assert.equal(asked[0].url, "/guilds/1/messages/search");
  assert.deepEqual([asked[0].query.author_id, asked[0].query.channel_id, asked[0].query.sort_order], ["200", "10", "desc"]);
  assert.ok(w.D.calls.some((c) => c[0] === "jumpToMessage" && c[1].messageId === "777"));
  await w.command("lastmessage", {}, "20");
  assert.equal(asked[1].url, "/channels/20/messages/search");
  assert.equal(asked[1].query.author_id, "100");
  assert.match(w.toasts().at(-1), /find/);
});

test("markdown-tables: a table is lined up; the text around it and other lines with bars stay", async () => {
  const w = await world("markdown-tables");
  const content = "before\n| Name | Age |\n|:---|---:|\n| Ada | 36 |\n| B | 7 |\nafter";
  const row = w.row({ content });
  assert.deepEqual(plain(row.message.content), [
    { type: "text", content: "before\n" },
    { type: "codeBlock", lang: "", content: "Name │ Age\n─────┼────\nAda  │  36\nB    │   7" },
    { type: "text", content: "after" },
  ]);
  assert.equal(w.row({ content: "| a | b | c |\n| 1 | 2 |x | " }).message.content[0].content, "a │ b │ c\n1 │ 2 │ x");
  for (const no of ["a | b\nc | d", "| a |", "||spoiler||", "| a | b |\n| c | d |", "a|b\n-|"]) assert.equal(textOf(w.row({ content: no }).message.content), no, no);
  const code = [{ type: "codeBlock", lang: "", content: "|a|b|\n|-|-|" }];
  assert.deepEqual(plain(w.row(w.message({ id: "8", nodes: code })).message.content), code);
  const formatted = w.message({ id: "9", content: "| **a** | b |\n|---|---|\n| <@200> | 2 |", nodes: [{ type: "text", content: "| " }, { type: "strong", content: [{ type: "text", content: "a" }] }, { type: "text", content: " | b |\n|---|---|\n| " }, { type: "mention", userId: "200", content: [{ type: "text", content: "@Ada" }] }, { type: "text", content: " | 2 |" }] });
  assert.equal(w.row(formatted).message.content[0].content, "a    │ b\n─────┼──\n@Ada │ 2");
});

const ME = "100";
const incoming = (w, m, more) => w.dispatch(w.run("(function (o) { return JSON.parse(o); })")(JSON.stringify({ type: "MESSAGE_CREATE", channelId: m.channel_id || "10", guildId: "1", message: { id: "900", type: 0, channel_id: "10", content: "", author: { id: "200", username: "ada" }, mentions: [], mention_roles: [], attachments: [], embeds: [], ...m }, ...more })));
const seen = (w) => plain(w.D.dispatched).filter((e) => e.type === "MESSAGE_CREATE");
const voice = (w, ...states) => {
  w.D.voice = w.D.voice || {};
  for (const s of states) {
    if (s.channelId) w.D.voice[s.userId] = { ...w.D.voice[s.userId], ...s };
    else delete w.D.voice[s.userId];
    if (s.userId === ME) w.D.voiceChannelId = s.channelId;
  }
  return w.dispatch(w.run("(function (o) { return JSON.parse(o); })")(JSON.stringify({ type: "VOICE_STATE_UPDATES", voiceStates: states })));
};
const inVoice = async (w) => { w.D.channels["40"] = { id: "40", type: 2, guild_id: "1", name: "Lounge" }; w.D.channels["41"] = { id: "41", type: 2, guild_id: "1", name: "Games" }; };

test("message-notifier: a note when someone you chose writes elsewhere; tapping isn't needed for the text", async () => {
  const w = await world("message-notifier", { users: "200" });
  await incoming(w, { channel_id: "11", content: "hi there" });
  assert.match(w.toasts().at(-1), /^Ada wrote in Home #off-topic: hi there/);
  await incoming(w, { channel_id: "10" });
  await incoming(w, { channel_id: "11", author: { id: "300", username: "bob" } });
  await incoming(w, { channel_id: "11", type: 7 });
  assert.equal(w.toasts().length, 1);
  await w.menu({ content: "x" });
  await w.press("Stop telling me when they write");
  await incoming(w, { channel_id: "11" });
  assert.equal(w.toasts().filter((t) => /wrote/.test(t)).length, 1);
});

test("message-fetch-timer: how long a channel's messages took", async () => {
  const w = await world("message-fetch-timer", { toast: true });
  await w.dispatch({ type: "CHANNEL_SELECT", channelId: "11" });
  await w.wait(1000);
  await w.dispatch({ type: "LOAD_MESSAGES_SUCCESS", channelId: "11", messages: [] });
  assert.match(w.toasts().at(-1), /^Loaded in 1[0-9]{3} ms$/);
  assert.match((await w.command("fetchtime", {}, "11")).local[0], /1[0-9]{3} ms/);
  assert.match((await w.command("fetchtime", {}, "10")).local[0], /not/i);
});

test("block-keywords: messages with your words don't come in, as text or in an embed", async () => {
  const w = await world("block-keywords", { words: "spoiler, c++" });
  await incoming(w, { content: "a SPOILER here" });
  await incoming(w, { content: "x", embeds: [{ title: "Spoiler", description: "" }] });
  assert.equal(seen(w).length, 0);
  await incoming(w, { content: "spoilers are another word" });
  await incoming(w, { content: "spoiler", author: { id: ME } });
  assert.equal(seen(w).length, 2);
  const r = await world("block-keywords", { words: "^gm{2,3}[,!]?$, (", regex: true, caseSensitive: true });
  await incoming(r, { content: "gmm!" });
  await incoming(r, { content: "GMM" });
  assert.deepEqual(seen(r).map((e) => e.message.content), ["GMM"]);
});

test("content-warning: a message with one of your words is covered, its pictures too", async () => {
  const w = await world("content-warning", { words: "spider\nweb site" });
  const row = w.row({ content: "a Spider!", attachments: [{ id: "1", filename: "a.png", url: "https://cdn.example/a.png" }] }).message;
  assert.equal(row.content[0].type, "spoiler");
  assert.equal(textOf(row.content), "a Spider!");
  assert.ok(row.attachments[0].spoiler);
  assert.notEqual(w.row({ content: "nothing" }).message.content[0].type, "spoiler");
  await w.menu({ content: "a spider" });
  await w.press("Show it");
  assert.notEqual(w.row({ content: "a spider" }).message.content[0].type, "spoiler");
});

test("silence-users: their mentions don't count; the message still comes", async () => {
  const w = await world("silence-users", { users: "200" });
  await incoming(w, { content: "<@100> @everyone", mentions: [{ id: ME }], mention_everyone: true, mention_roles: ["77"] });
  const m = seen(w)[0].message;
  assert.deepEqual([m.mentions, m.mention_everyone, m.mention_roles, m.content], [[], false, [], "<@100> @everyone"]);
  await incoming(w, { author: { id: "300" }, mentions: [{ id: ME }] });
  assert.equal(seen(w)[1].message.mentions.length, 1);
});

test("sticker-blocker: a blocked sticker is a line of text, until you allow it again", async () => {
  const w = await world("sticker-blocker");
  const m = w.message({ id: "500", content: "", stickerItems: [{ id: "7", name: "Wave", format_type: 1 }] });
  const row = (x) => { const r = w.row(x); r.message.stickers = r.message.stickers || []; return r.message; };
  await w.menu(m);
  await w.press("Block sticker");
  assert.match(w.rowText(m), /Blocked sticker: Wave/);
  assert.deepEqual(plain(row(m).stickers), []);
  await w.menu(m);
  await w.press("Allow sticker");
  assert.equal(w.rowText(m), "");
  assert.deepEqual(Object.keys(await w.menu({ content: "x" })), []);
});

test("reply-ping-control: answers to you always ping, never, or by person", async () => {
  const reply = { message_reference: { channel_id: "10", message_id: "500" }, referenced_message: { id: "500", author: { id: ME } }, type: 19 };
  const pinged = async (settings, m) => { const w = await world("reply-ping-control", settings); w.message({ id: "500", author: ME }); await incoming(w, { ...reply, ...m }); return seen(w)[0].message.mentions.some((x) => x.id === ME); };
  assert.equal(await pinged({ mode: "Always" }, {}), true);
  assert.equal(await pinged({ mode: "Never" }, { mentions: [{ id: ME }] }), false);
  assert.equal(await pinged({ mode: "As they send it" }, { mentions: [{ id: ME }] }), true);
  assert.equal(await pinged({ mode: "Never", always: "200" }, {}), true);
  assert.equal(await pinged({ mode: "Always", never: "200" }, { mentions: [{ id: ME }] }), false);
  assert.equal(await pinged({ mode: "Never" }, { mentions: [{ id: ME }], referenced_message: { id: "501", author: { id: "300" } }, message_reference: { channel_id: "10", message_id: "501" } }), true, "an answer to someone else that mentions you");
});

test("voice-channel-log: who came, went, turned the camera on, for the channel you're in", async () => {
  const w = await world("voice-channel-log");
  await inVoice(w);
  await voice(w, { userId: ME, channelId: "40" });
  await voice(w, { userId: "200", channelId: "40" });
  await voice(w, { userId: "200", channelId: "40", oldChannelId: "40", selfVideo: true });
  await voice(w, { userId: "200", channelId: "40", oldChannelId: "40", selfVideo: true, mute: true });
  await voice(w, { userId: "200", channelId: "41", oldChannelId: "40" });
  await voice(w, { userId: "300", channelId: "41" });
  const log = (await w.command("voicelog")).local[0];
  assert.match(log, /Lounge/);
  assert.deepEqual(log.split("\n").slice(1).map((l) => l.replace(/^.*?\*\*/, "").replace("**", "")), ["Me joined", "Ada joined", "Ada turned on the camera", "Ada was muted by the server", "Ada moved to Games"]);
  await w.command("voicelog", { clear: true });
  assert.match((await w.command("voicelog")).local[0], /nothing/i);
});

test("voice-join-messages: a line in a friend's DM when they join a voice channel you can see", async () => {
  const w = await world("voice-join-messages");
  await inVoice(w);
  w.D.voice = { "300": { userId: "300", channelId: "40" } };
  await voice(w, { userId: "200", channelId: "40" });
  let said = seen(w);
  assert.deepEqual([said.length, said[0].channelId, said[0].message.author.id, said[0].message.flags & 64], [1, "20", "200", 64]);
  assert.match(said[0].message.content, /^Joined voice channel <#40> with <@300>$/);
  await voice(w, { userId: "200", channelId: "41", oldChannelId: "40" });
  await voice(w, { userId: "300", channelId: "41" });
  assert.equal(seen(w).length, 1, "moving, and people who are no friends");
  const quiet = await world("voice-join-messages", { ignored: "200" });
  await inVoice(quiet);
  await voice(quiet, { userId: "200", channelId: "40" });
  assert.equal(seen(quiet).length, 0);
});

test("voice-rejoin: back into the call after a restart, if it isn't too long ago and someone is there", async () => {
  const joins = (w) => plain(w.D.calls.filter((c) => c[0] === "selectVoiceChannel")).map((c) => c[1]);
  const run = async (settings, away, others) => {
    const w = await world("voice-rejoin", settings);
    await inVoice(w);
    await voice(w, { userId: ME, channelId: "40", guildId: "1" });
    w.stop();
    w.D.voice = others ? { "200": { userId: "200", channelId: "40" } } : {};
    w.D.voiceChannelId = null;
    await w.wait(away);
    w.fushicho.plugins.start("equicord-voice-rejoin");
    await w.dispatch({ type: "CONNECTION_OPEN" });
    await w.wait(4000);
    return joins(w);
  };
  assert.deepEqual(await run({}, 5000, true), ["40"]);
  assert.deepEqual(await run({}, 90000, true), [], "too long ago");
  assert.deepEqual(await run({}, 5000, false), [], "nobody is there");
  assert.deepEqual(await run({ empty: true }, 5000, false), ["40"]);
  const left = await world("voice-rejoin");
  await inVoice(left);
  await voice(left, { userId: ME, channelId: "40" });
  await voice(left, { userId: ME, channelId: null });
  await left.dispatch({ type: "CONNECTION_OPEN" });
  await left.wait(4000);
  assert.deepEqual(joins(left), []);
});

test("voice-stats: how long you were in calls with someone, kept over a restart", async () => {
  const w = await world("voice-stats");
  await inVoice(w);
  w.D.voice = { "200": { userId: "200", channelId: "40" } };
  await voice(w, { userId: ME, channelId: "40" });
  await w.wait(90000);
  await voice(w, { userId: "200", channelId: null, oldChannelId: "40" });
  await w.wait(60000);
  assert.match((await w.command("voicetime", { user: "200" })).local[0], /1m 3\ds|1m 29s/);
  w.stop();
  w.fushicho.plugins.start("equicord-voice-stats");
  assert.match((await w.command("voicetime", {})).local[0], /1\. Ada.*1m/);
  assert.match((await w.command("voicetime", { user: "300" })).local[0], /not/);
});

test("random-voice: joins a channel that fits, or says there is none", async () => {
  const w = await world("random-voice", { people: 1 });
  await inVoice(w);
  w.D.vocal = [w.D.channels["40"], w.D.channels["41"], { id: "42", type: 13, guild_id: "1", name: "Stage" }];
  w.D.voice = { "200": { userId: "200", channelId: "41" }, "300": { userId: "300", channelId: "42" } };
  await w.command("randomvoice");
  const joins = () => plain(w.D.calls.filter((c) => c[0] === "selectVoiceChannel")).map((c) => c[1]);
  assert.deepEqual(joins(), ["41"]);
  w.D.channels["41"].userLimit = 1;
  assert.match((await w.command("randomvoice")).local[0], /no voice channel/i);
  assert.equal(joins().length, 1);
});

test("i-remember-you: people you answered or mentioned, by server", async () => {
  const w = await world("i-remember-you");
  w.message({ id: "500" });
  await w.send("hello <@300> and <@200>");
  await w.send("yes", { messageReference: { channel_id: "20", message_id: "500" } }, "20");
  const all = (await w.command("remembered")).local[0];
  assert.match(all, /\*\*Home\*\*[\s\S]*ada[\s\S]*`200`/);
  assert.match(all, /\*\*Direct messages\*\*/);
  assert.ok(!/bob/.test(all), "bots aren't kept");
  assert.match((await w.command("remembered", { search: "zz" })).local[0], /Nobody/);
});

test("pin-icon: a pin on pinned messages", async () => {
  const w = await world("pin-icon");
  assert.match(w.row({ content: "x", pinned: true }).message.edited, /📌/);
  assert.equal(w.row(w.message({ id: "2", content: "x" })).message.edited, w.row(w.message({ id: "3", content: "x" })).message.edited);
});

const STATUS = { modules: [{ id: 6011, code: `var now = "online"; module.exports = { StatusSetting: { getSetting: function () { return now; }, updateSetting: function (v) { now = v; __test.discord.status = v; } }, CustomStatusSetting: {} };` }] };
test("status-while-active: another status while you're in a call, then the old one", async () => {
  const w = await world("status-while-active", {}, STATUS);
  await inVoice(w);
  await voice(w, { userId: ME, channelId: "40" });
  assert.equal(w.D.status, "dnd");
  await voice(w, { userId: "200", channelId: "40" });
  await voice(w, { userId: ME, channelId: null });
  assert.equal(w.D.status, "online");
  await voice(w, { userId: ME, channelId: "40" });
  w.stop();
  assert.equal(w.D.status, "online", "also when it's turned off in a call");
});

test("hop-on: opens your link when someone says the words in the open channel, not again and again", async () => {
  const w = await world("hop-on", { url: "https://play.example/" });
  const opened = () => (w.T.opened || []).length;
  await incoming(w, { content: "Hop on FN!!" });
  await incoming(w, { content: "hop on fortnite" });
  assert.equal(opened(), 1);
  const no = await world("hop-on", {});
  await incoming(no, { content: "hop on fn", channel_id: "11" });
  await incoming(no, { content: "hop on fn" }, { optimistic: true });
  await incoming(no, { content: "hop on" });
  assert.equal((no.T.opened || []).length, 0);
});

test("rich-magnet-links: the file's name in place of the long link", async () => {
  const w = await world("rich-magnet-links");
  const link = "magnet:?xt=urn:btih:abc&dn=Big+Buck%20Bunny&tr=udp";
  const nodes = plain(w.row({ content: "get " + link + " now" }).message.content);
  assert.deepEqual(nodes, [{ type: "text", content: "get " }, { type: "link", target: link, content: [{ type: "text", content: "🧲 Big Buck Bunny" }] }, { type: "text", content: " now" }]);
  assert.match(textOf(w.row(w.message({ id: "3", content: "magnet:?xt=urn%" })).message.content), /unknown file/);
  await w.menu({ content: "get " + link });
  await w.press("Copy magnet link");
  assert.equal(w.D.copied, link);
});

test("ignore-calls: for now or for good, from a message in the DM", async () => {
  const w = await world("ignore-calls");
  const ring = async () => { await w.dispatch({ type: "CALL_CREATE", channelId: "20", ringing: [ME, "200"] }); return plain(w.D.dispatched.at(-1).ringing); };
  assert.deepEqual(await ring(), [ME, "200"]);
  const m = w.message({ id: "600", channel_id: "20" });
  await w.menu(m);
  await w.press("Ignore calls for now");
  assert.deepEqual(await ring(), ["200"]);
  await w.menu(m);
  await w.press("Stop ignoring calls");
  await w.menu(m);
  await w.press("Always ignore calls");
  assert.deepEqual(await ring(), ["200"]);
  assert.deepEqual(Object.keys(await w.menu({ content: "in a server" })), []);
});

test("friend-tags: your own tags for people, and a list of everyone with one", async () => {
  const w = await world("friend-tags");
  assert.match((await w.command("friendtag", { tag: "School", user: "200" })).local[0], /Ada/);
  await w.command("friendtag", { tag: "Games", user: "200" });
  await w.command("friendtag", { tag: "games", user: "300" });
  assert.match((await w.command("friendtags")).local[0], /\*\*School\*\*: Ada\n\*\*Games\*\*: Ada, bob/);
  assert.match((await w.command("friendtags", { search: "&school" })).local[0], /Ada.*@me\/20/s);
  await w.command("friendtag", { tag: "school", user: "200" });
  assert.ok(!/School/.test((await w.command("friendtags")).local[0]), "a second time takes it away");
});

test("husk: reacts with your emoji, the server's own of that name first", async () => {
  const modules = [{ id: 6010, code: `var D = __test.discord; module.exports = { addReaction: function (c, m, e) { (D.reacted = D.reacted || []).push([c, m, e.id, e.name]); return Promise.resolve(); }, removeReaction: function () {} };` },
    { id: 6012, code: `function E() {} E.prototype.getName = function () { return "EmojiStore"; }; E.prototype.getGuildEmoji = function (g) { return g === "1" ? [{ id: "55", name: "husk" }] : []; }; module.exports = new E(); module.exports._dispatchToken = "x"; module.exports.addChangeListener = function () {};` }];
  const w = await world("husk", {}, { modules });
  await w.menu({ content: "x" });
  await w.press("Husk");
  assert.deepEqual(plain(w.D.reacted), [["10", "500", "55", "husk"]]);
  await w.menu(w.message({ id: "600", channel_id: "20" }));
  await w.press("Husk");
  assert.deepEqual(plain(w.D.reacted.at(-1)), ["20", "600", "1026532993923293184", "husk"]);
});

test("cancel-friend-request: from the menu of someone you asked", async () => {
  const w = await world("cancel-friend-request", {}, { modules: [{ id: 6013, code: `module.exports = { cancelFriendRequest: function (id) { __test.discord.cancelled = id; return Promise.resolve(); }, addRelationship: function () {} };` }] });
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "2", author: "300" }))), []);
  w.D.relations = { "300": 4 };
  await w.menu(w.message({ id: "2", author: "300" }));
  await w.press("Cancel friend request");
  assert.equal(w.D.cancelled, "300");
});

test("github-repos: the projects of someone who linked GitHub", async () => {
  const w = await world("github-repos", {}, { fetch: answers({ "api.github.com/user/77/repos": [{ name: "small", html_url: "https://github.com/ada/small", stargazers_count: 1, language: null, fork: false }, { name: "engine", html_url: "https://github.com/ada/engine", description: "Counts", stargazers_count: 9, language: "Rust", fork: false }] }) });
  w.D.http = () => ({ ok: true, body: { connected_accounts: [{ type: "steam", id: "1", name: "x" }, { type: "github", id: "77", name: "ada-l" }] } });
  const out = (await w.command("githubrepos", { user: "200" })).local[0];
  assert.match(out, /ada-l/);
  assert.ok(out.indexOf("engine") < out.indexOf("small"), out);
  assert.match(out, /Rust.*9|9.*Rust/);
  w.D.http = () => ({ ok: true, body: { connected_accounts: [] } });
  assert.match((await w.command("githubrepos", { user: "200" })).local[0], /no GitHub/i);
});

test("copy-profile-colors: both colours of a profile", async () => {
  const w = await world("copy-profile-colors");
  w.D.http = () => ({ ok: true, body: { user_profile: { theme_colors: [255, 0xabcdef] }, guild_member_profile: { theme_colors: null } } });
  await w.menu({ content: "x" });
  await w.press("Copy profile colours");
  assert.equal(w.D.copied, "Primary-color #0000ff, Secondary-Color #abcdef");
  w.D.http = () => ({ ok: true, body: { user_profile: {} } });
  await w.press("Copy profile colours");
  assert.match(w.toasts().at(-1), /no/i);
});

test("message-translate: other languages become yours on their own, once per message", async () => {
  let asked = 0;
  const google = (url, o) => { asked++; const text = decodeURIComponent(o.body.slice(2)); const de = /^Hallo/.test(text); return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify([[[de ? "Hello" : text, text]], null, de ? "de" : "en", null, null, null, 0.97])) }); };
  const w = await world("message-translate", {}, { fetch: google });
  const m = w.message({ id: "500", content: "Hallo" });
  const chat = w.openChat();
  w.row(m); w.row(m);
  await w.draw();
  assert.equal(asked, 1);
  assert.match(textOf(chat.rows["500"].message.content), /^Hello/);
  assert.match(textOf(w.row(m).message.content) + w.row(m).message.edited, /translated/);
  assert.equal(w.rowText(w.message({ id: "501", content: "Good day" })), "Good day");
  await w.draw();
  assert.equal(w.rowText(w.D.messages["501"]), "Good day");
  w.row(w.message({ id: "502", author: ME, content: "Hallo" }));
  await w.draw();
  assert.equal(asked, 2, "your own stay");
  const both = await world("message-translate", { show: "The original, the translation below" }, { fetch: google });
  const n = both.message({ id: "500", content: "Hallo" });
  both.row(n);
  await both.draw();
  assert.match(both.rowText(n), /^Hallo\n-# Hello/, "as Discord's small text, so that it formats it");
});

test("show-message-embeds: asks Discord for the preview a link has none of", async () => {
  const w = await world("show-message-embeds");
  w.D.http = (verb, o) => ({ ok: true, body: { embeds: [{ url: "https://a.example/x", title: "X" }], asked: o } });
  const m = w.message({ id: "500", content: "see <https://a.example/x>" });
  await w.menu(m);
  await w.press("Show previews");
  const call = plain(w.D.calls.filter((c) => c[0] === "http.post").at(-1)[1]);
  assert.deepEqual([call.url, call.body], ["/unfurler/embed-urls", { urls: ["https://a.example/x"] }]);
  const update = plain(w.D.dispatched).filter((e) => e.type === "MESSAGE_UPDATE").at(-1);
  assert.equal(update.message.embeds[0].title, "X");
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "501", content: "no link" }))), []);
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "502", content: "https://a.example/x", embeds: [{ url: "https://a.example/x" }] }))), []);
});

test("message-translate: after a failure it rests a minute, then asks again", async () => {
  let asked = 0, down = true;
  const google = () => { asked++; return down ? Promise.reject(new Error("offline")) : Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify([[["Hello", "Hallo"]], null, "de", null, null, null, 0.97])) }); };
  const w = await world("message-translate", {}, { fetch: google });
  const list = ["500", "501", "502", "503"].map((id) => w.message({ id, content: "Hallo " + id }));
  list.forEach((m) => w.row(m));
  await w.wait(1000);
  const before = asked;
  assert.ok(before <= 2, "asked " + before + " times while offline");
  down = false;
  list.forEach((m) => w.row(m));
  await w.wait(1000);
  assert.equal(asked, before, "rests");
  await w.wait(60000);
  list.forEach((m) => w.row(m));
  await w.wait(5000);
  assert.equal(asked, before + 4);
  assert.match(w.rowText(list[3]), /Hello/);
});

test("a call on your computer is not one on this phone: no rejoining, no other status", async () => {
  const w = await world("voice-rejoin");
  await inVoice(w);
  await voice(w, { userId: ME, channelId: "40" });
  await voice(w, { userId: ME, channelId: null });
  w.D.voice = { "200": { userId: "200", channelId: "41" } }; // where this phone isn't
  await w.dispatch({ type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: ME, channelId: "41" }] });
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.wait(4000);
  assert.deepEqual(plain(w.D.calls.filter((c) => c[0] === "selectVoiceChannel")), []);
  const s = await world("status-while-active", {}, STATUS);
  await s.dispatch({ type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: ME, channelId: "41" }] });
  assert.equal(s.D.status, undefined);
});
