// Library plugins after Vencord ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { atPath, discordWorld, textOf } from "../helpers/discord.mjs";
import { LIBRARY } from "../helpers/library-probe.mjs";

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
  assert.match((await w.command("tags", { action: "create", name: "Hi", message: "Hello {{Name}}, {{greeting = good day}}!\\nBye for $5" })).local[0], /\/hi/);
  assert.deepEqual(await w.command("hi", { name: "Ada" }), { sent: ["Hello Ada, good day!\nBye for $5"], local: [] });
  assert.deepEqual(await w.command("hi", { name: "Ada", ephemeral: true }), { sent: [], local: ["Hello Ada, good day!\nBye for $5"] });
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
  assert.match(await upload({ length: 60 }, "holiday in Rome.png"), /^[0-9bcdfghjklmnpqrstvwxyz]{60}\.png$/, "no vowels, so no words by accident");
  assert.match(await upload({}, "holiday in Rome.png"), /^\w{7}\.png$/);
  assert.match(await upload({ length: 12 }, "backup.tar.gz"), /^[A-Za-z0-9]{12}\.tar\.gz$/);
  assert.equal(await upload({ method: "same", name: "image" }, "me.jpeg"), "image.jpeg");
  assert.equal(await upload({ method: "same", name: "image" }, "SPOILER_me.jpeg"), "SPOILER_image.jpeg");
  assert.match(await upload({ method: "time" }, "noending"), /^\d{13,}$/);
  assert.equal(await upload({ on: false }, "me.png"), "me.png");
});

test("preview-message: /preview shows the text only to you", async () => {
  const w = await world("preview-message");
  assert.deepEqual((await w.command("preview", { message: "**hi**" })).sent, []);
  const [, channelId, shown] = plain(w.D.calls.find((c) => c[0] === "receiveMessage"));
  assert.deepEqual([channelId, shown.content, shown.author.id, shown.author.bot, shown.flags], ["10", "**hi**", "100", false, 64], "it looks like your own message");
  const old = await world("preview-message", {}, { without: [5042] });
  assert.deepEqual(await old.command("preview", { message: "**hi**" }), { sent: [], local: ["**hi**"] });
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
  assert.equal(await row({}, 1600), "Today at 12:00 · sent 2 s late", "in whole seconds, as it is shown");
  assert.equal(await row({}, 125000), "Today at 12:00 · sent 2 min 5 s late");
  assert.equal(await row({}, -5000), "Today at 12:00 · clock 5 s ahead");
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
  assert.equal(textOf(row.content), "look");
  assert.equal(row.edited, "media hidden", "small and muted after the text");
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
  assert.equal(w.D.copied, "<https://discord.com/users/200>", "in <>, so it shows no preview where it is pasted");
  assert.deepEqual(Object.keys(await w.menu(w.message({ author: "300", webhookId: "300" }))), ["Copy user URL"], "a bot's answer to a command");
  assert.deepEqual(Object.keys(await w.menu(w.message({ author: { id: "9", username: "Hook", bot: true, discriminator: "0000" }, webhookId: "9" }))), []);
  const img = await world("reverse-image-search", { engine: "yandex" });
  await img.menu(img.message({ attachments: [{ url: "https://cdn.example/a b.png", content_type: "image/png" }] }));
  await img.press("Search image");
  assert.equal(img.T.opened.at(-1), "https://yandex.com/images/search?rpt=imageview&url=https%3A%2F%2Fcdn.example%2Fa%20b.png");
  assert.deepEqual(Object.keys(await img.menu(img.message({ id: "501", attachments: [{ url: "https://x/a.zip", content_type: "application/zip" }] }))), []);
});

const calls = (w, name) => plain(w.D.calls.filter((c) => c[0] === name).map((c) => c.slice(1)));

