// The second group of library plugins after Unbound ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "unbound-" + name, settings, ...o });
const reply = (v) => (v === undefined ? { status: 404, text: () => Promise.resolve("") } : { status: 200, text: () => Promise.resolve(typeof v === "string" ? v : JSON.stringify(v)) });
/** Answers of outside services by a part of their address; `asked` lists what was asked for. */
const answers = (table, asked = []) => (url, o) => {
  asked.push([String(url), o]);
  const hit = Object.keys(table).find((k) => String(url).includes(k));
  return Promise.resolve(typeof table[hit] === "function" ? table[hit](String(url), o) : reply(table[hit]));
};
const send = (w, event) => w.dispatch(w.run("(function (o) { return JSON.parse(o); })")(JSON.stringify(event)));
const said = async (w, name, args, channel) => (await w.command(name, args || {}, channel)).local[0];
const labels = async (w, m) => Object.keys(await w.menu(m));
const calls = (w, name) => plain(w.D.calls.filter((c) => c[0] === name));
const alert = (w) => w.alerts().at(-1);
const store = (id, name, methods) => ({ id, code: `function S() {} S.prototype.getName = function () { return ${JSON.stringify(name)}; }; S.prototype.addChangeListener = function () {}; var D = globalThis.__test.discord, P = S.prototype; ${methods} module.exports = new S();` });
const link = (url) => ({ data: { url, messageId: "500" } });
const ME = "100";

