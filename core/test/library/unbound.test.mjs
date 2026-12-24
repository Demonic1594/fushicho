// Library plugins after Unbound ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";
import { IDS } from "../helpers/bundle.mjs";
import { collectElements, mount } from "../helpers/harness.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "unbound-" + name, settings, ...o });
const answers = (table) => (url) => {
  const hit = Object.keys(table).find((k) => String(url).includes(k));
  return Promise.resolve(hit ? { status: 200, text: () => Promise.resolve(typeof table[hit] === "string" ? table[hit] : JSON.stringify(table[hit])) } : { status: 404, text: () => Promise.resolve("") });
};

test("text-styles: mocking, upside down, zalgo and small capitals", async () => {
  const w = await world("text-styles");
  const say = async (name, text) => (await w.command(name, { text })).sent[0];
  assert.equal(await say("mock", "hello there"), "hElLo ThErE");
  assert.equal(await say("upside", "Hi!"), "\u00A1\u0131H");
  assert.equal(await say("smallcaps", "Abc"), "\u1D00\u0299\u1D04");
  const z = await say("zalgo", "abc");
  assert.equal(z.replace(/[\u0300-\u036f]/g, ""), "abc");
  assert.ok(z.length > 6);
  assert.ok((await say("zalgo", "x".repeat(1900))).length <= 2000);
});

test("morse-code: /morse sends it, and a message in Morse can be read from its menu", async () => {
  const w = await world("morse-code");
  assert.deepEqual((await w.command("morse", { text: "SOS now" })).sent, ["... --- ... / -. --- .--"]);
  await w.menu({ content: "... --- ... / -. --- .--" });
  await w.press("Decode Morse");
  assert.equal(w.alerts().at(-1).message, "SOS NOW");
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "501", content: "just text - really..." }))), []);
});

test("uwuifier: /uwu for one message, or all of them; links, code and mentions stay", async () => {
  const w = await world("uwuifier", { faces: false, stutter: false });
  assert.deepEqual((await w.command("uwu", { message: "really, hello love" })).sent, ["weawwy, hewwo wuv"]);
  assert.equal(await w.send("hello"), "hello");
  const all = await world("uwuifier", { on: true, faces: false, stutter: false });
  assert.equal(await all.send("really `really` <@200> <:really:1> https://really.example/r l"), "weawwy `really` <@200> <:really:1> https://really.example/r w");
});