test("relationship-notifier: tells who removed you and what you were removed from, not what you did yourself", async () => {
  const w = await world("relationship-notifier");
  const title = () => w.alerts().at(-1)?.title;
  await w.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { type: 1, id: "200" } });
  assert.equal(title(), "Ada (ada) removed you as a friend");
  await w.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { type: 3, id: "300" } });
  assert.equal(title(), "bob took back their friend request");
  await w.dispatch({ type: "GUILD_DELETE", guild: { id: "1", unavailable: true } });
  assert.equal(w.alerts().length, 2, "a server that is down isn't gone");
  await w.dispatch({ type: "GUILD_DELETE", guild: { id: "1" } });
  assert.equal(title(), "You are no longer in the server Home");
  await w.dispatch({ type: "CHANNEL_DELETE", channel: { id: "30", type: 3 } });
  assert.equal(title(), "You are no longer in the group Friends");
  const own = await world("relationship-notifier");
  await own.request("del", { url: "/users/@me/relationships/200" });
  await own.request("del", { url: "/users/@me/guilds/1" });
  await own.request("del", { url: "/channels/30" });
  await own.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { type: 1, id: "200" } });
  await own.dispatch({ type: "GUILD_DELETE", guild: { id: "1" } });
  await own.dispatch({ type: "CHANNEL_DELETE", channel: { id: "30", type: 3 } });
  assert.equal(own.alerts().length, 0);
  const off = await world("relationship-notifier", { friends: false, asWindow: false });
  await off.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { type: 1, id: "200" } });
  await off.dispatch({ type: "GUILD_DELETE", guild: { id: "1" } });
  assert.equal(off.alerts().length, 0);
  assert.deepEqual(off.toasts(), ["You are no longer in the server Home"]);
});

test("relationship-notifier: also what happened while Discord was closed", async () => {
  const seen = { friends: { 200: "Ada", 999: "Old friend" }, guilds: { 1: "Home", 9: "Old server", 8: "Down now" } };
  const w = await world("relationship-notifier", { seen }, { setup: "__test.discord.unavailable = { 8: true };" });
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  assert.equal(w.alerts().length, 1);
  assert.match(w.alerts()[0].message, /Old friend[\s\S]*Old server/);
  assert.doesNotMatch(w.alerts()[0].message, /Ada|Home|Down/);
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  assert.equal(w.alerts().length, 1, "said once");
  const first = await world("relationship-notifier");
  await first.dispatch({ type: "CONNECTION_OPEN" });
  await first.pass(6000);
  assert.equal(first.alerts().length, 0, "nothing to compare with yet");
});

test("new-guild-settings: a server you join is muted the way you set", async () => {
  const w = await world("new-guild-settings");
  await w.dispatch({ type: "INVITE_ACCEPT_SUCCESS", invite: { new_member: false, guild: { id: "1" } } });
  assert.deepEqual(calls(w, "updateGuildNotificationSettings"), []);
  await w.dispatch({ type: "INVITE_ACCEPT_SUCCESS", invite: { new_member: true, guild: { id: "1" } } });
  await w.dispatch({ type: "INVITE_ACCEPT_SUCCESS", invite: { new_member: true, guild: { id: "1" } } });
  assert.deepEqual(calls(w, "updateGuildNotificationSettings"), [["1", { muted: true, suppress_everyone: true, suppress_roles: true, mute_scheduled_events: true, notify_highlights: 1 }]]);
  assert.deepEqual(calls(w, "toggleShowAllChannels"), [["1"]]);
  const own = await world("new-guild-settings", { mute: false, messages: 1, everyone: false, showAll: false });
  assert.match((await own.command("serverdefaults")).local[0], /Home/);
  assert.deepEqual(calls(own, "updateGuildNotificationSettings")[0], ["1", { muted: false, suppress_everyone: false, suppress_roles: true, mute_scheduled_events: true, notify_highlights: 1, message_notifications: 1 }]);
  assert.deepEqual(calls(own, "toggleShowAllChannels"), []);
  assert.match((await own.command("serverdefaults", {}, "20")).local[0], /server/);
});

test("streamer-mode-on-stream: on with your stream, off after it", async () => {
  const w = await world("streamer-mode-on-stream");
  const modes = () => plain(w.D.dispatched.filter((e) => e.type === "STREAMER_MODE_UPDATE").map((e) => [e.key, e.value]));
  await w.dispatch({ type: "STREAM_CREATE", streamKey: "guild:1:12:200" });
  await w.pass(1000);
  assert.deepEqual(modes(), []);
  await w.dispatch({ type: "STREAM_CREATE", streamKey: "guild:1:12:100" });
  await w.pass(1000);
  await w.dispatch({ type: "STREAM_DELETE", streamKey: "guild:1:12:100" });
  await w.pass(1000);
  assert.deepEqual(modes(), [["enabled", true], ["enabled", false]]);
});

