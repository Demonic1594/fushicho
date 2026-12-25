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