test("dice-roller: sums, kept and dropped dice, explosions; nonsense is refused", async () => {
  const w = await world("dice-roller");
  const roll = async (dice, more) => w.command("roll", { dice, ...more });
  const [one] = (await roll("2d20kh1+5")).sent;
  const m = /`2d20kh1\+5`: \[(.+)\] \+ 5 = \*\*(\d+)\*\*/.exec(one);
  assert.ok(m, one);
  const kept = m[1].split(", ").filter((d) => !d.startsWith("~~")).map(Number);
  assert.equal(kept.length, 1);
  assert.equal(kept[0] + 5, Number(m[2]));
  assert.ok(m[1].split(", ").every((d) => Number(d.replace(/~/g, "")) <= kept[0]));
  assert.deepEqual((await roll("2d1-1")).sent, ["`2d1-1`: [1, 1] - 1 = **1**"]);
  const priv = await roll("d%", { private: true });
  assert.deepEqual(priv.sent, []);
  assert.match(priv.local[0], /d%/);
  for (const bad of ["", "abc", "1000d6", "2d0", "2d6!!", "1d1!", "d20kh"]) assert.match((await roll(bad)).local[0] || "", /can't roll/i, bad);
});

test("calculator: /calc knows precedence, percentages and functions, and sends the sum when asked", async () => {
  const w = await world("calculator");
  const calc = async (sum) => (await w.command("calc", { sum })).local[0];
  for (const [sum, want] of [["12 * 4", "48"], ["(19.99 + 4.5) * 3", "73.47"], ["2^3^2", "512"], ["-2^2", "-4"], ["10 % 4", "2"], ["200 * 15%", "30"], ["sqrt(2) =", "1.4142135624"], ["max(1, 5, 3) + pi*0", "5"], ["1,5 \u00D7 2", "3"], ["0.1+0.2", "0.3"], ["9 \u00F7 3", "3"]]) {
    assert.equal(await calc(sum), sum.replace(/\s*=\s*$/, "") + " = " + want);
  }
  assert.deepEqual((await w.command("calc", { sum: "1+1", send: true })).sent, ["1+1 = 2"]);
  for (const bad of ["1/0", "2 +", "alert(1)", "(1", "constructor", "((((".repeat(500)]) assert.match(await calc(bad), /can't/i, bad.slice(0, 20));
});

test("kaomoji: a command per mood, after an optional message", async () => {
  const w = await world("kaomoji");
  const happy = (await w.command("happy")).sent[0];
  assert.ok(happy.length > 3);
  assert.equal((await w.command("happy", { message: "yay" })).sent[0], "yay " + happy);
  assert.equal(happy, "\u30FD(\u00B4\u25BD\\`)/");
  const names = "dissatisfaction smug happy crying angry anger joy blush confused sleeping laughing".split(" ");
  assert.deepEqual(names.filter((n) => !w.commands().includes(n)), []);
  const faces = [];
  for (const n of names) faces.push((await w.command(n)).sent[0]);
  assert.equal(new Set(faces).size, names.length);
});

test("minesweeper: a board of spoilers with right numbers and one safe tile uncovered", async () => {
  const w = await world("minesweeper");
  const [text] = (await w.command("minesweeper", { size: 6, mines: 5 })).sent;
  const rows = text.split("\n").slice(-6).map((l) => l.match(/\|\|.+?\|\||[^\s|]+/g).map((c) => c.replace(/\|/g, "")));
  assert.equal(rows.length, 6);
  assert.ok(rows.every((r) => r.length === 6));
  const mine = "\u{1F4A5}";
  assert.equal(rows.flat().filter((c) => c === mine).length, 5);
  rows.forEach((r, y) => r.forEach((c, x) => {
    if (c === mine) return;
    let n = 0;
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) if (rows[y + dy] && rows[y + dy][x + dx] === mine) n++;
    const shown = c === "\u{1F7E6}" ? 0 : Number(c[0]);
    assert.equal(shown, n);
  }));
  assert.equal((await w.command("minesweeper", { size: 10, mines: 99 })).sent[0].length <= 2000, true);
});

test("cron-explainer: says when a schedule runs, and its next runs", async () => {
  const w = await world("cron-explainer");
  const cron = async (expression) => (await w.command("cron", { expression })).local[0];
  assert.match(await cron("30 9 * * MON-FRI"), /09:30[\s\S]*Monday[\s\S]*Friday[\s\S]*<t:\d+:F>/);
  assert.match(await cron("*/15 * * * *"), /every 15 minutes/i);
  assert.match(await cron("@daily"), /00:00/);
  assert.match(await cron("0 0 1 JAN *"), /January/);
  const next = (await cron("0 0 1 1 *")).match(/<t:(\d+):F>/g).map((t) => new Date(Number(t.slice(3, -3)) * 1000));
  assert.equal(next.length, 5);
  assert.ok(next.every((d) => d.getMonth() === 0 && d.getDate() === 1 && d.getHours() === 0));
  assert.match(await cron("0 0 30 2 *"), /never/i);
  for (const bad of ["61 * * * *", "* * *", "a b c d e", "*/0 * * * *"]) assert.match(await cron(bad), /can't read/i, bad);
});

test("cron-explainer: another time zone, and more or fewer runs", async () => {
  const w = await world("cron-explainer");
  const cron = async (o) => (await w.command("cron", o)).local[0];
  const runs = (text) => (text.match(/<t:(\d+):F>/g) || []).map((t) => new Date(Number(t.slice(3, -3)) * 1000));
  const tokyo = await cron({ expression: "30 9 * * *", timezone: "asia/tokyo", count: 3 });
  assert.deepEqual(runs(tokyo).map((d) => d.toISOString().slice(11, 16)), ["00:30", "00:30", "00:30"]);
  assert.match(tokyo, /Asia\/Tokyo/);
  assert.equal(runs(await cron({ expression: "0 0 * * *", count: 50 })).length, 10);
  assert.equal(runs(await cron({ expression: "0 0 * * *", count: 0 })).length, 1);
  assert.match(await cron({ expression: "0 0 * * *", timezone: "Mars/Base" }), /time zone/i);
  const without = await world("cron-explainer");
  without.run("Intl").DateTimeFormat = function () { return { format: () => "12/25/2026", resolvedOptions: () => ({}) }; };
  assert.match((await without.command("cron", { expression: "0 0 * * *", timezone: "Asia/Tokyo" })).local[0], /time zone/i, "an Intl that can't");
  // New York skips 02:30 on the second Sunday in March, and has 01:30 twice in November but runs once.
  const spring = runs(await cron({ expression: "30 2 8-14 3 SUN", timezone: "America/New_York", count: 10 }));
  assert.ok(spring.length > 0 && spring.every((d) => ["06:30", "07:30"].includes(d.toISOString().slice(11, 16))));
  const summer = runs(await cron({ expression: "0 12 1 7 *", timezone: "America/New_York", count: 1 }));
  assert.equal(summer[0].toISOString().slice(11, 16), "16:00");
});

test("uwuifier and aussie-speech: Auto Disable is off again after one message", async () => {
  const uwu = await world("uwuifier", { on: true, once: true, faces: false, stutter: false });
  assert.equal(await uwu.send("really"), "weawwy");
  assert.equal(await uwu.send("really"), "really");
  const aussie = await world("aussie-speech", { once: true });
  assert.equal(await aussie.send("hello"), "g'day");
  assert.equal(await aussie.send("hello"), "hello");
  const kept = await world("aussie-speech");
  await kept.send("hello");
  assert.equal(await kept.send("hello"), "g'day");
});

test("aussie-speech: phrases and spelling change, capitals and links stay", async () => {
  const w = await world("aussie-speech");
  assert.equal(await w.send("Thank you, my favorite color!"), "Cheers, legend, my favourite colour!");
  assert.equal(await w.send("I don't know `color` https://color.example"), "Dunno `color` https://color.example");
  await w.command("aussie");
  assert.equal(await w.send("color"), "color");
});

test("spell-with-reactions: letters go on one at a time, repeated ones as look-alikes", async () => {
  const w = await world("spell-with-reactions", {}, { modules: [{ id: 6010, code: `var D = __test.discord; module.exports = { addReaction: function (c, m, e) { (D.reacted = D.reacted || []).push([c, m, e.name]); return Promise.resolve(); }, removeReaction: function () {} };` }] });
  await w.menu(w.message({ id: "500", content: "hi" }));
  await w.press("Spell a word on this");
  const out = w.command("spell", { word: "aA" });
  for (let i = 0; i < 6; i++) { await w.settle(); w.tick(1000); }
  await out;
  assert.deepEqual(plain(w.D.reacted), [["10", "500", "\u{1F1E6}"], ["10", "500", "\u{1F170}\uFE0F"]]);
  assert.match((await w.command("spell", { word: "zzzz" })).local[0], /z/);
  assert.match((await w.command("spell", { word: "\u00E9" })).local[0], /\u00E9/);
});

test("channel-stats: who wrote most and when, from the loaded messages", async () => {
  const w = await world("channel-stats");
  assert.match((await w.command("channelstats")).local[0], /no messages/i);
  for (let i = 0; i < 3; i++) w.message({ id: "60" + i, author: "200", timestamp: new Date(2024, 2, 5, 14, i) });
  w.message({ id: "700", author: "300", timestamp: new Date(2024, 2, 5, 9) });
  const { sent, local } = await w.command("channelstats");
  assert.deepEqual(sent, []);
  assert.match(local[0], /4 messages/);
  assert.match(local[0], /Ada.*3.*75/);
  assert.match(local[0], /14:00/);
});

test("status-presets: the status you have can be saved, set again, and removed", async () => {
  const setting = `var now = { text: "Busy", emojiId: "0", emojiName: "\uD83D\uDD25" }; module.exports = { CustomStatusSetting: { getSetting: function () { return now; }, updateSetting: function (v) { now = v; __test.discord.status = v; } } };`;
  const w = await world("status-presets", {}, { modules: [{ id: 6011, code: setting }] });
  assert.match((await w.command("status", { action: "list" })).local[0], /no saved/i);
  await w.command("status", { action: "save" });
  assert.match((await w.command("status", {})).local[0], /1\..*Busy/);
  assert.match((await w.command("status", { action: "set", number: 1 })).local[0], /Busy/);
  assert.equal(w.D.status.text, "Busy");
  assert.equal(w.D.status.emojiName, "\u{1F525}");
  assert.match((await w.command("status", { action: "set", number: 7 })).local[0], /no .*7/i);
  await w.command("status", { action: "remove", number: 1 });
  assert.match((await w.command("status", {})).local[0], /no saved/i);
});

test("sed-corrections: s/typo/fix/ edits your last message instead of being sent", async () => {
  const w = await world("sed-corrections");
  w.message({ id: "500", author: "100", content: "teh cat and Teh dog" });
  w.message({ id: "501", author: "200", content: "teh other" });
  assert.equal(await w.send("s/teh/the/"), null);
  assert.deepEqual(plain(w.D.edited.at(-1)), { channelId: "10", id: "500", content: "the cat and Teh dog" });
  await w.send("s/(t)eh/<\\1he&>/gi");
  assert.equal(w.D.edited.at(-1).content, "<theteh> cat and <TheTeh> dog");
  const edits = w.D.edited.length;
  assert.equal(await w.send("s/nothing/x/"), null);
  assert.equal(await w.send("s/(/x/"), null);
  assert.equal(w.D.edited.length, edits);
  assert.equal(await w.send("and/or s/he"), "and/or s/he");
});

const incoming = (w, m) => w.dispatch({ type: "MESSAGE_CREATE", channelId: m.channel_id || "11", message: { id: "700", channel_id: "11", content: "", author: { id: "200", username: "ada", global_name: "Ada" }, ...m } });

test("keyword-notify: tells about your words, and keeps where they were", async () => {
  const run = async (settings, m) => { const w = await world("keyword-notify", settings); await incoming(w, m); return w.toasts().length; };
  const w = await world("keyword-notify", { keywords: "fushicho\nhot dog" });
  await incoming(w, { content: "a HOT DOG, please" });
  assert.deepEqual(w.toasts(), ["Ada wrote \u201Chot dog\u201D in #off-topic"]);
  await incoming(w, { content: "nothing" });
  await incoming(w, { content: "fushicho", author: { id: "100", username: "me" } });
  assert.equal(w.toasts().length, 1);
  const list = (await w.command("keywords")).local[0];
  assert.match(list, /Ada[\s\S]*HOT DOG[\s\S]*https:\/\/discord\.com\/channels\/1\/11\/700/);
  assert.equal(await run({ keywords: "dog" }, { content: "dogma" }), 1);
  assert.equal(await run({ keywords: "dog", whole: true }, { content: "dogma" }), 0);
  assert.equal(await run({ keywords: "Dog", exact: true }, { content: "dog" }), 0);
  assert.equal(await run({ keywords: "a.c" }, { content: "abc" }), 0, "text, not a pattern");
  assert.equal(await run({ keywords: "a.c", regex: true }, { content: "abc" }), 1);
  assert.equal(await run({ keywords: "(", regex: true }, { content: "(" }), 0, "a broken pattern is skipped");
  assert.equal(await run({ keywords: "x", ignoreBots: true }, { content: "x", author: { id: "300", username: "bob", bot: true } }), 0);
  for (const id of ["200", "11", "1"]) assert.equal(await run({ keywords: "x", ignored: id }, { content: "x" }), 0);
  assert.equal(await run({ keywords: "" }, { content: "x" }), 0);
});

test("keyword-notify: a message with your word counts as one that mentions you", async () => {
  const w = await world("keyword-notify", { keywords: "fushicho", ignored: "55" });
  const mentions = (m) => plain(m.mentions || []).map((u) => u.id);
  const arrives = async (m) => { await incoming(w, m); return mentions(w.D.dispatched.at(-1).message); };
  assert.deepEqual(await arrives({ content: "about fushicho", mentions: [{ id: "300" }] }), ["300", "100"]);
  assert.deepEqual(await arrives({ content: "about fushicho", mentions: [{ id: "100" }] }), ["100"], "once");
  assert.deepEqual(await arrives({ content: "", embeds: [{ title: "News", description: "Fushicho 2" }] }), ["100"], "in a card too");
  assert.deepEqual(await arrives({ content: "about fushicho", channel_id: "10" }), ["100"], "also in the open channel");
  assert.deepEqual(await arrives({ content: "nothing" }), []);
  assert.deepEqual(await arrives({ content: "about fushicho", author: { id: "100", username: "me" } }), []);
  w.D.channels["11"].parent_id = "55";
  assert.deepEqual(await arrives({ content: "about fushicho" }), [], "its category is left out");
  await w.dispatch({ type: "LOAD_MESSAGES_SUCCESS", channelId: "10", messages: [{ id: "1", channel_id: "10", content: "fushicho", author: { id: "200" }, mentions: [] }, { id: "2", channel_id: "10", content: "x", author: { id: "200" }, mentions: [] }] });
  assert.deepEqual(Array.from(w.D.dispatched.at(-1).messages, mentions), [["100"], []]);
  const changed = async (message) => { await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "1", channel_id: "10", ...message } }); return w.D.dispatched.at(-1).message; };
  assert.deepEqual(mentions(await changed({ content: "fushicho!", author: { id: "200" }, mentions: [] })), ["100"], "still after an edit");
  assert.equal((await changed({ embeds: [{ title: "Fushicho" }] })).mentions, undefined, "a change that doesn't name them leaves them alone");
});