test("custom-rpc: your own activity, kept up with the settings, gone with the plugin", async () => {
  const w = await world("custom-rpc", { name: "Chess", kind: 0, details: "Thinking", appId: "5", largeImage: "board", buttonText: "Watch", buttonUrl: "https://example.com" });
  const shown = () => plain(w.D.dispatched.filter((e) => e.type === "LOCAL_ACTIVITY_UPDATE").map((e) => e.activity));
  await w.pass(1000);
  assert.deepEqual(shown(), [{ application_id: "5", name: "Chess", type: 0, flags: 1, details: "Thinking", assets: { large_image: "mp:5/board" }, buttons: ["Watch"], metadata: { button_urls: ["https://example.com"] } }]);
  await w.pass(20000);
  assert.equal(shown().length, 1, "only sent again when it changed");
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(1000);
  assert.equal(shown().length, 2);
  w.stop();
  await w.settle();
  assert.equal(shown().at(-1), null);
  const none = await world("custom-rpc", {});
  await none.pass(1000);
  assert.equal(none.D.dispatched.length, 0, "without a name there is nothing to show");
});

test("keep-current-channel: the channel you were in opens again", async () => {
  const w = await world("keep-current-channel");
  await w.dispatch({ type: "CHANNEL_SELECT", channelId: "11", guildId: "1" });
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(3000);
  assert.deepEqual(calls(w, "transitionToChannel"), [["11"]], "remembered");
  const next = await world("keep-current-channel", { last: "11" });
  await next.dispatch({ type: "CONNECTION_OPEN" });
  await next.pass(1000);
  assert.deepEqual(calls(next, "transitionToChannel"), [["11"]]);
  await next.dispatch({ type: "CONNECTION_OPEN" });
  await next.pass(1000);
  assert.equal(calls(next, "transitionToChannel").length, 1, "a lost connection doesn't move you");
  await next.dispatch({ type: "LOGOUT", isSwitchingAccount: true });
  await next.dispatch({ type: "CHANNEL_SELECT", channelId: "20" });
  await next.dispatch({ type: "CONNECTION_OPEN" });
  await next.pass(1000);
  assert.deepEqual(calls(next, "transitionToChannel"), [["11"], ["11"]]);
  const gone = await world("keep-current-channel", { last: "404" });
  await gone.dispatch({ type: "CONNECTION_OPEN" });
  await gone.pass(1000);
  assert.deepEqual(calls(gone, "transitionToChannel"), []);
});

test("user-messages-pronouns: pronouns Discord has loaded, next to the time", async () => {
  const w = await world("user-messages-pronouns", {}, { setup: `__test.discord.profiles = { 200: { pronouns: "They/Them" } }; __test.discord.memberProfiles = {};` });
  assert.equal(w.row(w.message({ author: "200" })).message.timestamp, "Today at 12:00 · they/them");
  assert.equal(w.row(w.message({ author: "300" })).message.timestamp, "Today at 12:00");
  w.D.memberProfiles["1:200"] = { pronouns: "ey/em" };
  assert.equal(w.row(w.message({ author: "200" })).message.timestamp, "Today at 12:00 · ey/em");
});

// A forwarded message has no text or media of its own: they are in a snapshot of the original.
const forward = (inside, more) => ({ content: "", messageSnapshots: [{ message: { content: "", attachments: [], embeds: [], ...inside } }], ...more });

test("hide-media, reveal-all-spoilers, reverse-image-search and translate work on forwarded messages", async () => {
  const picture = { url: "https://cdn.example/a.png", filename: "a.png", content_type: "image/png" };
  const hide = await world("hide-media");
  const m = hide.message(forward({ attachments: [picture], embeds: [{ image: {} }] }));
  await hide.menu(m);
  await hide.press("Hide media");
  const inside = hide.row(m).message.messageSnapshots[0].message;
  assert.equal(inside.attachments.length + inside.embeds.length, 0);

  const reveal = await world("reveal-all-spoilers");
  const s = reveal.message(forward({ content: "||a||", nodes: [{ type: "spoiler", content: [{ type: "text", content: "a" }] }] }));
  await reveal.menu(s);
  await reveal.press("Reveal spoilers");
  assert.equal(JSON.stringify(reveal.row(s).message.messageSnapshots).includes("spoiler"), false);

  const search = await world("reverse-image-search");
  await search.menu(search.message(forward({ attachments: [picture] })));
  await search.press("Search image");
  assert.match(search.T.opened.at(-1), /a\.png$/);

  const bodies = [];
  const t = await world("translate", {}, { fetch: (url, o) => { bodies.push(o.body); return answers({ "translate.googleapis.com": GOOGLE })(url, o); } });
  const f = t.message(forward({ content: "Hallo Welt" }));
  await t.menu(f);
  await t.press("Translate");
  assert.deepEqual(bodies, ["q=Hallo%20Welt"]);
  assert.match(t.rowText(f), /Hello world/);
});