test("anti-rickroll: asks before a link to the song opens, also behind a short link or a new video", async () => {
  const fetch = answers({
    "bit.ly/x": () => ({ status: 200, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", text: () => Promise.resolve("") }),
    "oembed": (url) => reply({ title: url.includes("aaaaaaaaaaa") ? "Rick Astley - Never Gonna Give You Up (Remix)" : "Cats", author_name: "Someone" }),
  });
  const w = await world("anti-rickroll", {}, { fetch });
  for (const url of ["https://youtu.be/dQw4w9WgXcQ?t=1", "https://m.youtube.com/watch?list=1&v=dQw4w9WgXcQ", "https://youtube.com/shorts/aaaaaaaaaaa", "https://bit.ly/x"]) {
    const before = w.alerts().length;
    assert.deepEqual(await w.tap("onTapLink", link(url)), [], url);
    assert.equal(w.alerts().length, before + 1, url);
    await w.answer(false);
    assert.equal(w.D.tapped.length, 0, "stays closed");
  }
  assert.match(alert(w).message, /Never Gonna Give You Up/);
  await w.tap("onTapLink", link("https://youtu.be/dQw4w9WgXcQ"));
  await w.answer(true);
  assert.equal(w.D.tapped.length, 1, "opened anyway");
  assert.equal((await w.tap("onTapLink", link("https://youtu.be/bbbbbbbbbbb"))).length, 1, "another video");
  assert.equal((await w.tap("onTapLink", link("https://example.com/watch?v=dQw4w9WgXcQ"))).length, 1, "another site");
});

test("anti-rickroll: a site that doesn't answer keeps no link from opening", async () => {
  const w = await world("anti-rickroll", {}, { fetch: () => new Promise(() => {}) });
  assert.equal((await w.tap("onTapLink", link("https://bit.ly/x"))).length, 0);
  await w.pass(3000);
  assert.equal(w.D.tapped.length, 1);
  assert.equal(w.alerts().length, 0);
});

const NETWORK = store(6001, "NetworkStore", "P.getType = function () { return D.net || 'cellular'; };");
test("big-download-warning: asks before a big file opens on mobile data", async () => {
  const w = await world("big-download-warning", {}, { modules: [NETWORK] });
  const MB = 1024 * 1024;
  w.message({ id: "500", attachments: [{ id: "1", filename: "a.png", size: MB, url: "https://cdn.discordapp.com/attachments/1/2/a.png?ex=1" }, { id: "2", filename: "b.mp4", size: 45 * MB, url: "https://cdn.discordapp.com/attachments/1/3/b.mp4?ex=1" }] });
  assert.equal((await w.tap("onTapImage", { id: "500", type: "attachment", index: 0 })).length, 1);
  assert.equal((await w.tap("onTapImage", { id: "500", type: "attachment", index: 1 })).length, 0);
  assert.match(alert(w).message, /45 MB/);
  await w.answer(false);
  assert.equal((await w.tap("onTapLink", link("https://cdn.discordapp.com/attachments/1/3/b.mp4?ex=2"))).length, 0);
  await w.answer(true);
  assert.equal(w.D.tapped.length, 2);
  w.D.net = "wifi";
  assert.equal((await w.tap("onTapImage", { id: "500", type: "attachment", index: 1 })).length, 1);
});

test("attachment-details: what Discord knows about a message's files", async () => {
  const w = await world("attachment-details");
  await w.menu({ attachments: [{ id: "1", filename: "cat.png", size: 2048, content_type: "image/png", width: 640, height: 480, description: "A cat", flags: 8, url: "https://cdn.discordapp.com/attachments/1/2/cat.png?ex=1" }, { id: "2", filename: "v.ogg", size: 3 * 1024 * 1024, content_type: "audio/ogg", duration_secs: 75.4, url: "https://cdn.discordapp.com/attachments/1/2/v.ogg" }] });
  await w.press("Attachment details");
  for (const part of [/cat\.png/, /image\/png/, /2 KB/, /640 × 480/, /A cat/, /Spoiler/, /v\.ogg/, /3 MB/, /1:15/]) assert.match(alert(w).message, part);
  await w.answer(true);
  assert.equal(w.D.copied, "https://cdn.discordapp.com/attachments/1/2/cat.png?ex=1\nhttps://cdn.discordapp.com/attachments/1/2/v.ogg");
  assert.deepEqual(await labels(w, w.message({ id: "2" })), []);
});

test("badges-in-chat: the first badge of a loaded profile next to the name", async () => {
  const w = await world("badges-in-chat");
  w.D.profiles = { 200: { badges: [{ id: "legacy_username", icon: "aaa", description: "Was known as" }, { id: "hypesquad_house_1", icon: "bbb", description: "HypeSquad Bravery" }] } };
  assert.deepEqual(plain(w.row(w.message({ id: "500" })).message.roleIcon), { source: "https://cdn.discordapp.com/badge-icons/bbb.png", name: "HypeSquad Bravery", size: 18, alt: "HypeSquad Bravery" });
  assert.equal(w.row(w.message({ id: "501", author: "300" })).message.roleIcon, undefined);
  const all = await world("badges-in-chat", { hidden: "" });
  all.D.profiles = w.D.profiles;
  assert.equal(all.row(all.message({ id: "500" })).message.roleIcon.name, "Was known as");
});

const ICS = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Raid\\, part 2\r\nDTSTART:20260301T180000Z\r\nDTEND:20260301T193000Z\r\nLOCATION:Ada's\r\nDESCRIPTION:Bring a very lo\r\n ng rope\\nand water\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Later\r\nDTSTART;VALUE=DATE:20260302\r\nEND:VEVENT\r\nEND:VCALENDAR";
const FILES = { id: 6002, code: `var D = globalThis.__test.discord; exports.writeFile = function (dir, path, text, how) { D.written = [dir, path, text, how]; return Promise.resolve("file:/cache/" + path); }; /* as Discord's own: with the scheme */ exports.moveFile = exports.removeFile = exports.clearFolder = function () {};` };
const UPLOADS = { id: 6003, code: `var D = globalThis.__test.discord; exports.addFile = function (o) { D.added = o; }; exports.popFirstFile = function () {};` };
test("calendar-files: reads an invite, and makes one", async () => {
  const w = await world("calendar-files", {}, { fetch: answers({ "raid.ics": ICS }), modules: [FILES, UPLOADS] });
  await w.menu({ attachments: [{ id: "1", filename: "raid.ics", size: 400, content_type: "text/calendar", url: "https://cdn.discordapp.com/attachments/1/2/raid.ics" }] });
  await w.press("Show event");
  assert.equal(alert(w).title, "Raid, part 2");
  assert.match(alert(w).message, /Ada's/);
  assert.match(alert(w).message, /very long rope\nand water/);
  assert.match(alert(w).message, /1 more/);
  await w.answer(true);
  assert.deepEqual(Array.from(w.T.opened), ["https://cdn.discordapp.com/attachments/1/2/raid.ics"]);
  await w.command("event", { title: "Tea; and cake", start: "2026-05-01 15:30", minutes: "45", location: "Here" });
  assert.match(w.D.written[2], /SUMMARY:Tea\\; and cake\r\n/);
  assert.match(w.D.written[2], /LOCATION:Here\r\n/);
  const [from, to] = ["DTSTART", "DTEND"].map((k) => w.D.written[2].match(new RegExp(k + ":(\\d{8}T\\d{6})Z"))[1]);
  assert.equal(from, new Date(2026, 4, 1, 15, 30).toISOString().replace(/[-:]|\.\d+Z/g, ""));
  assert.equal(to, new Date(2026, 4, 1, 16, 15).toISOString().replace(/[-:]|\.\d+Z/g, ""));
  assert.equal(w.D.added.channelId, "10");
  assert.equal(w.D.added.file.filename, "Tea and cake.ics");
  assert.match(w.D.added.file.uri, /^file:\/cache\/fushicho-event-\d+\.ics$/);
  assert.match(await said(w, "event", { title: "x", start: "someday" }), /15:30/);
});

test("copy-command-mentions: the clickable mention of the command an app answered", async () => {
  const w = await world("copy-command-mentions");
  w.D.http = (verb, o) => ({ ok: true, body: { application_commands: o.url === "/guilds/1/application-command-index" ? [{ id: "888", name: "tag", application_id: "77" }, { id: "999", name: "tag", application_id: "78" }] : [] } });
  await w.menu({ applicationId: "78", interactionMetadata: { name: "tag get" }, interaction: { name: "tag get", type: 2 } });
  await w.press("Copy command mention");
  assert.equal(w.D.copied, "</tag get:999>");
  await w.menu(w.message({ id: "2", applicationId: "79", interaction: { name: "gone", type: 2 } }));
  await w.press("Copy command mention");
  assert.match(w.toasts().at(-1), /not find/);
  assert.deepEqual(await labels(w, w.message({ id: "3" })), []);
  await w.menu(w.message({ id: "4", interaction: { name: "tag", type: 2 }, author: { id: "77", username: "bot", bot: true } }));
  await w.press("Copy command mention");
  assert.equal(w.D.copied, "</tag:888>", "an older message names only its author");
});

const RATES = [["USD", 1.1], ["GBP", 0.85], ["PLN", 4.25], ["JPY", 160]].map(([quote, rate]) => ({ date: "2026-12-24", base: "EUR", quote, rate }));
test("currency-conversions: prices also in your currency", async () => {
  const asked = [];
  const w = await world("currency-conversions", { currency: "EUR" }, { fetch: answers({ "frankfurter": RATES }, asked) });
  w.row({ content: "$25" });
  await w.settle();
  const shown = (content) => w.rowText(w.message({ id: "500", content })).replace(/\u00a0/g, " ");
  assert.equal(shown("costs $25 now"), "costs $25 (≈ €22.73) now");
  assert.equal(shown("1.200,50 PLN or 3k USD"), "1.200,50 PLN (≈ €282.47) or 3k USD (≈ €2,727.27)");
  for (const same of ["€25", "`$25`", "https://a.example/$25", "a$b", "$HOME", "25", "$25x"]) assert.equal(shown(same), same);
  assert.equal(asked.length, 1, "the rates are kept");
});

test("custom-timestamps: your own format for today and for before", async () => {
  const w = await world("custom-timestamps", { today: "HH.mm.ss", older: "YYYY/MM/DD" });
  const now = new Date();
  assert.match(w.row(w.message({ id: "500", timestamp: now })).message.timestamp, /^\d\d\.\d\d\.\d\d$/);
  assert.equal(w.row(w.message({ id: "501", timestamp: new Date(2024, 2, 5, 14, 7) })).message.timestamp, "2024/03/05");
});

const WORD = [{ word: "rope", phonetic: "/rəʊp/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "Thick strings twisted together.", example: "a coil of rope" }, { definition: "b" }, { definition: "c" }, { definition: "d" }] }] }];
test("dictionary: looks words up, from a message too, and keeps the ones you save", async () => {
  const fetch = answers({ "dictionaryapi.dev/api/v2/entries/en/rope": WORD, "wiktionary.org/api/rest_v1/page/definition/zorp": { en: [{ partOfSpeech: "Verb", definitions: [{ definition: "To <a href=\"x\">move</a> oddly." }] }] } });
  const w = await world("dictionary", {}, { fetch });
  await w.command("define", { word: "Rope" });
  assert.match(alert(w).title, /rope.*\/rəʊp\//);
  assert.match(alert(w).message, /noun\n1\. Thick strings twisted together\.\n.*a coil of rope/);
  assert.doesNotMatch(alert(w).message, /4\. d/);
  await w.answer(true);
  assert.match(await said(w, "vocabulary"), /\*\*rope\*\*: Thick strings/);
  await w.command("define", { word: "zorp" });
  assert.match(alert(w).message, /To move oddly\./);
  await w.menu({ content: "The rope, the ROPE and https://a.example/x <@200> `zorp`" });
  await w.press("Define words");
  assert.match(plain(w.D.local).at(-1).content, /`the` `rope` `and` `zorp`$/);
  const before = w.alerts().length;
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "rope" } })).length, 0);
  assert.equal(w.alerts().length, before + 1);
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "other" } })).length, 1, "other code stays Discord's");
  await w.command("define", { word: "qqqq" });
  assert.match(w.toasts().at(-1), /not in/);
});