test("mention-guard: asks before many people get a ping", async () => {
  const w = await world("mention-guard");
  const ask = async (content, yes) => { const n = w.alerts().length; const sent = w.send(content); await w.settle(); const asked = w.alerts().length > n; if (asked) await w.answer(yes); return [asked, await sent]; };
  assert.deepEqual(await ask("hi <@200>", true), [false, "hi <@200>"]);
  assert.deepEqual(await ask("hi @everyone", true), [true, "hi @everyone"]);
  assert.deepEqual(await ask("hi @here", false), [true, null]);
  assert.deepEqual(plain(w.D.inserted), [["10", "hi @here"]]);
  assert.equal((await ask("`@everyone`", true))[0], false);
  assert.equal((await ask("<@1><@2><@3><@4><@4>", true))[0], false, "the same person counts once");
  assert.equal((await ask("<@1><@2><@3><@4><@!5>", true))[0], true);
  assert.equal((await ask("<@&1> <@&2>", true))[0], true);
  w.D.permissions = false;
  assert.equal((await ask("hi @everyone", true))[0], false, "where you may not, it pings nobody");
  delete w.D.channels["10"].guild_id;
  assert.equal((await ask("hi @everyone", true))[0], true, "anyone may in a group chat, though Discord has no permissions there");
});

test("sensitive-paste-guard: secrets aren't sent by accident", async () => {
  const secret = "ghp_" + "a1B2".repeat(9);
  const w = await world("sensitive-paste-guard");
  const say = async (content, yes) => { const n = w.alerts().length; const sent = w.send(content); await w.settle(); if (w.alerts().length > n) await w.answer(yes); return sent; };
  assert.equal(await say("hello ghp_ there", true), "hello ghp_ there");
  assert.equal(w.alerts().length, 0);
  assert.equal(await say("use " + secret + " ok", true), "use [redacted] ok");
  assert.match(w.alerts()[0].message, /GitHub/);
  assert.equal(w.alerts()[0].message.includes(secret), false);
  assert.equal(await say("password: hunter2!x", true), "password: [redacted]");
  assert.equal(await say("pwd=hunter2!x", true), "pwd=[redacted]");
  assert.equal(await say("k " + secret, false), null);
  assert.equal(await say("k " + secret, true), "k " + secret, "the same text again is on purpose");
  assert.equal(await say("k " + secret, true), "k [redacted]");
  assert.equal(await say("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----", true), "[redacted]");
  assert.equal(await say("the password is on the desk", true), "the password is on the desk");
});

