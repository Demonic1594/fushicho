// Library plugins after Unbound ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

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
  assert.ok(w.commands().length >= 8);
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
