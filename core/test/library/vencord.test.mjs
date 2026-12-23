// Library plugins after Vencord ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { atPath, discordWorld, textOf } from "../helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "vencord-" + name, settings, ...o });
const answers = (table) => (url) => {
  const hit = Object.keys(table).find((k) => String(url).includes(k));
  return Promise.resolve(hit ? { status: 200, text: () => Promise.resolve(typeof table[hit] === "string" ? table[hit] : JSON.stringify(table[hit])) } : { status: 404, text: () => Promise.resolve("") });
};

test("text-replace: plain and pattern rules, one per line, in order; a broken rule is left out", async () => {
  const w = await world("text-replace", { rules: "teh => the\n/(\\d+) ?usd/i => $$$1\nthe the => the\n/( => x\nomg =>\nbr => a\\nb" });
  assert.equal(await w.send("teh price is 5 USD"), "the price is $5");
  assert.equal(await w.send("teh teh cat"), "the cat");
  assert.equal(await w.send("omg hi"), "hi");
  assert.equal(await w.send("br"), "a\nb");
  assert.equal(await w.send("nothing"), "nothing");
});

test("unindent: code blocks lose the indentation all their lines share, tabs count as four spaces", async () => {
  const w = await world("unindent");
  assert.equal(await w.send("x ```js\n    if (a)\n\t\tb();\n\n    c```"), "x ```js\nif (a)\n    b();\n\nc```");
  assert.equal(await w.send("```    one line```"), "```    one line```");
  assert.equal(await w.send("    not code"), "    not code");
  assert.equal(await w.edit("```\n  a\n  b\n```"), "```\na\nb\n```");
});

test("custom-commands: /tags creates, lists and deletes; every tag is a command of its own, with its arguments", async () => {
  const w = await world("custom-commands");
  assert.match((await w.command("tags", { action: "create", name: "Hi", message: "Hello $name, $greeting(good day)!\\nBye" })).local[0], /\/hi/);
  assert.deepEqual(await w.command("hi", { name: "Ada" }), { sent: ["Hello Ada, good day!\nBye"], local: [] });
  assert.deepEqual(await w.command("hi", { name: "Ada", ephemeral: true }), { sent: [], local: ["Hello Ada, good day!\nBye"] });
  assert.match((await w.command("tags", { action: "list" })).local[0], /hi/);
  assert.match((await w.command("tags", { action: "create", name: "two words", message: "x" })).local[0], /letters/);
  assert.match((await w.command("tags", { action: "delete", name: "nope" })).local[0], /no/i);
  await w.command("tags", { action: "delete", name: "hi" });
  assert.deepEqual(w.commands(), ["tags"]);
  const again = await world("custom-commands", {}, { setup: "" });
  assert.match((await again.command("tags", { action: "list" })).local[0], /no tags/i);
});

test("spotify-share-commands: /track, /album and /artist send the link of what is playing", async () => {
  const w = await world("spotify-share-commands");
  assert.match((await w.command("track")).local[0], /not listening/i);
  w.D.track = { id: "T1", name: "Song", album: { id: "A1" }, artists: [{ id: "R1" }] };
  assert.deepEqual((await w.command("track", { message: "listen" })).sent, ["listen https://open.spotify.com/track/T1"]);
  assert.deepEqual((await w.command("album")).sent, ["https://open.spotify.com/album/A1"]);
  assert.deepEqual((await w.command("artist")).sent, ["https://open.spotify.com/artist/R1"]);
});

test("friend-invites: created, listed and revoked from one command, seen only by you", async () => {
  const invites = `module.exports = { createFriendInvite: function () { return Promise.resolve({ code: "abc", expires_at: "2030-01-01T00:00:00Z", max_uses: 5, uses: 0 }); },
    getAllFriendInvites: function () { return Promise.resolve(__test.discord.revoked ? [] : [{ code: "abc", expires_at: "2030-01-01T00:00:00Z", max_uses: 5, uses: 2 }]); }, revokeFriendInvites: function () { __test.discord.revoked = true; return Promise.resolve([]); } };`;
  const w = await world("friend-invites", {}, { modules: [{ id: 6000, code: invites }] });
  const made = await w.command("friendinvite", {});
  assert.deepEqual(made.sent, []);
  assert.match(made.local[0], /https:\/\/discord\.gg\/abc[\s\S]*<t:1893456000:R>/);
  assert.match((await w.command("friendinvite", { action: "view" })).local[0], /abc[\s\S]*2.*5/);
  assert.match((await w.command("friendinvite", { action: "revoke" })).local[0], /revoked/i);
  assert.match((await w.command("friendinvite", { action: "view" })).local[0], /no active/i);
});