test("edit-diff-preview: shows what an edit changes before it is saved", async () => {
  const w = await world("edit-diff-preview", { length: 20 });
  w.message({ id: "501", content: "one two three four five six", author: ME });
  const edit = w.edit("one two 3 four five six seven");
  await w.settle();
  assert.equal(w.D.edited.length, 0);
  assert.match(alert(w).message, /− three\n\+ 3/);
  assert.match(alert(w).message, /\+ seven/);
  await w.answer(true);
  await edit;
  assert.equal(w.D.edited.length, 1);
  w.edit("something else entirely, long");
  await w.settle();
  await w.answer(false);
  assert.equal(w.D.edited.length, 1);
  assert.deepEqual(calls(w, "startEditMessage").at(-1).slice(1), ["10", "501", "something else entirely, long"], "the edit is open again");
  w.message({ id: "501", content: "short", author: ME });
  await w.edit("shorter");
  assert.equal(w.D.edited.length, 2, "short ones are saved at once");
  w.message({ id: "501", content: "`a`", author: ME });
  w.edit("`b`");
  await w.settle();
  assert.equal(w.D.edited.length, 2, "code is always shown");
});

test("edit-messages-locally: another text for a message, on this phone only", async () => {
  const w = await world("edit-messages-locally");
  const m = w.message({ id: "500", content: "hello" });
  w.openChat();
  await w.menu(m);
  await w.press("Edit locally");
  assert.deepEqual(plain(w.D.inserted).at(-1), ["10", "hello"]);
  assert.equal(await w.send("goodbye **you**"), null, "isn't sent");
  await w.draw();
  assert.equal(textOf(w.chat.rows["500"].message.content), "goodbye **you**");
  assert.equal(m.content, "hello");
  assert.equal(await w.send("hi"), "hi", "only the next message is taken");
  await w.menu(m);
  await w.press("Restore text");
  await w.draw();
  assert.equal(textOf(w.chat.rows["500"].message.content), "hello");
  assert.deepEqual(await labels(w, m), ["Edit locally"]);
});

test("flight-status: where a flight in a message is now", async () => {
  const fetch = answers({ "callsign/BAW123": { ac: [{ alt_baro: 35040, gs: 451.6, track: 91, baro_rate: 0, t: "A320", r: "G-EUUU" }] }, "callsign/DLH4AB": { ac: [] } });
  const w = await world("flight-status", {}, { fetch });
  await w.menu({ content: "I'm on BA123, or DLH4AB. Not XX99 or A4" });
  await w.press("Flight status");
  assert.match(alert(w).message, /BA123.*35,000 ft.*452 kn.*E.*A320.*G-EUUU/s);
  assert.match(alert(w).message, /DLH4AB.*not in the air/s);
  await w.answer(true);
  assert.deepEqual(Array.from(w.T.opened), ["https://www.flightradar24.com/data/flights/ba123"]);
  assert.deepEqual(await labels(w, w.message({ id: "2", content: "room AB12, ZZ 5, iso UTF8" })), []);
});

test("follow-up-inbox: messages to answer later, until you do", async () => {
  const w = await world("follow-up-inbox");
  const m = w.message({ id: "500", content: "what do you   think?" });
  await w.menu(m);
  await w.press("Answer later");
  const list = await said(w, "follow-ups");
  assert.match(list, /Ada\*\* in #general.*: what do you think\?/);
  assert.match(list, /https:\/\/discord\.com\/channels\/1\/10\/500/);
  assert.deepEqual(await labels(w, m), ["Done, nothing to answer"]);
  await send(w, { type: "MESSAGE_CREATE", message: { id: "900", channel_id: "10", content: "I do", author: { id: "300" }, message_reference: { message_id: "500" } } });
  assert.match(await said(w, "follow-ups"), /Ada/, "somebody else answered");
  await send(w, { type: "MESSAGE_CREATE", message: { id: "901", channel_id: "10", content: "I do", author: { id: ME }, message_reference: { message_id: "500" } } });
  assert.match(await said(w, "follow-ups"), /Nothing/);
});

test("follow-voice-user: goes where a friend goes", async () => {
  const w = await world("follow-voice-user", { leave: true });
  const moves = () => calls(w, "selectVoiceChannel").map((c) => c[1]);
  w.D.voice = { 200: { userId: "200", channelId: "40" } };
  assert.match(await said(w, "follow", { user: "300" }), /friend/);
  await w.command("follow", { user: "200" });
  assert.deepEqual(moves(), ["40"]);
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: "300", channelId: "42" }, { userId: "200", channelId: "41" }] });
  assert.deepEqual(moves(), ["40", "41"]);
  w.D.voiceChannelId = "41";
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: "200", channelId: "41", selfMute: true }] });
  assert.deepEqual(moves(), ["40", "41"], "muting isn't moving");
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: "200", channelId: null }] });
  assert.deepEqual(moves(), ["40", "41", null]);
  await w.command("unfollow");
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: "200", channelId: "40" }] });
  assert.equal(moves().length, 3);
});