test("unsuppress-embeds and view-raw work on forwarded messages", async () => {
  const w = await world("unsuppress-embeds");
  await w.menu(w.message(forward({ embeds: [{}] }, { author: "100" })));
  await w.press("Suppress embeds");
  assert.deepEqual(plain(w.D.calls.find((c) => c[0] === "http.patch")[1].body), { flags: 4 });
  const raw = await world("view-raw");
  await raw.menu(raw.message(forward({ content: "**hi**" })));
  await raw.press("View raw text");
  assert.equal(raw.alerts().at(-1).message, "**hi**");
});

test("view-raw: your own copied data has no fields that are about your account only", async () => {
  const w = await world("view-raw");
  const m = w.message({ author: { id: "100", username: "me", storeCountry: "XX", personalConnectionId: "p1" } });
  await w.menu(m);
  await w.press("Copy raw data");
  assert.doesNotMatch(w.D.copied, /storeCountry|personalConnectionId/);
});

test("reveal-all-spoilers: two bars that cover nothing are no spoiler", async () => {
  const w = await world("reveal-all-spoilers");
  assert.deepEqual(Object.keys(await w.menu(w.message({ content: "if (a || b) c();" }))), []);
});

test("message-logger: a message that is edited all the time doesn't fill the screen or the memory", async () => {
  const w = await world("message-logger");
  const m = w.message({ content: "tick 0" });
  for (let i = 1; i <= 200; i++) {
    await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "500", channel_id: "10", content: "tick " + i, edited_timestamp: "2024-03-05T15:00:00Z" } });
    m.content = "tick " + i;
  }
  const lines = w.row(m).message.content.map(textOf);
  assert.ok(lines.length <= 30, lines.length + " lines");
  assert.equal(lines.at(-2), "tick 199 (edited)", "the latest ones stay");
});

test("message-latency: bots are left out, and a row without a time gets no \"undefined\"", async () => {
  const id = (ms) => String(BigInt(ms - 1420070400000) << 22n);
  const w = await world("message-latency");
  const late = (m) => w.row(w.message({ id: id(1.7e12 + 5000), nonce: id(1.7e12), ...m })).message.timestamp;
  assert.equal(late({ author: "300" }), "Today at 12:00", "a bot's nonce is no sending time");
  assert.equal(late({ noTime: true }), undefined, "one grouped under another has no time to put it next to, as in the original");
});

test("user-messages-pronouns: a row without a time stays without; line breaks in pronouns are left out", async () => {
  const w = await world("user-messages-pronouns", {}, { setup: `__test.discord.profiles = { 200: { pronouns: " they\\nthem " } };` });
  assert.equal(w.row(w.message({ noTime: true })).message.timestamp, undefined);
  assert.equal(w.row(w.message({})).message.timestamp, "Today at 12:00 · they them");
});

test("show-me-your-name keeps the time that reply-timestamp puts after a name", async () => {
  const w = await world("reply-timestamp", {}, { also: { "vencord-show-me-your-name": { inReplies: true, mode: "user" } } });
  w.message({ id: "175928847299117063" });
  const name = () => w.row(w.message({ id: "601", messageReference: { message_id: "175928847299117063", channel_id: "10" } })).message.referencedMessage.message.username;
  assert.match(name(), /^ada · .*2016/);
  w.fushicho.plugins.stop("vencord-reply-timestamp");
  w.fushicho.plugins.start("vencord-reply-timestamp");
  assert.match(name(), /^ada · .*2016/);
});

test("relationship-notifier: every account has its own friends and servers", async () => {
  const w = await world("relationship-notifier");
  const { friends, guilds } = w.D;
  const use = async (me) => {
    w.D.me = me;
    w.D.friends = me === "100" ? friends : {};
    w.D.guilds = me === "100" ? guilds : {};
    await w.dispatch({ type: "LOGOUT", isSwitchingAccount: true });
    await w.dispatch({ type: "CONNECTION_OPEN" });
    await w.pass(6000);
  };
  await use("100");
  await use("300");
  await use("100");
  assert.deepEqual(plain(w.alerts()).map((a) => a.message), []);
  await use("300");
  delete friends["200"];
  await use("100");
  assert.equal(w.alerts().length, 1);
  assert.match(w.alerts()[0].message, /Ada/);
});