test("anonymise-file-names: random, one name or the time; the ending and a spoiler mark stay", async () => {
  const upload = async (settings, filename) => {
    const w = await world("anonymise-file-names", settings);
    w.D.newUpload = filename;
    w.run(`new (fushicho.metro.findByProps("CloudUpload").CloudUpload)({ filename: __test.discord.newUpload, mimeType: "image/png" }).upload()`);
    return w.D.uploads[0];
  };
  assert.match(await upload({}, "holiday in Rome.png"), /^[A-Za-z0-9]{7}\.png$/);
  assert.match(await upload({ length: 12 }, "backup.tar.gz"), /^[A-Za-z0-9]{12}\.tar\.gz$/);
  assert.equal(await upload({ method: "same", name: "image" }, "me.jpeg"), "image.jpeg");
  assert.equal(await upload({ method: "same", name: "image" }, "SPOILER_me.jpeg"), "SPOILER_image.jpeg");
  assert.match(await upload({ method: "time" }, "noending"), /^\d{13,}$/);
  assert.equal(await upload({ on: false }, "me.png"), "me.png");
});

test("preview-message: /preview shows the text only to you", async () => {
  const w = await world("preview-message");
  assert.deepEqual(await w.command("preview", { message: "**hi**" }), { sent: [], local: ["**hi**"] });
});

test("dont-round-my-timestamps: Discord's dates round down while it is on", async () => {
  const w = await world("dont-round-my-timestamps", {}, { modules: [{ id: 6001, code: "module.exports = { isMoment: function () {}, relativeTimeRounding: function (f) { __test.discord.rounding = f; } };" }] });
  assert.equal(w.D.rounding(7.6), 7);
  w.stop();
  assert.equal(w.D.rounding(7.6), 8);
});

test("server-info: /serverinfo tells about the server, only to you", async () => {
  const w = await world("server-info");
  const { local, sent } = await w.command("serverinfo");
  assert.deepEqual(sent, []);
  assert.match(local[0], /Home/);
  assert.match(local[0], /Ada/, "the owner");
  assert.match(local[0], /<t:\d+:D>/);
  assert.match(local[0], /Channels: 2/);
  assert.match(local[0], /Roles: 1/);
  const dm = await w.command("serverinfo", {}, "20");
  assert.equal(dm.local.length, 1);
});

const GOOGLE = [[["Hello ", "Hallo "], ["world", "Welt"]], null, "de"];
test("translate: a message's translation shows under it; what you send is translated when you want that", async () => {
  const asked = [];
  const w = await world("translate", { mine: false }, { fetch: (url, o) => { asked.push(url + "&" + (o && o.body)); return answers({ "translate.googleapis.com": GOOGLE })(url, o); } });
  const m = w.message({ content: "Hallo Welt" });
  await w.menu(m);
  await w.press("Translate");
  assert.match(asked[0], /tl=en/);
  assert.match(asked[0], /q=Hallo%20Welt/);
  assert.match(w.rowText(m), /^Hallo Welt[\s\S]*Hello world[\s\S]*German|^Hallo Welt[\s\S]*Hello world/);
  assert.deepEqual(Object.keys(await w.menu(m)), ["Hide translation"]);
  await w.press("Hide translation");
  assert.equal(w.rowText(m), "Hallo Welt");
  assert.equal(await w.send("Hallo Welt"), "Hallo Welt");

  const mine = await world("translate", { mine: true, sendTo: "de" }, { fetch: (url) => answers({ "tl=de": [[["Hallo", "Hello"]], null, "en"] })(url) });
  assert.equal(await mine.send("Hello"), "Hallo");
  const down = await world("translate", { mine: true }, { fetch: answers({}) });
  assert.equal(await down.send("Hello"), null, "not sent in the wrong language");
  assert.deepEqual(plain(down.D.inserted), [["10", "Hello"]], "the text is back in the input");
});