test("friend-markers and friends-since: who your friends are, and since when", async () => {
  const w = await world("friend-markers");
  assert.equal(w.row(w.message({ id: "500" })).message.tagText, "Friend");
  assert.equal(w.row(w.message({ id: "501", author: "300" })).message.tagText, "APP", "a bot, as Discord marks it");
  const since = await world("friends-since");
  await since.menu(since.message({ id: "500" }));
  await since.press("Friends since 6 May 2021");
  assert.equal(since.D.copied, "6 May 2021");
  assert.deepEqual(await labels(since, since.message({ id: "501", author: "300" })), []);
  assert.match(await said(since, "friends-since", { user: "200" }), /Ada.*6 May 2021/);
});

test("image-alt-text: what people wrote about their pictures, in the message", async () => {
  const w = await world("image-alt-text");
  const row = w.row({ content: "look", attachments: [{ id: "1", description: "A cat\non a mat" }, { id: "2", description: null }, { id: "3", description: "x".repeat(600) }] }).message;
  assert.equal(row.content.at(-1).type, "em");
  assert.match(textOf(row.content), /^look\nAlt text: A cat\non a mat\nAlt text: x{500}…$/);
  assert.equal(w.rowText({ content: "plain" }), "plain");
});

test("last-message-date: when somebody last wrote here", async () => {
  const w = await world("last-message-date");
  const at = new Date(Date.now() - 3 * 86400000).toISOString();
  w.D.http = (verb, o) => ({ ok: true, body: { messages: /guilds\/1\/messages\/search/.test(o.url) && String((o.query || {}).author_id) === "200" ? [[{ id: "777", channel_id: "11", timestamp: at }]] : [] } });
  await w.menu(w.message({ id: "500" }));
  await w.press("Last message");
  assert.match(alert(w).message, /3 days ago in #off-topic/);
  await w.answer(true);
  assert.equal(calls(w, "jumpToMessage").at(-1)[1].messageId, "777");
  assert.match(await said(w, "last-message", { user: "300" }), /no message/i);
});

test("map-previews: a small map for a place", async () => {
  const w = await world("map-previews");
  const maps = (content) => plain(w.row({ content }).message.embeds || []).map((e) => e.image.url);
  assert.match(maps("meet at 52.5163, 13.3777")[0], /ll=13\.3777,52\.5163&z=15.*size=600,300/);
  assert.match(maps("https://www.google.com/maps/@40.7,-74.01,12.4z")[0], /ll=-74\.01,40\.7&z=12/);
  assert.match(maps("https://www.openstreetmap.org/#map=17/1.5/2.5")[0], /ll=2\.5,1\.5&z=17/);
  assert.match(maps("https://maps.apple.com/?ll=1.5,2.5")[0], /ll=2\.5,1\.5/);
  assert.equal(maps("1.5000, 2.5000 3.5000, 4.5000 5.5000, 6.5000").length, 2);
  for (const none of ["1.5, 2.5", "95.0000, 10.0000", "version 1.234,5.678.9", "https://example.com/@40.7,-74.01,12z"]) assert.deepEqual(maps(none), [], none);
});

test("math-notation: TeX as signs you can read", async () => {
  const w = await world("math-notation");
  const shown = (content) => w.rowText(w.message({ id: "500", content }));
  assert.equal(shown("so $x^2 + \\sqrt{y} \\leq \\pi$ holds"), "so x² + √y ≤ π holds");
  assert.equal(shown("\\(\\frac{a+b}{2}\\)"), "(a+b)/2");
  assert.equal(shown("$$\\sum_{i=0}^{n} a_i$$"), "∑ᵢ₌₀ⁿ aᵢ");
  assert.equal(shown("$\\vec{v} \\in \\mathbb{R}^{n}$ and $e^{Q}$"), "v⃗ ∈ ℝⁿ and e^Q");
  for (const same of ["$5 and $6", "`$x^2$`", "https://a.example/$x^2$", "a \\ b", "$x$"]) assert.equal(shown(same), same);
});

test("message-burst: what you send right after your last message goes into it", async () => {
  const w = await world("message-burst");
  const mine = (o) => w.message({ id: "700", author: ME, content: "one", state: "SENT", timestamp: new Date(), ...o });
  mine();
  assert.equal(await w.send("two"), null);
  assert.deepEqual(plain(w.D.edited).at(-1), { channelId: "10", id: "700", content: "one\ntwo" });
  assert.equal(await w.send("answer", { messageReference: { message_id: "1" } }), "answer", "replies stay replies");
  mine({ timestamp: new Date(Date.now() - 5000) });
  assert.equal(await w.send("late"), "late");
  mine({ attachments: [{ id: "1" }] });
  assert.equal(await w.send("file"), "file");
  mine({ content: "x".repeat(1999) });
  assert.equal(await w.send("long"), "long", "too long together");
  mine({ state: "SENDING" });
  assert.equal(await w.send("soon"), "soon");
  mine();
  w.message({ id: "701", author: "200", content: "hey" });
  assert.equal(await w.send("three"), "three", "somebody wrote in between");
});

test("message-delivery-receipts: marks on what you send", async () => {
  const w = await world("message-delivery-receipts");
  const mark = (o) => w.rowText(w.message({ id: "700", author: ME, content: "hi", ...o })).slice(2).trim();
  assert.equal(mark({ state: "SENDING" }), "🕓");
  assert.equal(mark({ state: "SEND_FAILED" }), "⚠");
  assert.equal(mark({ state: "SENT", nonce: "55" }), "", "sent before, or elsewhere");
  await send(w, { type: "MESSAGE_CREATE", optimistic: true, message: { id: "55", nonce: "55", channel_id: "10", content: "hi", author: { id: ME } } });
  assert.equal(mark({ state: "SENT", nonce: "55" }), "✓");
  assert.equal(w.rowText(w.message({ id: "701", content: "hi", state: "SENT" })), "hi");
  const all = await world("message-delivery-receipts", { all: true });
  assert.match(all.rowText(all.message({ id: "700", author: ME, content: "hi", state: "SENT" })), /✓/);
});

test("new-member-sprout: who joined in the last week", async () => {
  const w = await world("new-member-sprout");
  w.D.guilds["1"].joinedAt = "2020-01-01";
  w.D.members["1:200"].joinedAt = new Date(Date.now() - 2 * 86400000).toISOString();
  const icon = () => plain(w.row(w.message({ id: "500" })).message.roleIcon || null);
  assert.deepEqual(icon(), { name: "New here", size: 18, unicodeEmoji: "🌱", alt: "New here" });
  w.D.members["1:200"].flags = 1;
  assert.equal(icon(), null, "came back");
  w.D.members["1:200"].flags = 0;
  w.D.members["1:200"].joinedAt = "2020-01-02T03:04:05.000Z";
  assert.equal(icon(), null);
});

const POLLS = { id: 6006, code: "var D = __test.discord; D.polls = {}; exports.getPollState = function (c, m) { return D.polls[m]; }; exports.updatePollState = function (c, m, fn) { D.polls[m] = fn(D.polls[m]); }; exports.clearPollState = function () {};" };
test("poll-results: how a poll stands before you vote", async () => {
  const w = await world("poll-results", {}, { modules: [POLLS] });
  const poll = (o) => ({ question: { text: "?" }, expiry: "2099-01-01T00:00:00Z", results: { is_finalized: false, answer_counts: [{ id: 1, count: 2, me_voted: false }] }, ...o });
  await send(w, { type: "LOAD_MESSAGES_SUCCESS", channelId: "10", messages: [{ id: "1", channel_id: "10", poll: poll() }, { id: "2", channel_id: "10", poll: poll({ expiry: "2020-01-01T00:00:00Z" }) }, { id: "3", channel_id: "10", poll: poll({ results: { answer_counts: [{ me_voted: true }] } }) }, { id: "4", channel_id: "10" }] });
  await send(w, { type: "MESSAGE_CREATE", channelId: "10", message: { id: "5", channel_id: "10", poll: poll({ results: null }), author: { id: "200" } } });
  assert.deepEqual(Object.keys(w.D.polls), ["1", "5"]);
  assert.equal(w.D.polls["1"].showResults, true);
  assert.equal(w.D.polls["1"].selectedAnswerIds.size, 0);
  assert.equal(w.D.polls["1"].channelId, "10");
});

test("pronoundb: pronouns people set at PronounDB, asked for together", async () => {
  const asked = [];
  const w = await world("pronoundb", {}, { fetch: answers({ "pronoundb.org": { 200: { sets: { en: ["she", "they"] } }, 100: { sets: { en: ["any"] } } } }, asked) });
  const a = w.message({ id: "500" });
  const b = w.message({ id: "501", author: ME });
  const c = w.message({ id: "502", author: "200" });
  w.openChat();
  await w.pass(3000);
  await w.draw();
  assert.match(w.chat.rows["500"].message.timestamp, / • she\/they$/);
  assert.match(w.chat.rows["501"].message.timestamp, / • Any pronouns$/);
  assert.equal(asked.length, 1);
  assert.match(asked[0][0], /ids=(200(,|%2C)100|100(,|%2C)200)/);
  w.D.profiles = { 200: { pronouns: "it/its" } };
  assert.match(w.row(a).message.timestamp, /she\/they$/);
  const own = await world("pronoundb", { first: "Discord", capital: true }, { fetch: answers({ "pronoundb.org": { 200: { sets: { en: ["he"] } } } }) });
  own.row(own.message({ id: "500" }));
  await own.pass(3000);
  assert.match(own.row(own.message({ id: "500" })).message.timestamp, / • He\/Him$/);
  own.D.profiles = { 200: { pronouns: "it/its" } };
  assert.match(own.row(own.message({ id: "500" })).message.timestamp, / • it\/its$/);
});

test("pronoundb and timezones: a site that can't be reached is asked again a minute later", async () => {
  for (const [name, answer] of [["pronoundb", { 200: { sets: { en: ["he"] } } }], ["timezones", { timezone: "Asia/Tokyo" }]]) {
    let online = false;
    let asked = 0;
    const w = await world(name, {}, { fetch: () => { asked++; return online ? Promise.resolve(reply(answer)) : Promise.reject(new Error("no network")); } });
    const time = () => w.row(w.message({ id: "500", timestamp: new Date("2024-03-05T14:07:09Z") })).message.timestamp;
    time();
    await w.wait(3000);
    time();
    await w.wait(3000);
    assert.equal(asked, 1, name);
    online = true;
    await w.wait(60000);
    time();
    await w.wait(3000);
    assert.match(time(), / • /, name);
    assert.equal(asked, 2, name);
  }
});

const ALERTS = { id: 6007, code: "var D = __test.discord; D.asked = []; exports.openLazy = exports.close = exports.confirm = function () {}; exports.show = function (o) { D.asked.push(o.title); };" };
const TEXTS = { id: 6008, code: "exports.intl = { string: function (m) { return m; } }; exports.t = { xwMqD7: 'Nachricht löschen' }; exports.getSystemLocale = function () { return 'de-DE'; };" };
test("quick-delete: no question before a message is deleted", async () => {
  const w = await world("quick-delete", {}, { modules: [ALERTS, TEXTS] });
  const alerts = w.run("(function () { return fushicho.metro.findByProps('openLazy', 'show', 'confirm'); })()");
  let done = 0;
  alerts.show({ title: "Nachricht löschen", onConfirm: () => { done++; } });
  assert.equal(done, 1);
  assert.deepEqual(plain(w.D.asked), []);
  alerts.show({ title: "Server verlassen", onConfirm: () => { done++; } });
  assert.equal(done, 1);
  assert.deepEqual(plain(w.D.asked), ["Server verlassen"]);
});

test("reply-jump-back: the button back to the answer you tapped", async () => {
  const w = await world("reply-jump-back");
  const jump = (o) => { w.find("jumpToMessage").jumpToMessage(o); return calls(w, "jumpToMessage").at(-1)[1].returnMessageId; };
  assert.equal(jump({ channelId: "10", messageId: "1" }), undefined);
  await w.tap("onTapMessageReply", { originId: "500" });
  assert.equal(jump({ channelId: "10", messageId: "1" }), "500");
  assert.equal(jump({ channelId: "10", messageId: "2" }), undefined, "only for that jump");
  await w.tap("onTapMessageReply", { originId: "500" });
  assert.equal(jump({ channelId: "11", messageId: "1" }), undefined, "in another channel");
});

test("run-code-blocks: what a message's code prints", async () => {
  const asked = [];
  const fetch = answers({ "/languages": [{ id: "python", defaultCompiler: "python315" }], "/compiler/python315/compile": { code: 0, didExecute: true, stdout: [{ text: "\u001b[1m2\u001b[0m" }], stderr: [{ text: "warned" }] } }, asked);
  const w = await world("run-code-blocks", {}, { fetch });
  await w.menu({ content: "try\n```py\nprint(1+1)\n```" });
  await w.press("Run code");
  assert.equal(alert(w).message, "2\nwarned");
  const sent = JSON.parse(asked.at(-1)[1].body);
  assert.equal(sent.source, "print(1+1)\n");
  assert.equal(sent.options.compilerOptions.executorRequest, true);
  await w.answer(true);
  assert.equal(w.D.copied, "2\nwarned");
  assert.deepEqual(await labels(w, w.message({ id: "2", content: "```\nplain\n``` ```brainfuck\n+\n```" })), []);
});

test("show-roles-in-chat: everybody's highest role as a tag in its color", async () => {
  const w = await world("show-roles-in-chat");
  w.D.guilds["1"].roles["88"] = { id: "88", name: "Pale", color: 0xffffcc, position: 9 };
  const tag = (o) => plain(w.row(w.message({ id: "500", ...o })).message.connectionsRoleTag || null);
  assert.equal(tag().name, "Mods");
  w.D.members["1:200"].roles = ["77", "88"];
  assert.deepEqual(tag(), { id: "88", name: "Pale", backgroundColor: 0xffffffcc | 0, iconColor: 0xffffffcc | 0 });
  assert.equal(tag({ channel_id: "20" }), null, "direct messages have none");
  const open = (roleId) => { w.D.sheet = null; w.find("openLazy").openLazy(Promise.resolve({}), "ConnectionsRoleMessageBadgeActionSheet", { guildId: "1", roleId }); return !!w.D.sheet; };
  assert.equal(open("88"), false, "no page about linked roles for an ordinary one");
  w.D.guilds["1"].roles["88"].tags = { guild_connections: null };
  assert.equal(open("88"), true);
  const only = await world("show-roles-in-chat", { colored: true });
  only.D.guilds["1"].roles["88"] = { id: "88", name: "Plain", color: 0, position: 9 };
  only.D.members["1:200"].roles = ["88"];
  assert.equal(only.row(only.message({ id: "500" })).message.connectionsRoleTag, undefined);
});

test("song-link-converter: opens a song where you listen", async () => {
  const html = '<html><meta property="og:title" content="Don&#x27;t Stop &amp; Go"/><meta property="og:description" content="Ada &amp; Co · Album · Song · 2020"/></html>';
  const w = await world("song-link-converter", { service: "Deezer" }, { fetch: answers({ "open.spotify.com/track": html, "itunes.apple.com/lookup?id=22": { results: [{ trackName: "Tune", artistName: "Bob" }] }, "api.deezer.com": { title: "x", artist: { name: "y" } } }) });
  assert.equal((await w.tap("onTapLink", link("https://open.spotify.com/intl-de/track/abc123?si=1"))).length, 0);
  assert.equal(w.T.opened.at(-1), "https://www.deezer.com/search/" + encodeURIComponent("Ada & Co Don't Stop & Go"));
  assert.equal((await w.tap("onTapLink", link("https://music.apple.com/us/album/name/11?i=22"))).length, 0);
  assert.equal(w.T.opened.at(-1), "https://www.deezer.com/search/Bob%20Tune");
  assert.equal((await w.tap("onTapLink", link("https://www.deezer.com/track/5"))).length, 1, "yours already");
  assert.equal((await w.tap("onTapLink", link("https://open.spotify.com/playlist/5"))).length, 1, "not a song");
  assert.equal((await w.tap("onTapLink", link("https://music.youtube.com/watch?v=gone"))).length, 1, "not found: as it was");
});

test("timezones: somebody's local time next to their messages", async () => {
  const asked = [];
  const w = await world("timezones", { clock: "24 hours" }, { fetch: answers({ "get?id=200": { user: { id: "200" }, timezone: "Asia/Tokyo" } }, asked) });
  const row = (o) => w.row(w.message({ id: "500", timestamp: new Date("2024-03-05T14:07:09Z"), ...o })).message.timestamp;
  row();
  await w.pass(2000);
  assert.match(row(), / • 23:07$/);
  row(); row();
  assert.equal(asked.length, 1);
  assert.doesNotMatch(row({ author: "300" }), /•/, "a bot");
  await w.command("timezone", { user: "200", zone: "America/New_York" });
  assert.match(row(), / • 09:07$/);
  assert.match(await said(w, "timezone", { user: "200" }), /Ada.*\d\d:\d\d.*America\/New_York/);
  assert.match(await said(w, "timezone", { user: "200", zone: "Mars/Base" }), /Europe\/Berlin/);
  const off = await world("timezones", { database: false }, { fetch: answers({}, asked) });
  off.row(off.message({ id: "500" }));
  await off.pass(2000);
  assert.equal(asked.length, 1, "nobody is asked");
});

test("twitch-live-badges: whether a linked channel is live", async () => {
  const w = await world("twitch-live-badges", {}, { fetch: answers({ "uptime/ada": "1 hour, 4 minutes, 3 seconds", "uptime/bob": "bob is offline" }) });
  const embed = (name) => ({ url: "https://www.twitch.tv/" + name, provider: { name: "Twitch" }, rawTitle: "x" });
  const embeds = [embed("Ada"), embed("bob"), embed("directory"), { url: "https://a.example", provider: { name: "Other" } }];
  const names = () => plain(w.row(w.message({ id: "500", embeds })).message.embeds).map((e) => e.provider.name);
  assert.deepEqual(names(), ["Twitch", "Twitch", "Twitch", "Other"]);
  await w.settle();
  assert.deepEqual(names(), ["Twitch · Live for 1 h 4 min", "Twitch · Offline", "Twitch", "Other"]);
  assert.equal(embeds[0].provider.name, "Twitch");
});

test("undo-send: a few seconds to take a message back", async () => {
  const w = await world("undo-send", { seconds: 3 });
  const first = w.send("one");
  await w.settle();
  const note = calls(w, "receiveMessage").at(-1);
  assert.match(note[2].content, /`Undo`/);
  assert.equal(w.D.sent.length, 0);
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "Undo" } })).length, 0);
  await first;
  assert.equal(w.D.sent.length, 0);
  assert.deepEqual(plain(w.D.inserted).at(-1), ["10", "one"]);
  assert.ok(w.D.dispatched.some((e) => e.type === "MESSAGE_DELETE" && e.id === note[2].id), "the line goes away");
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "Undo" } })).length, 1, "nothing to undo");
  w.send("two");
  await w.pass(4000);
  assert.deepEqual(plain(w.D.sent).map((s) => s.content), ["two"]);
  w.send("three");
  await w.settle();
  w.stop();
  await w.settle();
  assert.equal(w.D.sent.length, 2, "turned off meanwhile: it still goes out");
});