test("necro-reply-warning: asks before you answer something old", async () => {
  const w = await world("necro-reply-warning");
  const reply = async (age) => {
    const n = w.D.calls.filter((c) => c[0] === "createPendingReply").length;
    w.find("createPendingReply").createPendingReply({ message: w.message({ timestamp: new Date(Date.now() - age * 86400e3) }), channel: w.D.channels["10"] });
    await w.settle();
    return w.D.calls.filter((c) => c[0] === "createPendingReply").length > n;
  };
  assert.equal(await reply(29), true);
  assert.equal(await reply(45), false);
  assert.match(w.alerts()[0].message, /45 days/);
  await w.answer(true);
  assert.equal(w.D.calls.filter((c) => c[0] === "createPendingReply").length, 2);
  await reply(800);
  await w.answer(false);
  assert.equal(w.D.calls.filter((c) => c[0] === "createPendingReply").length, 2);
});

test("call-join-confirmation: asks before you join or call", async () => {
  const w = await world("call-join-confirmation");
  const count = (n) => w.D.calls.filter((c) => c[0] === n).length;
  w.find("selectVoiceChannel").selectVoiceChannel("11");
  await w.settle();
  assert.equal(count("selectVoiceChannel"), 0);
  assert.match(w.alerts()[0].title, /off-topic/);
  await w.answer(true);
  assert.equal(count("selectVoiceChannel"), 1);
  w.find("selectVoiceChannel").selectVoiceChannel(null);
  assert.equal(count("selectVoiceChannel"), 2, "leaving isn't asked about");
  w.D.voiceChannelId = "11";
  w.find("selectVoiceChannel").selectVoiceChannel("11");
  assert.equal(count("selectVoiceChannel"), 3, "you are in it already");
  w.find("stopRinging").call("20", false);
  await w.settle();
  assert.match(w.alerts().at(-1).title, /Call Ada/);
  await w.answer(false);
  assert.equal(count("call"), 0);
  w.find("stopRinging").call("20", false);
  await w.settle();
  await w.answer(true);
  const asked = w.alerts().length;
  w.find("selectVoiceChannel").selectVoiceChannel("20");
  await w.dispatch({ type: "CALL_CREATE", channelId: "30", ringing: ["100"] });
  w.find("selectVoiceChannel").selectVoiceChannel("30");
  assert.equal(w.alerts().length, asked, "neither the call just agreed to, nor one that rings");
  await w.dispatch({ type: "CALL_CREATE", channelId: "31", ongoingRings: { 100: {} } }); // Discord 357
  w.find("selectVoiceChannel").selectVoiceChannel("31");
  assert.equal(w.alerts().length, asked);
  await w.dispatch({ type: "CALL_UPDATE", channelId: "31", ongoingRings: {} });
  w.find("selectVoiceChannel").selectVoiceChannel("31");
  await w.settle();
  assert.equal(w.alerts().length, asked + 1, "no longer rings");
  await w.answer(false);
  const off = await world("call-join-confirmation", { voice: false, calls: false });
  off.find("stopRinging").call("20", true);
  off.find("selectVoiceChannel").selectVoiceChannel("11");
  assert.equal(off.alerts().length, 0);
});

test("tone-indicators: /j gets its meaning, also your own tags", async () => {
  const w = await world("tone-indicators", { custom: "rp=Roleplay\nbad line" });
  const text = (content) => w.rowText(w.message({ content }));
  assert.equal(text("sure /j"), "sure /j (joking)");
  assert.equal(text("/srs, really /rp!"), "/srs (serious), really /rp (roleplay)!");
  assert.equal(text("and/s a/j /home/j https://x.example/j"), "and/s a/j /home/j https://x.example/j");
  assert.equal(text("/constructor /zzz"), "/constructor /zzz");
});

test("highlight-replies: answers to you stand out, with or without a ping", async () => {
  const w = await world("highlight-replies");
  w.message({ id: "600", author: "100" });
  w.message({ id: "601", author: "200" });
  const lit = (m) => !!w.row(w.message({ id: "602", type: m.messageReference ? 19 : 0, ...m })).backgroundHighlight;
  assert.equal(lit({ messageReference: { message_id: "600" } }), true);
  assert.equal(lit({ messageReference: { message_id: "601" } }), false);
  assert.equal(lit({}), false);
  assert.equal(lit({ author: "100", messageReference: { message_id: "600" } }), false, "yours to yourself");
});

test("clean-channel-names: plain words in place of decoration, the real name comes back", async () => {
  const w = await world("clean-channel-names");
  const set = (name) => { w.D.channels["10"] = w.run("({})"); Object.assign(w.D.channels["10"], { id: "10", type: 0, guild_id: "1", name }); return w.find("getMutablePrivateChannels").getChannel("10"); };
  assert.equal(set("\u{1F4AC}\u2503\u{1D5F4}\u{1D5F2}\u{1D5FB}\u{1D5F2}\u{1D5FF}\u{1D5EE}\u{1D5F9}-\u1D04\u029C\u1D00\u1D1B").name, "general chat");
  assert.equal(set("off-topic").name, "off topic");
  assert.equal(set("\u65E5\u672C\u8A9E-\u96D1\u8AC7").name, "\u65E5\u672C\u8A9E \u96D1\u8AC7");
  assert.equal(set("\u{1F389}").name, "\u{1F389}", "never empty");
  const c = set("a-b");
  c.name = "c-d";
  assert.equal(c.name, "c d");
  assert.equal(JSON.stringify(c).includes("c d"), true);
  assert.equal(w.find("getMutablePrivateChannels").getMutableGuildChannelsForGuild("1")["11"].name, "off topic");
  w.stop();
  assert.equal(c.name, "c-d");
  assert.equal(w.D.channels["11"].name, "off-topic");
  assert.equal(w.find("getMutablePrivateChannels").getChannel("30").name, "Friends");
  const title = await world("clean-channel-names", { letters: "words", dashes: false });
  assert.equal(title.find("getMutablePrivateChannels").getChannel("11").name, "Off-Topic");
  const advanced = await world("clean-channel-names", { how: "advanced", dashes: false });
  const shown = (o, name) => { o.D.channels["12"] = { id: "12", type: 0, guild_id: "1", name }; return o.run("(function () { return fushicho.metro.findByStoreName('ChannelStore').getChannel('12').name; })()"); };
  assert.equal(shown(advanced, "\u{1F4E2}\u2502\u{1D41A}\u{1D427}\u{1D427}\u{1D42E}\u{1D42D}-\u026A\u1D05"), "\u{1F4E2}annut-id", "emoji stay, lines go");
  const lined = await world("clean-channel-names", { how: "advanced", signs: "\u2502, \u2503" });
  assert.equal(shown(lined, "\u{1F4E2}\u2502\u0436\u0443\u043a-ab"), "\u{1F4E2}\u2502\u0436\u0443\u043a ab", "but not the ones to keep");
  const off = await world("clean-channel-names", { how: "off", letters: "words" });
  assert.equal(shown(off, "\u{1F4E2}\u2502\u{1D41A}b-cd"), "\u{1F4E2}\u2502\u{1D41A}b Cd", "only the dashes and capitals");
  const kept = await world("clean-channel-names", { keep: "11" });
  assert.equal(kept.find("getMutablePrivateChannels").getChannel("11").name, "off-topic");
});