test("irc-colors: a colour of their own for everyone, or only for those without one, or only in DMs", async () => {
  const w = await world("irc-colors");
  const color = (o, m) => o.row(o.message(m)).message.roleColor;
  const ada = color(w, { author: "200" });
  assert.equal(typeof ada, "number");
  assert.equal(color(w, { author: "200", content: "again" }), ada);
  assert.notEqual(color(w, { author: "300" }), ada);
  assert.equal(color(w, { author: "200", colorString: "#ff0000" }), ada);
  const plainOnly = await world("irc-colors", { onlyWithoutColor: true });
  assert.equal(color(plainOnly, { author: "200", colorString: "#ff0000" }), -65536);
  const dms = await world("irc-colors", { onlyInDms: true });
  assert.equal(color(dms, { author: "200" }), undefined);
  assert.equal(color(dms, { author: "200", channel_id: "20" }), ada);
});

test("show-me-your-name: username next to the nickname, in four ways, also in replies", async () => {
  const name = async (settings, m = { nick: "Countess" }, setup) => {
    const w = await world("show-me-your-name", settings);
    if (setup) setup(w);
    return w.row(w.message(m)).message;
  };
  assert.equal((await name({})).username, "ada (Countess)");
  assert.equal((await name({ mode: "nick-user" })).username, "Countess (ada)");
  assert.equal((await name({ mode: "user" })).username, "ada");
  assert.equal((await name({ mode: "nick" })).username, "Countess");
  assert.equal((await name({ displayNames: true })).username, "Ada (Countess)");
  const same = (w) => { w.D.users["200"].globalName = null; };
  assert.equal((await name({}, {}, same)).username, "ada", "one name isn't written twice");
  const friend = (w) => { w.D.friendNames = { 200: "Buddy" }; };
  assert.equal((await name({ mode: "nick" }, { channel_id: "20" }, friend)).username, "Buddy");
  assert.equal((await name({ mode: "nick" }, { nick: "Countess" }, friend)).username, "Countess");
  assert.equal((await name({ mode: "nick", friendNames: "always" }, { nick: "Countess" }, friend)).username, "Buddy");
  const reply = async (inReplies) => (await name({ inReplies }, { id: "601", messageReference: { message_id: "600" } }, (w) => { w.D.users["200"].globalName = "Lady"; w.message({ id: "600", author: "200" }); })).referencedMessage.message.username;
  assert.equal(await reply(true), "ada (Lady)");
  assert.equal(await reply(false), "Lady");
});

test("reply-timestamp: when the message a reply answers was sent", async () => {
  const w = await world("reply-timestamp");
  w.message({ id: "175928847299117063" });
  const row = w.row(w.message({ id: "601", messageReference: { message_id: "175928847299117063", channel_id: "10" } })).message;
  assert.match(row.referencedMessage.message.username, /^Ada · .*2016.* \d\d:\d\d$/);
  assert.equal(w.row(w.message({ id: "602" })).message.referencedMessage, undefined);
});

test("message-latency: marks messages that took long to arrive", async () => {
  const id = (ms) => String(BigInt(ms - 1420070400000) << 22n);
  const row = async (settings, late, author = "200") => {
    const w = await world("message-latency", settings);
    return w.row(w.message({ id: id(1.7e12 + late), nonce: id(1.7e12), author })).message.timestamp;
  };
  assert.match(await row({}, 5000), /5 s/);
  assert.match(await row({ millis: true }, 5250), /5\.25 s|5250 ms/);
  assert.equal(await row({}, 900), "Today at 12:00");
  assert.match(await row({ from: 0.5 }, 900), /late/);
  assert.equal(await row({ self: false }, 5000, "100"), "Today at 12:00");
  assert.match(await row({}, 100 * 3600e3), /^Today at 12:00$/, "a nonce that isn't a time is no latency");
});

test("hide-media: a message's pictures go and come back from its menu, also after a restart", async () => {
  const w = await world("hide-media");
  const m = w.message({ content: "look", attachments: [{ url: "a.png" }], embeds: [{ image: {} }] });
  await w.menu(m);
  await w.press("Hide media");
  let row = w.row(m).message;
  assert.equal(row.attachments.length + row.embeds.length, 0);
  assert.match(textOf(row.content), /look[\s\S]*hidden/i);
  await w.menu(m);
  await w.press("Show media");
  row = w.row(m).message;
  assert.equal(row.attachments.length, 1);
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "501", content: "text" }))), []);
  const again = await world("hide-media", { hidden: ["500"] });
  assert.equal(again.row(again.message({ attachments: [{ url: "a.png" }] })).message.attachments.length, 0);
});