test("wait-for-slot: joins a full voice channel once somebody leaves", async () => {
  const w = await world("wait-for-slot");
  w.D.channels["40"] = { id: "40", type: 2, guild_id: "1", name: "Lounge", userLimit: 2 };
  w.D.voice = { 200: { userId: "200", channelId: "40" }, 300: { userId: "300", channelId: "40" } };
  const moves = () => calls(w, "selectVoiceChannel").map((c) => c[1]);
  assert.match(await said(w, "wait-for-slot", { channel: "10" }), /voice/);
  await w.command("wait-for-slot", { channel: "40" });
  assert.deepEqual(moves(), []);
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [] });
  assert.deepEqual(moves(), []);
  delete w.D.voice["300"];
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [] });
  assert.deepEqual(moves(), ["40"]);
  await send(w, { type: "VOICE_STATE_UPDATES", voiceStates: [] });
  assert.equal(moves().length, 1);
});

/** A small zip: local headers are left out, only the list at its end counts. */
function zip(files) {
  const parts = files.map(([name, size]) => {
    const n = Buffer.from(name);
    const b = Buffer.alloc(46);
    b.writeUInt32LE(0x02014b50, 0); b.writeUInt32LE(size, 24); b.writeUInt16LE(n.length, 28);
    return Buffer.concat([b, n]);
  });
  const list = Buffer.concat(parts);
  const before = Buffer.alloc(300, 7);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(before.length, 16);
  return Buffer.concat([before, list, end]);
}
test("zip-preview: what is in an archive, from its end alone", async () => {
  const file = zip([["mod/readme.txt", 2048], ["mod/ünïcode.js", 10], ["mod/", 0], ["mod/big.bin", 5 * 1024 * 1024]]);
  const ranges = [];
  const serve = (whole) => (url, o) => {
    ranges.push(o.headers.Range);
    const from = whole ? 0 : Math.max(0, file.length - Number(/bytes=-(\d+)/.exec(o.headers.Range)[1]));
    const cut = file.subarray(from);
    return Promise.resolve({ status: whole ? 200 : 206, arrayBuffer: () => Promise.resolve(cut.buffer.slice(cut.byteOffset, cut.byteOffset + cut.length)) });
  };
  for (const whole of [true, false]) {
    const w = await world("zip-preview", {}, { fetch: serve(whole) });
    await w.menu({ attachments: [{ id: "1", filename: "mod.jar", size: file.length, url: "https://cdn.discordapp.com/attachments/1/2/mod.jar" }] });
    await w.press("Show files in mod.jar");
    assert.match(alert(w).message, /^readme\.txt  2 KB\nünïcode\.js  10 bytes\nbig\.bin  5 MB$/m);
    assert.match(alert(w).message, /3 files in mod\//);
  }
  assert.ok(ranges.every((r) => /^bytes=-\d+$/.test(r)));
  const bad = await world("zip-preview", {}, { fetch: () => Promise.resolve({ status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(50)) }) });
  await bad.menu({ attachments: [{ id: "1", filename: "a.zip", size: 50, url: "https://cdn.discordapp.com/attachments/1/2/a.zip" }] });
  await bad.press("Show files in a.zip");
  assert.match(bad.toasts().at(-1), /isn't a zip/);
  assert.deepEqual(await labels(bad, bad.message({ id: "2", attachments: [{ id: "1", filename: "a.zip", size: 99 * 1024 * 1024, url: "https://x.example/a.zip" }] })), []);
});

test("tap-to-copy-code: one tap copies", async () => {
  const w = await world("tap-to-copy-code");
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "npm install" } })).length, 0);
  assert.equal(w.D.copied, "npm install");
  assert.match(w.toasts().at(-1), /npm install/);
});