test("link-unshortener: shows where short links lead before you open them", async () => {
  const fetch = (url) => Promise.resolve({ status: 200, url: url.includes("bit.ly") ? "https://long.example/page" : url });
  const w = await world("link-unshortener", {}, { fetch });
  await w.menu(w.message({ content: "see https://bit.ly/abc and https://example.com" }));
  await w.press("Unshorten link");
  assert.match(w.alerts()[0].message, /bit\.ly\/abc[\s\S]*https:\/\/long\.example\/page/);
  await w.answer(true);
  assert.equal(w.D.copied, "https://long.example/page");
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "501", content: "https://example.com/bit.ly" }))), []);
});

test("unit-converter: measurements with the other unit after them", async () => {
  const w = await world("unit-converter", { to: "both" });
  const text = (content) => w.rowText(w.message({ content }));
  assert.equal(text("5 ft tall"), "5 ft (\u2248 1.52 m) tall");
  assert.equal(text("20 \u00B0C outside"), "20 \u00B0C (\u2248 68 \u00B0F) outside");
  assert.equal(text("I am 5'11\""), "I am 5'11\" (\u2248 1.8 m)");
  assert.equal(text("6 ft 2 in"), "6 ft 2 in (\u2248 1.88 m)");
  assert.equal(text("10 miles, 3,5 kg"), "10 miles (\u2248 16.1 km), 3,5 kg (\u2248 7.72 lb)");
  assert.equal(text("60mph"), "60mph (\u2248 96.6 km/h)");
  assert.equal(text("-40 F"), "-40 F (\u2248 -40 \u00B0C)");
  for (const s of ["5 in the morning", "v1.5m", "10 c", "2 lines", "5mm2", "https://x.example/5km", "`5 km`"]) assert.equal(text(s), s);
  assert.equal(text("1,000 m"), "1,000 m (\u2248 3281 ft)");
  const system = async (locale) => { const own = await world("unit-converter"); own.run("Intl").DateTimeFormat = function () { return { resolvedOptions: () => ({ locale }) }; }; return own.rowText(own.message({ content: "5 km and 5 mi" })); };
  for (const locale of ["en-US", "my_MM"]) assert.equal(await system(locale), "5 km (\u2248 3.11 mi) and 5 mi", locale);
  for (const locale of ["de-DE", "en", undefined]) assert.equal(await system(locale), "5 km and 5 mi (\u2248 8.05 km)", locale);
  const metric = await world("unit-converter", { to: "metric" });
  assert.equal(metric.rowText(metric.message({ content: "5 km and 5 mi" })), "5 km and 5 mi (\u2248 8.05 km)");
});

test("message-transcript: /transcript shares the loaded messages as text", async () => {
  const w = await world("message-transcript");
  w.message({ id: "500", content: "one\ntwo", timestamp: new Date(2024, 2, 5, 14, 7) });
  w.message({ id: "501", author: "100", content: "", attachments: [{ url: "https://cdn.example/a.png" }], timestamp: new Date(2024, 2, 5, 14, 8) });
  assert.match((await w.command("transcript")).local[0], /2 messages/);
  assert.equal(w.D.copied, "#general\n[2024-03-05 14:07] Countess: one\ntwo\n[2024-03-05 14:08] Me: https://cdn.example/a.png");
  assert.match((await w.command("transcript", { last: 1 })).local[0], /1 message\b/);
  assert.equal(w.D.copied.includes("one"), false);
  assert.match((await w.command("transcript", {}, "11")).local[0], /no messages/i);
});

test("message-transcript: from one message to another, from their menus", async () => {
  const w = await world("message-transcript");
  const at = (minute) => new Date(2024, 2, 5, 14, minute);
  const all = ["500", "501", "502", "503"].map((id, i) => w.message({ id, content: "text " + i, timestamp: at(i) }));
  assert.deepEqual(Object.keys(await w.menu(all[2])), ["Start a transcript here"]);
  await w.press("Start a transcript here");
  assert.deepEqual(Object.keys(await w.menu(all[1])), ["Copy transcript to here", "Start a transcript here"]);
  await w.press("Copy transcript to here");
  assert.equal(w.D.copied, "#general\n[2024-03-05 14:01] Countess: text 1\n[2024-03-05 14:02] Countess: text 2");
  assert.match(w.toasts().at(-1), /2 messages/);
  assert.deepEqual(Object.keys(await w.menu(all[3])), ["Start a transcript here"], "done");
  await w.press("Start a transcript here");
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "600", channel_id: "11" }))), ["Start a transcript here"], "another channel");
  delete w.D.messages["503"];
  await w.menu(all[0]);
  await w.press("Copy transcript to here");
  assert.match(w.toasts().at(-1), /isn't loaded/);
});

test("find-reply: jumps to the first answer to a message", async () => {
  const w = await world("find-reply");
  const m = w.message({ id: "500" });
  w.message({ id: "1000", type: 19, messageReference: { message_id: "500" } });
  w.message({ id: "501", type: 19, messageReference: { message_id: "500" } });
  await w.menu(m);
  await w.press("Jump to reply");
  assert.equal(w.D.calls.find((c) => c[0] === "jumpToMessage")[1].messageId, "501");
});