test("relationship-notifier: groups that went while Discord was closed", async () => {
  const seen = { friends: {}, guilds: {}, groups: { 30: "Friends", 31: "Old group" } };
  const w = await world("relationship-notifier", { seen });
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  assert.equal(w.alerts().length, 1);
  assert.match(w.alerts()[0].message, /Old group/);
  assert.doesNotMatch(w.alerts()[0].message, /Friends/);
  const off = await world("relationship-notifier", { seen, groups: false });
  await off.dispatch({ type: "CONNECTION_OPEN" });
  await off.pass(6000);
  assert.equal(off.alerts().length, 0);
});

test("relationship-notifier: a server you only looked at isn't one you are removed from", async () => {
  const w = await world("relationship-notifier");
  w.D.guilds["5"] = { id: "5", name: "Only looked" };
  await w.dispatch({ type: "GUILD_CREATE", guild: { id: "5" } });
  await w.pass(6000);
  await w.dispatch({ type: "GUILD_DELETE", guild: { id: "5" } });
  delete w.D.guilds["5"];
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  assert.deepEqual(plain(w.alerts()).map((a) => a.title), []);
});

test("relationship-notifier: a removal is remembered at once, so closing Discord right after it changes nothing", async () => {
  const w = await world("relationship-notifier");
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  await w.request("del", { url: "/users/@me/relationships/200" });
  await w.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { type: 1, id: "200" } });
  w.D.friends = {};
  await w.pass(2000);
  const next = await world("relationship-notifier", w.savedConfig().plugins.settings["vencord-relationship-notifier"], { setup: "__test.discord.friends = {};" });
  await next.dispatch({ type: "CONNECTION_OPEN" });
  await next.pass(6000);
  assert.deepEqual(plain(next.alerts()), []);
});

test("relationship-notifier: a server that is down for a while isn't forgotten", async () => {
  const w = await world("relationship-notifier");
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  w.D.unavailable = { 1: true };
  await w.dispatch({ type: "GUILD_DELETE", guild: { id: "1", unavailable: true } });
  w.D.guilds = {};
  await w.pass(6000);
  assert.deepEqual(plain(w.savedConfig().plugins.settings["vencord-relationship-notifier"]["seen:100"].guilds), { 1: "Home" });
});

test("relationship-notifier: what version 1.0.0 remembered is taken over once", async () => {
  const seen = { friends: { 200: "Ada", 999: "Old friend" }, guilds: { 1: "Home" } };
  const w = await world("relationship-notifier", { seen });
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(6000);
  assert.match(w.alerts()[0].message, /Old friend/);
  const kept = w.savedConfig().plugins.settings["vencord-relationship-notifier"];
  assert.equal(kept.seen, undefined);
  assert.deepEqual(Object.keys(kept["seen:100"].friends), ["200"]);
});

test("new-guild-settings: also a server that had to let you in first", async () => {
  const w = await world("new-guild-settings");
  const answer = (user_id, status) => w.dispatch({ type: "GUILD_JOIN_REQUEST_UPDATE", guildId: "1", status, request: { user_id } });
  await answer("100", "SUBMITTED");
  await answer("200", "APPROVED");
  assert.equal(calls(w, "updateGuildNotificationSettings").length, 0);
  await answer("100", "APPROVED");
  assert.equal(calls(w, "updateGuildNotificationSettings").length, 1);
});

test("blur-nsfw: a picture you revealed stays revealed, whichever plugin started first", async () => {
  const w = await world("blur-nsfw", {}, { also: { "vencord-reveal-all-spoilers": {} } });
  w.fushicho.plugins.stop("vencord-blur-nsfw");
  w.fushicho.plugins.start("vencord-blur-nsfw");
  const m = w.message({ channel_id: "11", content: "||a||", attachments: [{ url: "a.png" }] });
  assert.equal(w.row(m).message.attachments[0].isSpoiler, true);
  await w.menu(m);
  await w.press("Reveal spoilers");
  assert.equal(w.row(m).message.attachments[0].isSpoiler, false);
});