test("tap-to-copy-code leaves the words of other plugins to them", async () => {
  const w = await world("tap-to-copy-code", {}, { also: { "unbound-undo-send": { seconds: 3 } } });
  w.send("one");
  await w.settle();
  await w.tap("onTapInlineCode", { node: { content: "Undo" } });
  assert.deepEqual(plain(w.D.inserted), [["10", "one"]]);
  assert.equal(w.D.copied, null);
});

const INVITES = { id: 6009, code: "exports.useInvitesDisabledPermission = function () { return false; }; exports.useInvitesDisabled = function () {};" };
test("show-hidden-things: timeouts and paused invites, also without the permission", async () => {
  const w = await world("show-hidden-things", {}, { modules: [INVITES] });
  const row = () => w.row(w.message({ id: "500" })).message.communicationDisabled;
  assert.equal(row(), undefined);
  w.D.members["1:200"].communicationDisabledUntil = new Date(Date.now() + 60000).toISOString();
  assert.equal(row(), true);
  w.D.members["1:200"].communicationDisabledUntil = new Date(Date.now() - 60000).toISOString();
  assert.equal(row(), undefined);
  assert.equal(w.find("useInvitesDisabledPermission").useInvitesDisabledPermission(), true);
  const off = await world("show-hidden-things", { invites: false }, { modules: [INVITES] });
  assert.equal(off.find("useInvitesDisabledPermission").useInvitesDisabledPermission(), false);
});