test("find-reply: asks Discord for the messages after it, and says when nobody answered", async () => {
  const w = await world("find-reply");
  const m = w.message({ id: "500" });
  const press = async () => { await w.menu(m); await w.press("Jump to reply"); };
  const reply = { type: 19, message_reference: { message_id: "500" } };
  w.D.http = () => ({ ok: true, body: [{ id: "903", ...reply }, { id: "902", ...reply }, { id: "901", type: 0 }] });
  await press();
  assert.deepEqual(plain(w.D.calls.find((c) => c[0] === "http.get")[1]), { url: "/channels/10/messages", query: { after: "500", limit: 100 } });
  assert.equal(w.D.calls.find((c) => c[0] === "jumpToMessage")[1].messageId, "902");
  w.D.http = () => ({ ok: true, body: [] });
  await press();
  w.D.http = () => w.run('new Error("offline")');
  await press();
  assert.equal(w.D.calls.filter((c) => c[0] === "jumpToMessage").length, 1);
  assert.match(w.toasts()[0], /nobody/i);
  assert.match(w.toasts()[1], /couldn't/i);
});

test("client-side-block: words you pick; a line in slashes is a pattern", async () => {
  const arrives = async (words, content, author = "200") => { const w = await world("client-side-block", { words }); const n = w.D.dispatched.length; await incoming(w, { content, author: { id: author, username: "x" } }); return w.D.dispatched.length > n; };
  const words = "Spoiler\n/\\bfree nitro\\b/\n/(/\n\n";
  assert.equal(await arrives(words, "a SPOILER here"), false);
  assert.equal(await arrives(words, "get Free Nitro now"), false);
  assert.equal(await arrives(words, "free nitrogen"), true);
  assert.equal(await arrives(words, "a ( b"), true, "a broken pattern is skipped");
  assert.equal(await arrives(words, "a spoiler of mine", "100"), true, "your own stay");
  assert.equal(await arrives("", "x"), true);
});

test("client-side-block: people you pick, blocked and ignored ones disappear", async () => {
  const w = await world("client-side-block");
  const arrives = async (o, m) => { const n = o.D.dispatched.length; await incoming(o, m); return o.D.dispatched.length > n; };
  assert.equal(await arrives(w, { content: "x" }), true);
  const m = w.message({ content: "x" });
  await w.menu(m);
  await w.press("Hide this person");
  await w.answer(true);
  assert.equal(await arrives(w, { content: "x" }), false);
  await w.draw();
  assert.equal(w.D.messages["500"], undefined, "and what is loaded already");
  assert.equal(await arrives(w, { author: { id: "300", username: "bob" }, referenced_message: { author: { id: "200" } } }), false);
  assert.equal(await arrives(w, { author: { id: "300", username: "bob" } }), true);
  w.D.blocked["300"] = true;
  assert.equal(await arrives(w, { author: { id: "300", username: "bob" } }), false);
  await w.menu(w.message({ id: "502", author: "100" }));
  await assert.rejects(w.press("Hide this person"), "not yourself");
  const own = await world("client-side-block", { users: "200", replies: false });
  assert.equal(await arrives(own, { content: "x" }), false);
  assert.equal(await arrives(own, { author: { id: "300", username: "bob" }, referenced_message: { author: { id: "200" } } }), true);
});

test("discord-status: says once when Discord has an outage", async () => {
  const incidents = [{ id: "a", name: "Messages are slow", impact: "major", shortlink: "https://stspg.io/a" }, { id: "b", name: "Small thing", impact: "minor", shortlink: "https://stspg.io/b" }];
  const w = await world("discord-status", {}, { fetch: answers({ "discordstatus.com": { incidents } }) });
  await w.pass(301000);
  assert.deepEqual(w.toasts(), ["Discord has a problem: Messages are slow"]);
  assert.match((await w.command("discordstatus")).local[0], /Messages are slow[\s\S]*Small thing/);
  const minor = await world("discord-status", { minor: true }, { fetch: answers({ "discordstatus.com": { incidents } }) });
  await minor.pass(1000);
  assert.equal(minor.toasts().length, 2);
  const fine = await world("discord-status", {}, { fetch: answers({ "discordstatus.com": { incidents: [] } }) });
  assert.match((await fine.command("discordstatus")).local[0], /no known problems/i);
  const down = await world("discord-status", {}, { fetch: answers({}) });
  await down.pass(1000);
  assert.deepEqual(down.toasts(), []);
  assert.match((await down.command("discordstatus")).local[0], /404/);
});

test("role-change-alerts: roles you get and lose", async () => {
  const w = await world("role-change-alerts");
  const update = (id, roles) => w.dispatch({ type: "GUILD_MEMBER_UPDATE", guildId: "1", user: { id }, roles });
  await update("100", ["77"]);
  assert.deepEqual(w.toasts(), ["You got the role Mods in Home"]);
  w.D.members["1:100"].roles = ["77"];
  await update("100", []);
  assert.deepEqual(w.toasts().slice(1), ["You lost the role Mods in Home"]);
  await update("200", []);
  assert.equal(w.toasts().length, 2);
});

test("slowmode-queue: a message waits for slow mode to end, in order", async () => {
  const w = await world("slowmode-queue");
  const store = w.find("getSlowmodeCooldownGuess");
  w.D.cooldown = 5000;
  assert.equal(store.isChannelOnCooldown(w.D.channels["10"]), false, "the message box stays open");
  w.send("one");
  w.send("two");
  await w.pass(4000);
  assert.equal(w.D.sent.length, 0);
  assert.match(w.toasts()[0], /5 s/);
  w.D.cooldown = 0;
  await w.pass(2000);
  assert.deepEqual(plain(w.D.sent.map((s) => s.content)), ["one"]);
  await w.pass(4000);
  assert.deepEqual(plain(w.D.sent.map((s) => s.content)), ["one", "two"]);
  w.D.cooldown = 9000;
  w.send("three");
  await w.pass(1000);
  assert.match((await w.command("unqueue")).local[0], /1 message\b/);
  await w.pass(2000);
  assert.equal(w.D.sent.length, 2);
  assert.deepEqual(plain(w.D.inserted), [["10", "three"]]);
  w.send("four");
  await w.settle();
  w.stop();
  await w.settle();
  assert.deepEqual(plain(w.D.inserted).at(-1), ["10", "four"], "nothing is lost when the plugin is turned off");
});

test("calculator: whole numbers stay whole, thousands and rounding are right, spare arguments are refused", async () => {
  const w = await world("calculator");
  const calc = async (sum) => (await w.command("calc", { sum })).local[0].split(" = ")[1];
  for (const [sum, want] of [
    ["30370 * 30371", "922367270"], ["922338667 + 0", "922338667"], ["63203013616608 * 1", "63203013616608"], ["2^53", "9007199254740992"], ["123456789.5 * 2", "246913579"], ["1234567890.12 * 1", "1234567890.12"],
    ["1,000 + 1", "1001"], ["1,234,567.5 * 2", "2469135"], ["0,125 * 8", "1"], ["1,5 + 1,25", "2.75"], ["max(1,000, 5)", "5"],
    ["0.1 + 0.2 - 0.3", "0"], ["0.3 - 0.1 * 3", "0"], ["sin(pi)", "0"], ["cos(pi / 2)", "0"], ["1 - 0.9", "0.1"], ["1 / 70000000", "1.428571429e-8"], ["10^-12", "1e-12"], ["1 / 3", "0.3333333333"], ["10^-12 + 10^-12", "2e-12"],
  ]) assert.equal(await calc(sum), want, sum);
  for (const bad of ["sqrt(2,25)", "round(2.345, 2)", "log(8, 2)"]) assert.match((await w.command("calc", { sum: bad })).local[0], /can't/i, bad);
});

test("unit-converter: a decimal comma after 0, very small sizes, and C# are read right", async () => {
  const w = await world("unit-converter", { to: "both" });
  const text = (content) => w.rowText(w.message({ content }));
  assert.equal(text("0,500 kg"), "0,500 kg (\u2248 1.1 lb)");
  assert.equal(text("12,500 kg"), "12,500 kg (\u2248 27558 lb)");
  assert.equal(text("0.1 g"), "0.1 g (\u2248 0.0035 oz)");
  assert.equal(text("0 km"), "0 km (\u2248 0 in)");
  assert.equal(text("a 10 km' b"), "a 10 km (\u2248 6.21 mi)' b");
  for (const s of ["5 C# devs", "10 C++ jobs", "the 5 C's"]) assert.equal(text(s), s);
});

test("cron-explainer: uneven steps are said as they run, and */2 leaves the weekday in charge", async () => {
  const w = await world("cron-explainer");
  const cron = async (expression) => (await w.command("cron", { expression })).local[0];
  assert.match(await cron("*/40 * * * *"), /at minute 0, 40/i);
  assert.doesNotMatch(await cron("*/40 * * * *"), /every 40/i);
  assert.match(await cron("*/20 */2 * * *"), /every 20 minutes, every 2 hours/i);
  assert.doesNotMatch(await cron("*/10 */5 * * *"), /every 5 hours/i);
  // crontab(5): either day is enough only if neither field starts with *.
  const days = (out) => out.match(/<t:(\d+):F>/g).map((t) => new Date(Number(t.slice(3, -3)) * 1000));
  const both = await cron("0 0 */2 * MON");
  assert.ok(days(both).every((d) => d.getDay() === 1 && d.getDate() % 2 === 1), both);
  assert.doesNotMatch(both, / or on /);
  assert.ok(days(await cron("0 0 1 * MON")).some((d) => d.getDate() !== 1));
  assert.match(await cron("0 0 1 * MON"), / or on Monday/);
});

test("sed-corrections: never edits the wrong message, and s/he/they is no correction", async () => {
  const w = await world("sed-corrections");
  w.message({ id: "500", author: "100", content: "the cat" });
  assert.equal(await w.send("s/he/they"), "s/he/they");
  assert.equal(w.D.edited.length, 0);
  await w.send("s/he/a/");
  assert.equal(w.D.edited.at(-1).content, "ta cat");
  await w.send("s/cat/\\2dog\\1/");
  assert.equal(w.D.edited.at(-1).content, "the dog", "groups the pattern doesn't have are empty");
  const edits = w.D.edited.length;
  w.D.scrolledUp = true; // the newest messages aren't loaded: the last one here isn't the last one
  assert.equal(await w.send("s/cat/dog/"), null);
  assert.equal(w.D.edited.length, edits);
  assert.deepEqual(plain(w.D.inserted), [["10", "s/cat/dog/"]]);
});

const REACTIONS = { modules: [{ id: 6010, code: `var D = __test.discord; module.exports = { addReaction: function (c, m, e) { (D.reacted = D.reacted || []).push([c, m, e.name]); return Promise.resolve(); }, removeReaction: function () {} };` }] };
test("spell-with-reactions: not on an old message by accident, and it ends with the plugin", async () => {
  const w = await world("spell-with-reactions", {}, REACTIONS);
  const m = w.message({ id: "500", content: "hi" });
  w.D.scrolledUp = true;
  assert.match((await w.command("spell", { word: "a" })).local[0] || "", /pick a message/i);
  assert.equal(w.D.reacted, undefined);
  await w.menu(m);
  await w.press("Spell a word on this");
  await w.command("spell", { word: "abc" });
  assert.equal(w.D.reacted.length, 1);
  w.stop();
  for (let i = 0; i < 6; i++) { w.tick(1000); await w.settle(); }
  assert.equal(w.D.reacted.length, 1);
});

test("find-reply and highlight-replies: forwards and notes about pins aren't answers", async () => {
  const others = [{ type: 0, messageReference: { type: 1, message_id: "500" } }, { type: 6, messageReference: { type: 0, message_id: "500" } }];
  const find = await world("find-reply");
  const m = find.message({ id: "500", author: "100" });
  others.forEach((o, i) => find.message({ id: "60" + i, ...o }));
  find.D.http = () => ({ ok: true, body: [] });
  await find.menu(m);
  await find.press("Jump to reply");
  assert.equal(find.D.calls.some((c) => c[0] === "jumpToMessage"), false);
  const lit = await world("highlight-replies");
  lit.message({ id: "500", author: "100" });
  for (const o of others) assert.equal(lit.row(lit.message({ id: "600", ...o })).backgroundHighlight, undefined);
  assert.ok(lit.row(lit.message({ id: "600", type: 19, messageReference: { type: 0, message_id: "500" } })).backgroundHighlight);
});

test("message-transcript: a forwarded message has its text", async () => {
  const w = await world("message-transcript");
  w.message({ id: "500", content: "", timestamp: new Date(2024, 2, 5, 14, 7), messageReference: { type: 1, message_id: "400" }, messageSnapshots: [{ message: { content: "from afar", attachments: [{ url: "https://cdn.example/b.png" }] } }] });
  await w.command("transcript");
  assert.equal(w.D.copied, "#general\n[2024-03-05 14:07] Countess: (forwarded) from afar\nhttps://cdn.example/b.png");
});

test("clean-channel-names: apostrophes, currency and Japanese repeat marks are part of the words", async () => {
  const w = await world("clean-channel-names");
  const name = (n) => { w.D.channels["10"] = { id: "10", type: 0, guild_id: "1", name: n }; return w.find("getMutablePrivateChannels").getChannel("10").name; };
  assert.equal(name("what\u2019s-new"), "what\u2019s new");
  assert.equal(name("\u65E5\u3005\u306E\u96D1\u8AC7"), "\u65E5\u3005\u306E\u96D1\u8AC7");
  assert.equal(name("under-5\u20AC"), "under 5\u20AC");
  assert.equal(name("\u300Crules\u300D\u2502info"), "rules info");
});

test("keyword-notify: whole words also in other alphabets", async () => {
  const hits = async (keywords, content) => { const w = await world("keyword-notify", { keywords, whole: true }); await incoming(w, { content }); return w.toasts().length; };
  assert.equal(await hits("\u043A\u043E\u0442", "\u043A\u043E\u0442\u043B\u0435\u0442\u0430"), 0);
  assert.equal(await hits("\u043A\u043E\u0442", "\u041A\u043E\u0442!"), 1);
  assert.equal(await hits("\u03BD\u03B1\u03B9", "\u03BD\u03B1\u03B9;"), 1);
  assert.equal(await hits("\u732B", "\u732B\u304C\u597D\u304D"), 1, "no spaces between words there");
});

test("uwuifier: @everyone still works, and a message isn't made too long to send", async () => {
  const w = await world("uwuifier", { on: true, faces: false, stutter: false });
  assert.equal(await w.send("really @everyone and @here"), "weawwy @everyone and @here");
  const long = "no ".repeat(660).trim();
  assert.equal(await w.send(long), long);
});

test("aussie-speech: in the middle of a sentence, with a curly apostrophe, and not too long to send", async () => {
  const w = await world("aussie-speech");
  assert.equal(await w.send("Well I don't know. I don't know"), "Well dunno. Dunno");
  assert.equal(await w.send("I don\u2019t know"), "Dunno");
  const long = "hi ".repeat(660).trim();
  assert.equal(await w.send(long), long);
});

test("link-unshortener: the full stop after a link isn't part of it", async () => {
  const asked = [];
  const w = await world("link-unshortener", {}, { fetch: (url) => { asked.push(String(url)); return Promise.resolve({ status: 200, url: "https://long.example/" }); } });
  await w.menu(w.message({ content: "see https://bit.ly/abc. or **https://bit.ly/def**, or \"https://bit.ly/ghi_\"" }));
  await w.press("Unshorten link");
  assert.deepEqual(asked, ["https://bit.ly/abc", "https://bit.ly/def", "https://bit.ly/ghi_"]);
});

test("discord-status: an answer it can't read isn't good news", async () => {
  for (const body of ["null", "{}", "[]", '{"incidents":{}}']) {
    const w = await world("discord-status", {}, { fetch: answers({ "discordstatus.com": body }) });
    await w.pass(1000);
    assert.deepEqual(w.toasts(), []);
    assert.match((await w.command("discordstatus")).local[0], /can't ask/i, body);
  }
});

test("uwuifier: a silent message stays silent", async () => {
  const w = await world("uwuifier", { on: true, faces: false, stutter: false });
  assert.equal(await w.send("@silent hello"), "@silent hewwo");
  assert.equal(await w.send("really @silent"), "weawwy @siwent", "only at the start it means something");
});

/** Changes a setting on the plugin's page in the app: the first element of that type and title. */
function changeSetting(w, id, type, title, value) {
  const Screen = w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent();
  const { tree } = mount(w.T.React.createElement(Screen, { route: { params: { fushichoPage: "plugin:" + id } } }), w.T);
  const e = collectElements(tree).find((x) => x.type === type && [x.props.title, x.props.label].includes(title));
  assert.ok(e, "no setting " + title);
  e.props.onChange(value);
}

test("client-side-block: messages in the open chat go at once, however somebody is hidden", async () => {
  const open = async (settings, block) => {
    const w = await world("client-side-block", settings);
    if (block) block(w.D);
    w.message({ id: "500", author: "200" });
    w.message({ id: "501", author: "300", type: 19, messageReference: { type: 0, message_id: "500" } });
    w.message({ id: "502", author: "300" });
    w.openChat();
    return w;
  };
  const shown = (w) => Object.keys(w.chat.rows);
  const w = await open({});
  assert.deepEqual(shown(w), ["500", "501", "502"]);
  await w.menu(w.D.messages["500"]);
  await w.press("Hide this person");
  await w.answer(true);
  await w.draw();
  assert.deepEqual(shown(w), ["502"], "hidden in the menu");
  const loads = () => w.D.calls.filter((c) => c[0] === "fetchMessages").length;
  const n = loads();
  changeSetting(w, "unbound-client-side-block", "DTextInput", "Hidden people", "");
  await w.draw();
  assert.equal(loads(), n + 1, "no longer hidden: Discord loads the channel again");
  const event = await open({ replies: false });
  event.D.blocked["200"] = true;
  await event.dispatch({ type: "RELATIONSHIP_ADD", relationship: { id: "200", type: 2 } });
  await event.pass(1000);
  assert.deepEqual(shown(event), ["501", "502"], "blocked on Discord");
  const typed = await open({});
  changeSetting(typed, "unbound-client-side-block", "DTextInput", "Hidden people", "200");
  await typed.pass(1000);
  assert.deepEqual(shown(typed), ["502"], "typed in the settings");
  const later = await open({ users: "" });
  later.stop();
  later.D.ignored["200"] = true;
  later.fushicho.plugins.start("unbound-client-side-block");
  await later.pass(1000);
  assert.deepEqual(shown(later), ["502"], "turned on with the chat open");
});

test("client-side-block: the channel is only loaded again when somebody in it comes back", async () => {
  const w = await world("client-side-block", { users: "200" });
  w.openChat();
  await incoming(w, { id: "600", channel_id: "10", author: { id: "200", username: "ada" }, content: "hidden" });
  const loads = () => w.D.calls.filter((c) => c[0] === "fetchMessages").length;
  changeSetting(w, "unbound-client-side-block", "DTextInput", "Hidden people", "200, 300");
  await w.draw();
  assert.equal(loads(), 0, "one more hidden: loading would throw you to the newest message");
  changeSetting(w, "unbound-client-side-block", "DTextInput", "Hidden people", "300");
  await w.draw();
  assert.equal(loads(), 1, "one is back");
});

test("clean-channel-names: lists show it at once when it starts, stops or gets another setting", async () => {
  const w = await world("clean-channel-names");
  const told = () => (w.D.emitted || []).filter((n) => n === "ChannelStore").length;
  await w.pass(1000);
  let n = told();
  changeSetting(w, "unbound-clean-channel-names", "TableRadioGroup", "Capital letters", "words");
  await w.pass(1000);
  assert.ok(told() > n, "setting");
  n = told();
  w.stop();
  await w.pass(1000);
  assert.ok(told() > n, "stop");
  n = told();
  w.fushicho.plugins.start("unbound-clean-channel-names");
  await w.pass(1000);
  assert.ok(told() > n, "start");
});