test("translate: \"@silent\" isn't text to translate, or the message would notify people", async () => {
  const bodies = [];
  const w = await world("translate", { mine: true, sendTo: "de" }, { fetch: (url, o) => { bodies.push(o.body); return answers({ "tl=de": [[["Hallo", "Hello"]], null, "en"] })(url); } });
  assert.equal(await w.send("@silent Hello"), "@silent Hallo");
  assert.deepEqual(bodies, ["q=Hello"]);
});

test("reveal-all-spoilers: a picture Discord marks as a spoiler (flags & 8)", async () => {
  const w = await world("reveal-all-spoilers");
  const m = w.message({ content: "", attachments: [{ id: "1", url: "a.png", filename: "a.png", flags: 8 }] });
  assert.equal(w.row(m).message.attachments[0].isSpoiler, true);
  await w.menu(m);
  await w.press("Reveal spoilers");
  const [a] = w.row(m).message.attachments;
  assert.equal(!a.isSpoiler && !a.spoiler && !(a.flags & 8), true);
  assert.equal(w.D.messages["500"].attachments[0].flags, 8, "Discord's own message stays as it is");
});

test("show-me-your-name: a system row without a name stays without", async () => {
  const w = await world("show-me-your-name");
  assert.equal(w.row(w.message({ type: 7 })).message.username, undefined);
});

/** That plugin next to an open chat with these messages. */
async function open(name, settings, messages, o) {
  const w = await world(name, settings, o);
  messages.forEach((m, i) => w.message({ id: String(500 + i), ...m }));
  w.openChat();
  w.onScreen = () => Object.keys(w.chat.rows).sort();
  w.shown = (id) => w.chat.rows[id].message;
  return w;
}

test("custom-commands: tags from version 1.0.0 with $word are taken over", async () => {
  const w = await world("custom-commands", { tags: { hi: "Hello $name, $greeting(good day)! $ephemeral" } });
  assert.deepEqual((await w.command("hi", { name: "Ada" })).sent, ["Hello Ada, good day! $ephemeral"]);
  const saved = async () => { await w.pass(2000); return w.savedConfig().plugins.settings["vencord-custom-commands"]; };
  assert.equal((await saved()).tags.hi, "Hello {{name}}, {{greeting=good day}}! $ephemeral");
  await w.command("tags", { action: "create", name: "price", message: "costs $much" });
  const again = await world("custom-commands", await saved());
  assert.deepEqual((await again.command("price")).sent, ["costs $much"], "only once: a $ is an ordinary sign now");
});

test("custom-rpc: links on the lines and pictures, a party and your own times; a changed setting shows at once", async () => {
  const w = await world("custom-rpc", { name: "Chess", details: "A", detailsUrl: "https://a.example", state: "B", stateUrl: "nonsense", largeImage: "board", largeUrl: "https://b.example", partySize: 2, partyMax: 4, time: "custom", startTime: "1700000000000", endTime: "x" });
  const shown = () => plain(w.D.dispatched.filter((e) => e.type === "LOCAL_ACTIVITY_UPDATE").map((e) => e.activity));
  await w.pass(1000);
  const a = shown()[0];
  assert.deepEqual([a.details_url, a.state_url, a.assets.large_url, a.party, a.timestamps], ["https://a.example", undefined, "https://b.example", { size: [2, 4] }, { start: 1700000000000 }]);
});

test("blur-nsfw: channels and categories you name stay as they are", async () => {
  const cover = async (except) => {
    const w = await world("blur-nsfw", { except });
    w.D.channels["11"].parent_id = "9";
    return w.row(w.message({ channel_id: "11", attachments: [{ url: "a.png" }] })).message.attachments[0].isSpoiler;
  };
  assert.equal(await cover(""), true);
  assert.equal(await cover("5, 11"), undefined);
  assert.equal(await cover("9"), undefined);
});

test("irc-colors: a word of your own deals the colours anew", async () => {
  const color = async (seed) => { const w = await world("irc-colors", seed === undefined ? {} : { seed }); return w.row(w.message({})).message.roleColor; };
  assert.equal(await color(""), await color());
  assert.notEqual(await color("x"), await color());
});

test("image-link: the open chat is drawn again when it is turned on or off; i-love-spam changes nothing there", async () => {
  const modules = [atPath(6021, "modules/messages/isSpam.tsx", "exports.isSpam = function () { return true; }; exports.isSpammer = function () { return true; }"), { id: 6020, code: "module.exports = { hasOnlySimpleEmbed: function () { return true; }, isSingleLinkContent: function () { return true; } };" }];
  for (const [name, change] of [["i-love-spam", 0], ["image-link", 1]]) {
    const w = await open(name, {}, [{}, {}], { modules });
    w.fushicho.plugins.setEnabled("vencord-" + name, false);
    await w.draw();
    assert.equal(w.chat.changes.length, change, name);
    w.fushicho.plugins.setEnabled("vencord-" + name, true);
    await w.draw();
    assert.equal(w.chat.changes.length, 2 * change, name);
  }
});