test("blur-nsfw: pictures in age-restricted channels start covered", async () => {
  const w = await world("blur-nsfw");
  const cover = (channel_id) => w.row(w.message({ channel_id, attachments: [{ url: "a.png" }] })).message.attachments[0].isSpoiler;
  assert.equal(cover("11"), true);
  assert.equal(cover("10"), undefined);
});

test("image-link: a link to a picture stays readable", async () => {
  const w = await world("image-link", {}, { modules: [{ id: 6020, code: "module.exports = { hasOnlySimpleEmbed: function () { return true; }, isSingleLinkContent: function () { return true; } };" }] });
  assert.equal(w.find("hasOnlySimpleEmbed").hasOnlySimpleEmbed(), false);
});

test("unsuppress-embeds: embeds go and come back for everyone, where you may", async () => {
  const w = await world("unsuppress-embeds");
  await w.menu(w.message({ author: "100", flags: 4 }));
  await w.press("Unsuppress embeds");
  assert.deepEqual(plain(w.D.calls.find((c) => c[0] === "http.patch")[1]), { url: "/channels/10/messages/500", body: { flags: 0 } });
  await w.menu(w.message({ author: "100", flags: 64, embeds: [{}] }));
  await w.press("Suppress embeds");
  assert.deepEqual(plain(w.D.calls.filter((c) => c[0] === "http.patch").at(-1)[1].body), { flags: 68 });
  w.D.permissions = false;
  assert.deepEqual(Object.keys(await w.menu(w.message({ author: "200", embeds: [{}] }))), []);
  assert.deepEqual(Object.keys(await w.menu(w.message({ author: "100" }))), [], "nothing to suppress");
});

test("reveal-all-spoilers: one message's spoilers, from its menu", async () => {
  const w = await world("reveal-all-spoilers");
  const m = w.message({ content: "||a|| ||b||", nodes: [{ type: "spoiler", content: [{ type: "text", content: "a" }] }], attachments: [{ url: "x", isSpoiler: true, spoiler: "SPOILER" }] });
  assert.equal(w.row(m).message.content[0].type, "spoiler");
  await w.menu(m);
  await w.press("Reveal spoilers");
  assert.equal(JSON.stringify(w.row(m).message.content).includes("spoiler"), false);
  assert.equal(w.row(m).message.attachments[0].isSpoiler, false);
  assert.deepEqual(Object.keys(await w.menu(w.message({ id: "501", content: "none" }))), []);
});

test("i-love-spam, no-unblock-to-jump, no-pending-count: Discord's own checks are answered", async () => {
  const spam = await world("i-love-spam", {}, { modules: [atPath(6021, "modules/messages/isSpam.tsx", "exports.isSpam = function () { return true; }; exports.isSpammer = function () { return true; }")] });
  assert.equal(spam.find("isSpammer").isSpam(), false);
  assert.equal(spam.find("isSpammer").isSpammer(), false);
  const jump = await world("no-unblock-to-jump", {}, { modules: [atPath(6022, "modules/messages/validateJumpWithAlert.tsx", "exports.default = function () { return false; }; exports.marker = 1")] });
  assert.equal(jump.find("marker").default(), true);
  const count = await world("no-pending-count", { friends: true, messages: false });
  assert.equal(count.find("getPendingCount").getPendingCount(), 0);
  assert.equal(count.find("getMessageRequestsCount").getMessageRequestsCount(), 4);
  assert.equal((await world("no-pending-count")).find("getMessageRequestsCount").getMessageRequestsCount(), 0);
});

test("copy-user-urls and reverse-image-search: from a message's menu", async () => {
  const w = await world("copy-user-urls");
  await w.menu(w.message({}));
  await w.press("Copy user URL");
  assert.equal(w.D.copied, "https://discord.com/users/200");
  const img = await world("reverse-image-search", { engine: "yandex" });
  await img.menu(img.message({ attachments: [{ url: "https://cdn.example/a b.png", content_type: "image/png" }] }));
  await img.press("Search image");
  assert.equal(img.T.opened.at(-1), "https://yandex.com/images/search?rpt=imageview&url=https%3A%2F%2Fcdn.example%2Fa%20b.png");
  assert.deepEqual(Object.keys(await img.menu(img.message({ id: "501", attachments: [{ url: "https://x/a.zip", content_type: "application/zip" }] }))), []);
});