test("romanize: other scripts in Latin letters", async () => {
  const w = await world("romanize", {}, { fetch: answers({ "translate_a/single": [[[null, null, null, "Privet nǐ hǎo"]], null, "ru"] }) });
  await w.menu({ content: "Привет 你好" });
  await w.press("Romanize");
  assert.equal(alert(w).message, "Privet nǐ hǎo");
  const korean = async (text) => { await w.menu(w.message({ id: "500", content: text })); await w.press("Romanize"); return alert(w).message; };
  for (const [text, latin] of [["한국어", "hangugeo"], ["백마", "baengma"], ["신라", "silla"], ["종로", "jongno"], ["좋고", "joko"], ["같이", "gachi"], ["해돋이", "haedoji"], ["읽다 abc", "ikda abc"], ["별내", "byeollae"], ["놓다", "nota"], ["없었다", "eopseotda"]]) assert.equal(await korean(text), latin, text);
  assert.deepEqual(await labels(w, w.message({ id: "2", content: "Über café 123" })), []);
});

test("gif-paste: a picked GIF goes into the text box", async () => {
  const w = await world("gif-paste");
  assert.equal(await w.send("https://tenor.com/view/x", { location: "gif_reply" }), null);
  assert.deepEqual(plain(w.D.inserted).at(-1), ["10", "https://tenor.com/view/x "]);
  assert.equal(await w.send("https://tenor.com/view/x", { location: "chat_input" }), "https://tenor.com/view/x");
});