test("no-blocked-messages: blocking, unblocking and the switches show in the open chat at once", async () => {
  const w = await open("no-blocked-messages", { ignored: false }, [{ author: "200" }, { author: "100" }, { author: "300" }]);
  const loads = () => calls(w, "fetchMessages").length;
  w.D.blocked["200"] = true;
  await w.dispatch({ type: "RELATIONSHIP_ADD", relationship: { id: "200", type: 2 } });
  await w.draw();
  assert.deepEqual(w.onScreen(), ["501", "502"]);
  assert.equal(loads(), 0);
  delete w.D.blocked["200"];
  await w.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { id: "200", type: 2 } });
  await w.draw();
  assert.equal(loads(), 1, "Discord loads what was left out");
});

test("message-logger: turned off, it lets Discord delete what it kept", async () => {
  const w = await open("message-logger", {}, [{}, { attachments: [{ id: "1", filename: "a.png", url: "a" }, { id: "2", filename: "b.png", url: "b" }] }]);
  await w.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "501", channel_id: "10", attachments: [{ id: "2", filename: "b.png", url: "b" }] } });
  await w.draw();
  assert.deepEqual(w.onScreen(), ["500", "501"]);
  assert.deepEqual(plain(w.shown("501").attachments.map((a) => a.id)), ["1", "2"], "a file taken out of a message stays too");
  assert.equal(w.shown("501").edited, "file deleted");
  w.stop();
  await w.draw();
  assert.deepEqual(w.onScreen(), ["501"]);
  assert.deepEqual(plain(w.shown("501").attachments.map((a) => a.id)), ["2"]);
});

test("message-logger: files taken out of a message can be let go, or not kept at all", async () => {
  const files = { attachments: [{ id: "1", filename: "a.png", url: "a" }] };
  const gone = () => ({ type: "MESSAGE_UPDATE", message: { id: "500", channel_id: "10", attachments: [] } });
  const w = await open("message-logger", {}, [files]);
  await w.dispatch(gone());
  await w.menu(w.D.messages["500"]);
  await w.press("Remove logged message");
  await w.draw();
  assert.equal(w.shown("500").attachments.length, 0);
  assert.equal(w.shown("500").edited, "");
  const off = await open("message-logger", { files: false }, [files]);
  await off.dispatch(gone());
  await off.draw();
  assert.equal(off.shown("500").attachments.length, 0);
});

test("message-logger: a new message can't take the place of an old one to wipe it", async () => {
  const w = await open("message-logger", {}, [{ content: "secret", state: "SENT" }]);
  const next = (id, nonce, author) => w.dispatch({ type: "MESSAGE_CREATE", channelId: "10", message: { id, nonce, channel_id: "10", content: ".", author: w.D.users[author] } });
  await next("600", "500", "200");
  assert.deepEqual(w.onScreen(), ["500", "600"]);
  w.message({ id: "700", author: "100", state: "SENDING" });
  await next("701", "700", "100");
  assert.deepEqual(w.onScreen(), ["500", "600", "701"], "your own message still replaces the one that was on its way");
});

test("reply-timestamp: only the time when both messages are of the same day", async () => {
  const w = await world("reply-timestamp");
  w.message({ id: "175928847299117063" });
  const at = new Date("2016-04-30T11:18:25.796Z");
  const name = (timestamp) => w.row(w.message({ id: "601", timestamp, messageReference: { message_id: "175928847299117063", channel_id: "10" } })).message.referencedMessage.message.username;
  assert.match(name(new Date(+at + 60000)), /^Ada · \d\d:\d\d$/);
  assert.match(name(new Date(+at + 3 * 864e5)), /2016/);
});

test("reverse-image-search: Bing too", async () => {
  const w = await world("reverse-image-search", { engine: "bing" });
  await w.menu(w.message({ attachments: [{ url: "https://cdn.example/a.png", content_type: "image/png" }] }));
  await w.press("Search image");
  assert.match(w.T.opened.at(-1), /^https:\/\/www\.bing\.com\/.*imgurl:https%3A%2F%2Fcdn\.example%2Fa\.png$/);
});

test("server-info: also the language and how strictly members are checked", async () => {
  const w = await world("server-info");
  Object.assign(w.D.guilds["1"], { preferredLocale: "en-GB", verificationLevel: 2 });
  const [text] = (await w.command("serverinfo")).local;
  assert.match(text, /en-GB/);
  assert.match(text, /Verification level: Medium/);
});

test("streamer-mode-on-stream: turned off while you stream, it turns streamer mode off", async () => {
  const w = await world("streamer-mode-on-stream");
  const modes = () => plain(w.D.dispatched.filter((e) => e.type === "STREAMER_MODE_UPDATE").map((e) => e.value));
  w.stop();
  assert.deepEqual(modes(), [], "but only if it had turned it on");
  w.fushicho.plugins.start("vencord-streamer-mode-on-stream");
  await w.dispatch({ type: "STREAM_CREATE", streamKey: "guild:1:12:100" });
  await w.pass(1000);
  w.stop();
  assert.deepEqual(modes(), [true, false]);
});

test("text-replace: a rule with a space at its ends also finds the first and last word", async () => {
  const w = await world("text-replace", { rules: " u  =>  you " });
  assert.equal(await w.send("u and u"), "you and you");
  assert.equal(await w.send("ufo"), "ufo");
});

test("translate: under the message, with the language small and muted; also what AutoMod caught", async () => {
  const w = await open("translate", {}, [{ content: "Hallo Welt" }, { content: "", type: 24, embeds: [{ type: "auto_moderation_message", rawDescription: "Hallo Welt" }] }], { fetch: answers({ "translate.googleapis.com": GOOGLE }) });
  for (const id of ["500", "501"]) {
    await w.menu(w.D.messages[id]);
    await w.press("Translate");
    await w.draw();
  }
  assert.deepEqual(plain(w.shown("500").content).map((n) => [n.type, textOf(n.content)]), [["text", "Hallo Welt"], ["text", "\nHello world"], ["subtext", "(translated from German)"]]);
  assert.deepEqual(plain(w.shown("501").content).map((n) => [n.type, textOf(n.content)]), [["text", "Hello world"], ["subtext", "(translated from German)"]]);
});

test("unindent: also the code blocks you read", async () => {
  const w = await open("unindent", {}, [{ nodes: [{ type: "text", content: "  a" }, { type: "blockQuote", content: [{ type: "codeBlock", lang: "js", content: "    if (a)\n\tb();\n\n      c();" }] }] }, { nodes: [{ type: "codeBlock", content: "a\n  b" }] }]);
  const nodes = plain(w.shown("500").content);
  assert.equal(nodes[0].content, "  a");
  assert.deepEqual(nodes[1].content[0], { type: "codeBlock", lang: "js", content: "if (a)\nb();\n\n  c();" });
  assert.equal(w.shown("501").content[0].content, "a\n  b");
  assert.match(w.D.messages["500"].nodes[1].content[0].content, /^ {4}if/, "Discord's own nodes stay as they are");
});

test("user-messages-pronouns: not for bots; they appear in the open chat once a profile has loaded", async () => {
  const w = await open("user-messages-pronouns", {}, [{ author: "200" }, { author: "300" }, { author: "100" }]);
  w.D.profiles = { 200: { pronouns: "she/her" }, 300: { pronouns: "it/its" } };
  await w.dispatch({ type: "USER_PROFILE_FETCH_SUCCESS", userProfile: { user: { id: "200" }, user_profile: { pronouns: "she/her" } } });
  await w.draw();
  assert.deepEqual(plain(w.chat.changes), [[[2, "500"]]], "only that person's messages are drawn again");
  assert.equal(w.shown("500").timestamp, "Today at 12:00 · she/her");
  assert.equal(w.shown("501").timestamp, "Today at 12:00");
});

test("custom-rpc: a changed setting shows within two seconds", async () => {
  const { def } = LIBRARY.find((p) => p.id === "vencord-custom-rpc");
  const w = await discordWorld({ page: def.settings, settings: { name: "Chess" }, plugin: (api) => def.start(api) });
  await w.pass(1000);
  w.api.settings.set("name", "Go");
  await w.pass(2000);
  assert.deepEqual(plain(w.D.dispatched.filter((e) => e.type === "LOCAL_ACTIVITY_UPDATE").map((e) => e.activity.name)), ["Chess", "Go"]);
});