const REACTIONS = { id: 6012, code: "exports.addReaction = function (c, m, e) { __test.discord.calls.push(['addReaction', c, m, e]); }; exports.removeReaction = function () {};" };
test("better-plus-reacts: ++ and an emoji reacts to an older message", async () => {
  const w = await world("better-plus-reacts", {}, { modules: [REACTIONS] });
  ["1", "2", "3"].forEach((id) => w.message({ id, content: id }));
  assert.equal(await w.send("++\u{1F44D}"), null);
  assert.deepEqual(calls(w, "addReaction").at(-1).slice(1, 4), ["10", "2", { id: null, name: "\u{1F44D}", animated: false }]);
  assert.equal(await w.send("+++ <a:cat:123456789012345678> "), null);
  assert.deepEqual(calls(w, "addReaction").at(-1).slice(1, 4), ["10", "1", { id: "123456789012345678", name: "cat", animated: true }]);
  for (const same of ["++", "C++ \u{1F44D}", "++ok", "++++++\u{1F44D}", "++12"]) assert.equal(await w.send(same), same);
});

const HAPTICS = { id: 6010, code: "exports.HapticFeedbackTypes = { IMPACT_LIGHT: 1, IMPACT_MEDIUM: 2, IMPACT_HEAVY: 3 }; exports.triggerHapticFeedback = function (t) { var D = __test.discord; D.felt = (D.felt || []).concat(t); };" };
const MENTIONS = { id: 6011, code: "exports.isMentioned = function () {}; exports.isRawMessageMentioned = function (o) { return (o.rawMessage.mentions || []).some(function (m) { return m.id === o.userId; }); };" };
test("mention-haptics: a tap you feel for mentions and direct messages", async () => {
  const w = await world("mention-haptics", { strength: "Heavy" }, { modules: [HAPTICS, MENTIONS] });
  const arrive = async (o) => { const n = (w.D.felt || []).length; await send(w, { type: "MESSAGE_CREATE", message: { id: "1", channel_id: "11", author: { id: "200" }, ...o } }); return (w.D.felt || []).length - n; };
  assert.equal(await arrive({}), 0);
  assert.equal(await arrive({ mentions: [{ id: ME }] }), 1);
  assert.equal(await arrive({ channel_id: "20" }), 1);
  assert.equal(await arrive({ channel_id: "20", author: { id: ME } }), 0);
  assert.equal(await arrive({ channel_id: "10", mentions: [{ id: ME }] }), 0, "you are looking at it");
  assert.deepEqual(plain(w.D.felt), [3, 3]);
});
