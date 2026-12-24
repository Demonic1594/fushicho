// Library plugins after Aliucord ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";
import { IDS } from "../helpers/bundle.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "aliucord-" + name, settings, ...o });
const answers = (table) => (url) => {
  const hit = Object.keys(table).find((k) => String(url).includes(k));
  return Promise.resolve(hit ? { status: 200, text: () => Promise.resolve(typeof table[hit] === "string" ? table[hit] : JSON.stringify(table[hit])) } : { status: 404, text: () => Promise.resolve("") });
};

test("gnuify: GNU/ before every word", async () => {
  const w = await world("gnuify");
  assert.deepEqual((await w.command("gnuify", { sentence: "I use  Linux" })).sent, ["GNU/I GNU/use GNU/Linux"]);
});

test("more-more-slash-commands: full width, upside down, Morse both ways, bold and small letters", async () => {
  const w = await world("more-more-slash-commands");
  const say = async (name, message) => (await w.command(name, { message })).sent[0];
  assert.equal(await say("fw", "Hi 5!"), "\uFF28\uFF49\u3000\uFF15\uFF01");
  assert.equal(await say("flip", "abc"), "\u0250q\u0254");
  assert.equal(await say("morse", "SOS a1"), "... --- ... / .- .----");
  assert.deepEqual(await w.command("unmorse", { message: "... --- ... / .-" }), { sent: [], local: ["sos a"] });
  assert.equal(await say("bolder", "aZ9"), "\u{1D41A}\u{1D419}\u{1D7D7}");
  assert.equal(await say("small", "abc"), "\u1D00\u0299\u1D04");
  assert.equal(await say("smaller", "ab"), "\u1D43\u1D47");
});

test("texter: letters as emoji, claps, backwards, mocking and full width", async () => {
  const w = await world("texter");
  const say = async (name, text) => (await w.command(name, { text })).sent[0];
  assert.equal(await say("emojify", "ab 1"), "\u{1F1E6} \u{1F1E7}   1\uFE0F\u20E3");
  assert.equal(await say("clap", "so good"), "\u{1F44F}so\u{1F44F}good\u{1F44F}");
  assert.equal(await say("reverse", "ab\u{1F600}"), "\u{1F600}ba");
  assert.equal((await say("mock", "hello there")).toLowerCase(), "hello there");
  assert.equal(await say("fullwidth", "a"), "\uFF41");
});

test("snowflake-utilities: when something with an ID was made", async () => {
  const w = await world("snowflake-utilities");
  assert.match((await w.command("snowflake", { snowflake: "175928847299117063" })).local[0], /<t:1462015105:F> \(<t:1462015105:R>\)/);
  assert.match((await w.command("snowflake", { snowflake: "hello" })).local[0], /isn't an ID/);
});

test("slash-nick: changes or resets your nickname, only where you may", async () => {
  const w = await world("slash-nick");
  assert.match((await w.command("nick", { nickname: "Boss" })).local[0], /Boss/);
  assert.deepEqual(plain(w.D.calls.find((c) => c[0] === "http.patch")[1]), { url: "/guilds/1/members/@me", body: { nick: "Boss" } });
  assert.match((await w.command("nick", {})).local[0], /reset/);
  w.D.permissions = false;
  assert.match((await w.command("nick", { nickname: "x" })).local[0], /allowed/);
  assert.match((await w.command("nick", { nickname: "x" }, "20")).local[0], /server/);
  assert.equal(w.D.calls.filter((c) => c[0] === "http.patch").length, 2);
});

test("first-message: the link to a channel's or a person's first message", async () => {
  const w = await world("first-message");
  w.D.http = (verb, o) => ({ ok: true, body: o.url.includes("search") ? { messages: [[{ id: "7", channel_id: "11" }]] } : [{ id: "3", channel_id: o.url.split("/")[2] }] });
  const asked = () => w.D.calls.filter((c) => c[0] === "http.get").at(-1)[1];
  assert.deepEqual((await w.command("firstmessage")).local, ["https://discord.com/channels/1/11/7"], "of the whole server");
  assert.deepEqual(plain(asked().query), { min_id: "0", sort_by: "timestamp", sort_order: "asc", offset: 0, include_nsfw: true });
  assert.deepEqual((await w.command("firstmessage", { channel: "10" })).local, ["https://discord.com/channels/1/10/3"]);
  assert.deepEqual((await w.command("firstmessage", { channel: "10", send: true })).sent, ["https://discord.com/channels/1/10/3"]);
  assert.deepEqual((await w.command("firstmessage", { user: "200" })).local, ["https://discord.com/channels/1/11/7"]);
  const search = w.D.calls.filter((c) => c[0] === "http.get").at(-1)[1];
  assert.equal(search.url, "/guilds/1/messages/search");
  assert.deepEqual(plain(search.query), { author_id: "200", sort_by: "timestamp", sort_order: "asc", offset: 0, include_nsfw: true });
  assert.deepEqual((await w.command("firstmessage", {}, "20")).local, ["https://discord.com/channels/@me/20/3"]);
  w.D.http = () => ({ ok: true, body: { messages: [] } });
  assert.match((await w.command("firstmessage", { user: "300" })).local[0], /no message/i);
});

test("first-message: joining isn't a message, and a thread starts with its own ID", async () => {
  const w = await world("first-message");
  w.D.http = (verb, o) => ({ ok: true, body: o.url.includes("search") ? { messages: [[{ id: "7", channel_id: "11", type: 7 }], [{ id: "8", channel_id: "11", type: 0 }]] } : [{ id: "12", channel_id: "10", type: 0 }, { id: "4", channel_id: "10", type: 0 }, { id: "3", channel_id: "10", type: 7 }] });
  assert.deepEqual((await w.command("firstmessage")).local, ["https://discord.com/channels/1/11/8"]);
  assert.deepEqual((await w.command("firstmessage", { channel: "10" })).local, ["https://discord.com/channels/1/10/4"]);
  w.D.channels["15"] = { id: "15", type: 11, guild_id: "1", parent_id: "10", name: "a thread" };
  assert.deepEqual((await w.command("firstmessage", {}, "15")).local, ["https://discord.com/channels/1/15/15"]);
});

test("whois: what Discord tells about a user, also one you share nothing with", async () => {
  const w = await world("whois", {}, { without: [5042] }); // cards can't be shown: as text
  w.D.http = (verb, o) => (o.url === "/users/175928847299117063" ? { ok: true, body: { id: "175928847299117063", username: "stranger", global_name: "Some One", public_flags: 64, bot: false } } : new Error("Unknown User"));
  const out = (await w.command("whois", { id: "175928847299117063" })).local[0];
  assert.match(out, /Some One/);
  assert.match(out, /stranger/);
  assert.match(out, /<t:1462015105:F>/);
  assert.match(out, /Bravery/);
  w.D.http = () => ({ ok: true, body: { id: "200", username: "ada", global_name: "Ada" } });
  const ada = (await w.command("whois", { user: "200" })).local[0];
  assert.match(ada, /Countess/);
  assert.match(ada, /Mods/);
  assert.match(ada, /<t:1577934245:F>/, "joined");
  assert.match((await w.command("whois", { id: "abc" })).local[0], /ID/);
});

test("whois: a card with picture, banner, bio, permissions, badges and mutual servers", async () => {
  const w = await world("whois");
  const user = { id: "200", username: "ada", global_name: "Ada", avatar: "a_1f", banner: "b1", banner_color: "#336699", public_flags: 64 };
  w.D.guilds["1"].roles["77"].permissions = String(1 + 8192 + 2 ** 24);
  w.D.guilds["1"].roles["1"].permissions = String(2 ** 10);
  w.D.http = (verb, o) => ({ ok: true, body: o.url === "/users/200/profile" ? { user, user_profile: { bio: "I count" }, badges: [{ id: "premium", description: "Subscriber since 2020" }, { id: "hypesquad_house_1", description: "HypeSquad Bravery" }], mutual_guilds: [{ id: "1" }, { id: "9" }] } : user });
  const { cards: [card], local } = await w.command("whois", { user: "200" });
  assert.deepEqual(local, []);
  assert.deepEqual(plain(w.D.calls.find((c) => c[0] === "http.get")[1]), { url: "/users/200/profile", query: { with_mutual_guilds: true, guild_id: "1" } });
  assert.equal(card.author.name, "Ada (ada)");
  assert.equal(card.description, "I count");
  assert.equal(card.color, 0x336699);
  assert.equal(card.thumbnail.url, "https://cdn.discordapp.com/avatars/200/a_1f.gif?size=512");
  assert.equal(card.image.url, "https://cdn.discordapp.com/banners/200/b1.png?size=1024");
  const field = (name) => (card.fields.find((f) => f.name.startsWith(name)) || {}).value;
  assert.equal(field("Permissions"), "Create Invite, View Channels, Manage Messages, Move Members");
  assert.equal(field("Badges"), "Subscriber since 2020, HypeSquad Bravery");
  assert.equal(card.fields.find((f) => f.name.startsWith("Mutual")).name, "Mutual servers (2)");
  assert.equal(field("Mutual"), "\u2022 Home\n\u2022 9");
  assert.match(field("Joined"), /<t:1577934245:F>/);
  assert.equal(field("Roles"), "Mods");
  w.D.guilds["1"].roles["77"].permissions = "8";
  assert.equal((await w.command("whois", { user: "200" })).cards[0].fields.find((f) => f.name === "Permissions").value, "Administrator: all of them");
  const dm = (await w.command("whois", { user: "200" }, "20")).cards[0];
  assert.equal(dm.fields.some((f) => /Joined|Roles|Permissions/.test(f.name)), false);
});

test("friends-exporter: your friends' names and IDs as text", async () => {
  const w = await world("friends-exporter");
  assert.match((await w.command("friendsexport")).local[0], /1 friend/);
  assert.equal(w.D.copied, "ada (200)");
});

test("xkcd: a comic by number, or the newest", async () => {
  const comic = (num) => ({ num, safe_title: "Title " + num, alt: "Hover text", img: "https://imgs.xkcd.com/comics/x.png", day: "1", month: "2", year: "2020" });
  const fetch = answers({ "/353/info.0.json": comic(353), "xkcd.com/info.0.json": comic(3000) });
  const w = await world("xkcd", {}, { fetch });
  const [card] = (await w.command("xkcd", { num: 353 })).cards;
  assert.equal(card.title, "Title 353");
  assert.equal(card.url, "https://xkcd.com/353");
  assert.equal(card.image.url, "https://imgs.xkcd.com/comics/x.png");
  assert.ok(card.image.width > 0 && card.image.height > 0, "Discord leaves out a picture without a size");
  assert.deepEqual(card.footer, { text: "Hover text" });
  assert.equal(card.timestamp, "2020-02-01T12:00:00.000Z");
  assert.equal((await w.command("xkcd")).cards[0].title, "Title 3000");
  assert.match((await w.command("xkcd", { num: 999999 })).local[0], /couldn't/i);
  // A picture's real size, when React Native can tell it; no failure when it can't.
  const sized = async (getSize) => { const s = await world("xkcd", {}, { fetch }); s.run("(function (f) { __r(" + IDS.reactNative + ").Image = { getSize: f }; })")(getSize); return (await s.command("xkcd")).cards[0].image; };
  assert.deepEqual(await sized((url, ok) => ok(740, 209)), { url: "https://imgs.xkcd.com/comics/x.png", proxy_url: "https://imgs.xkcd.com/comics/x.png", width: 740, height: 209 });
  assert.equal((await sized((url, ok, failed) => failed(new Error("no")))).width, 1280);
  assert.equal((await sized(() => { throw new Error("no"); })).width, 1280);
  const text = await world("xkcd", {}, { fetch, without: [5042] });
  assert.match((await text.command("xkcd", { num: 353 })).local[0], /Title 353[\s\S]*Hover text[\s\S]*https:\/\/imgs\.xkcd\.com/);
});

test("aur-search: the first five packages found", async () => {
  const results = [1, 2, 3, 4, 5, 6].map((n) => ({ Name: "pkg" + n, Description: "Number " + n, Version: "1." + n }));
  const fetch = answers({ "aur.archlinux.org": { resultcount: 6, results } });
  const [card] = (await (await world("aur-search", {}, { fetch })).command("aur", { query: "a b" })).cards;
  assert.equal(card.title, "AUR search");
  assert.equal(card.description, "[All results](https://aur.archlinux.org/packages/?K=a%20b)");
  assert.deepEqual(card.fields.map((f) => f.name), ["pkg1 1.1", "pkg2 1.2", "pkg3 1.3", "pkg4 1.4", "pkg5 1.5"]);
  assert.equal(card.fields[4].value, "Number 5\n[Link](https://aur.archlinux.org/packages/pkg5)");
  assert.equal(card.footer.text, "6 found, the first 5 shown");
  const w = await world("aur-search", {}, { fetch, without: [5042] });
  const out = (await w.command("aur", { query: "a b" })).local[0];
  assert.match(out, /pkg1[\s\S]*Number 5/);
  assert.doesNotMatch(out, /pkg6/);
  assert.match(out, /K=a%20b/);
});

test("role-members: who has a role, among the members this phone knows", async () => {
  const w = await world("role-members");
  const out = (await w.command("rolemembers", { role: "77" })).local[0];
  assert.match(out, /Mods.*1/);
  assert.match(out, /Countess \(ada\)/);
  assert.match((await w.command("rolemembers", { role: "1" })).local[0], /everyone/);
});

test("role-members: asks Discord who has the role, also people this phone hasn't loaded", async () => {
  const w = await world("role-members");
  w.D.http = () => ({ ok: true, body: ["200", "999"] });
  w.D.flux.subscribe("GUILD_MEMBERS_REQUEST", () => { w.D.users["999"] = { id: "999", username: "zoe" }; });
  const out = (await w.command("rolemembers", { role: "77" })).local[0];
  assert.equal(w.D.calls.find((c) => c[0] === "http.get")[1].url, "/guilds/1/roles/77/member-ids");
  assert.deepEqual(plain(w.D.dispatched.find((e) => e.type === "GUILD_MEMBERS_REQUEST")), { type: "GUILD_MEMBERS_REQUEST", guildIds: ["1"], userIds: ["999"], presences: false });
  assert.equal(out, "**Mods** \u00B7 2\nCountess (ada)\nzoe");
  const failed = await world("role-members");
  failed.D.http = () => failed.run('new Error("no")');
  assert.match((await failed.command("rolemembers", { role: "77" })).local[0], /1 loaded\nCountess/);
});

const RULES = { providers: {
  shop: { urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?shop\\.example", rules: ["trk_[a-z]+", "ref"], rawRules: ["\\/ref=[^/?]*"], exceptions: ["^https?:\\/\\/shop\\.example\\/keep"] },
  all: { urlPattern: ".*", rules: ["utm_[a-z]*"], rawRules: [], exceptions: [] },
  bad: { urlPattern: "(", rules: ["("], rawRules: [], exceptions: [] },
} };
test("clear-urls: cleans links by the ClearURLs rules it downloads; without them nothing is touched", async () => {
  const w = await world("clear-urls", {}, { fetch: answers({ "ClearURLs/Rules": RULES }) });
  await w.settle();
  w.tick(1);
  await w.settle();
  await w.send("warm up");
  assert.equal(await w.send("https://shop.example/a/ref=1?trk_id=1&x=2&utm_source=q#h now"), "https://shop.example/a?x=2#h now");
  assert.equal(await w.send("https://shop.example/keep?ref=1"), "https://shop.example/keep?ref=1");
  assert.equal(await w.send("https://other.example/?ref=1&utm_medium=x."), "https://other.example/?ref=1.");
  const off = await world("clear-urls", {}, { fetch: answers({}) });
  assert.equal(await off.send("https://a.example/?utm_source=1"), "https://a.example/?utm_source=1");
});

test("translate: the translation takes the message's place until you tap again; /translate sends one", async () => {
  const w = await world("translate", { to: "en" }, { fetch: (url) => answers({ "tl=fr": [[["Bonjour", "Hello"]], null, "en"], "tl=en": [[["Hello", "Hallo"]], null, "de"] })(url) });
  const m = w.message({ content: "Hallo" });
  await w.menu(m);
  await w.press("Translate message");
  assert.match(w.rowText(m), /^Hello/);
  assert.doesNotMatch(w.rowText(m), /Hallo/);
  await w.menu(m);
  await w.press("Show original");
  assert.equal(w.rowText(m), "Hallo");
  assert.deepEqual((await w.command("translate", { text: "Hello", to: "fr" })).sent, ["Bonjour"]);
  assert.deepEqual(await w.command("translate", { text: "Hello", to: "fr", send: false }), { sent: [], local: ["Bonjour"] });
});

test("hide-messages: a message leaves your screen only", async () => {
  const w = await world("hide-messages");
  await w.menu(w.message({}));
  await w.press("Hide message");
  assert.deepEqual(plain(w.D.dispatched.at(-1)), { type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  assert.equal(w.D.deleted.length, 0);
});

test("normalize-names: fancy letters become ordinary ones", async () => {
  const w = await world("normalize-names");
  const name = (o, nick) => o.row(o.message({ nick })).message.username;
  assert.equal(name(w, "\u{1D4D0}\u{1D4ED}\u{1D4EA} \uFF21\u24B7"), "Ada AB");
  assert.equal(name(w, "Jos\u00E9"), "Jos\u00E9");
  assert.equal(name(w, "Z\u0337\u0322a\u0338l\u0335g\u0336o\u0334"), "Zalgo");
  assert.equal(name(await world("normalize-names", { accents: true }), "Jos\u00E9"), "Jose");
  assert.equal(name(w, "\u200B"), "\u200B", "a name isn't emptied");
});

test("highlight-own-messages: your messages stand out", async () => {
  const w = await world("highlight-own-messages", { background: "#112233" });
  assert.ok(w.row(w.message({ author: "100" })).backgroundHighlight);
  assert.equal(w.row(w.message({ author: "200" })).backgroundHighlight, undefined);
  const text = await world("highlight-own-messages", { background: "", text: "#00ff00" });
  const row = text.row(text.message({ author: "100" }));
  assert.equal(row.backgroundHighlight, undefined);
  assert.equal(row.message.textColor, -16711936);
  const bad = await world("highlight-own-messages", { background: "red" });
  assert.equal(bad.row(bad.message({ author: "100" })).backgroundHighlight, undefined);
});

test("more-tags: webhook, owner, admin, staff and moderator", async () => {
  const tag = async (m, setup, settings) => {
    const w = await world("more-tags", settings);
    if (setup) setup(w.D);
    return w.row(w.message(m)).message.tagText;
  };
  const perms = (bits) => (D) => { D.guilds["1"].ownerId = "9"; D.guilds["1"].roles["77"].permissions = String(bits); };
  assert.equal(await tag({ author: "200" }), "OWNER");
  assert.equal(await tag({ author: "200" }, perms(8)), "ADMIN");
  assert.equal(await tag({ author: "200" }, perms(32)), "STAFF");
  assert.equal(await tag({ author: "200" }, perms(8192)), "MOD");
  assert.equal(await tag({ author: "200" }, perms(1024)), undefined);
  assert.equal(await tag({ author: "200" }, null, { owner: false }), undefined);
  assert.equal(await tag({ author: { id: "900", username: "hook", bot: true }, webhookId: "900" }), "WEBHOOK");
  assert.equal(await tag({ author: "200", channel_id: "30" }), "OWNER", "of the group");
  assert.equal(await tag({ author: "200", channel_id: "20" }), undefined);
  assert.equal(await tag({ author: "200" }, perms(2 ** 24)), "VOICE MOD");
  assert.equal(await tag({ author: "200" }, perms(2 ** 24), { voice: false }), undefined);
});

test("more-tags: what Discord calls APP or SERVER says what it is", async () => {
  const tag = async (m, settings, setup) => { const w = await world("more-tags", settings); if (setup) setup(w.D); return w.row(w.message(m)).message; };
  const hook = { author: { id: "900", username: "hook", bot: true, discriminator: "0000" }, webhookId: "900" };
  assert.equal((await tag(hook)).tagText, "WEBHOOK");
  assert.equal((await tag(hook, { webhook: false })).tagText, "APP");
  assert.equal((await tag({ ...hook, flags: 2 })).tagText, "SERVER", "news of another server");
  const clyde = { author: { id: "901", username: "discord", bot: true, system: true, discriminator: "0000" } };
  assert.equal((await tag(clyde)).tagText, "SYSTEM");
  assert.equal((await tag(clyde, { system: false })).tagText, "APP");
  const admin = (D) => { D.members["1:300"] = { userId: "300", roles: ["77"] }; D.guilds["1"].roles["77"].permissions = "8"; };
  assert.equal((await tag({ author: "300" }, {}, admin)).tagText, "APP \u00B7 ADMIN");
  assert.equal((await tag({ author: "300" }, { botOnly: true }, admin)).tagText, "APP");
});

test("more-tags: the role's name in place of the kind, and tags for every role", async () => {
  const tag = async (settings, setup) => {
    const w = await world("more-tags", { owner: false, ...settings });
    w.D.guilds["1"].roles["78"] = { id: "78", name: "Regulars", color: 0, position: 2, permissions: "0" };
    w.D.members["1:200"].roles = ["78", "77"];
    setup(w.D);
    return w.row(w.message({ author: "200" })).message.tagText;
  };
  const mod = (D) => { D.guilds["1"].roles["77"].permissions = "8192"; };
  assert.equal(await tag({}, mod), "MOD");
  assert.equal(await tag({ roleName: true }, mod), "MODS");
  const plainRoles = (D) => { D.guilds["1"].roles["77"].permissions = "0"; };
  assert.equal(await tag({}, plainRoles), undefined);
  assert.equal(await tag({ allRoles: true }, plainRoles), "MODS", "the highest one");
  assert.equal(await tag({ allRoles: true }, (D) => { plainRoles(D); D.members["1:200"].hoistRoleId = "78"; }), "REGULARS", "the one they are listed under");
});

test("no-reactions, no-timestamps and message-timestamps", async () => {
  const off = await world("no-reactions");
  assert.equal(off.row(off.message({ reactions: [{ emoji: {} }] })).message.reactions.length, 0);
  const none = await world("no-timestamps");
  assert.equal(none.row(none.message({})).message.timestamp, "");
  const own = await world("message-timestamps", { format: "DD.MM.YYYY HH:mm:ss" });
  assert.equal(own.row(own.message({ timestamp: new Date(2024, 2, 5, 14, 7, 9) })).message.timestamp, "05.03.2024 14:07:09");
});

test("better-spoiler: pictures of the people and places listed start covered", async () => {
  const covered = async (settings, m = {}) => {
    const w = await world("better-spoiler", settings);
    return w.row(w.message({ attachments: [{ url: "a" }], ...m })).message.attachments[0].isSpoiler === true;
  };
  assert.equal(await covered({}), false);
  assert.equal(await covered({ users: "200" }), true);
  assert.equal(await covered({ channels: "10" }), true);
  assert.equal(await covered({ servers: "1" }), true);
  assert.equal(await covered({ nsfw: true }), false);
  assert.equal(await covered({ nsfw: true }, { channel_id: "11" }), true);
});

test("auto-show-spoilers: text and pictures come uncovered", async () => {
  const m = { nodes: [{ type: "spoiler", content: [{ type: "text", content: "a" }] }], attachments: [{ url: "x", isSpoiler: true, spoiler: "SPOILER" }] };
  const w = await world("auto-show-spoilers");
  const row = w.row(w.message(m)).message;
  assert.equal(row.content[0].type, "text");
  assert.equal(row.attachments[0].isSpoiler, false);
});

test("delete-embeds: embeds of a message go for everyone, attachments only of your own", async () => {
  const w = await world("delete-embeds");
  await w.menu(w.message({ author: "100", embeds: [{}] }));
  await w.press("Delete embeds");
  assert.deepEqual(plain(w.D.calls.find((c) => c[0] === "http.patch")[1].body), { flags: 4 });
  await w.menu(w.message({ author: "100", content: "text", attachments: [{}] }));
  await w.press("Delete attachments");
  await w.answer(true);
  assert.deepEqual(plain(w.D.calls.filter((c) => c[0] === "http.patch").at(-1)[1].body), { attachments: [] });
  w.D.permissions = false;
  assert.deepEqual(Object.keys(await w.menu(w.message({ author: "200", embeds: [{}], attachments: [{}] }))), []);
});

test("quoter: a message goes into your input as a quote, with a mention if you like", async () => {
  const w = await world("quoter");
  await w.menu(w.message({ content: "one\ntwo" }));
  await w.press("Quote");
  assert.deepEqual(plain(w.D.inserted), [["10", "> one\n> two\n"]]);
  const at = await world("quoter", { mention: true });
  await at.menu(at.message({ content: "one" }));
  await at.press("Quote");
  assert.deepEqual(plain(at.D.inserted), [["10", "> one\n<@200> "]]);
});

test("yoink: the loaded messages as text", async () => {
  const w = await world("yoink");
  w.message({ id: "500", content: "one\ntwo", timestamp: new Date("2024-03-05T14:07:09Z") });
  w.message({ id: "501", type: 19, author: "100", content: "", attachments: [{ url: "https://cdn.example/a.png" }], messageReference: { message_id: "500" } });
  assert.match((await w.command("yoink")).local[0], /2 messages/);
  const lines = w.D.copied.split("\n");
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1].split("\t"), ["2024-03-05 14:07:09", "500", "", "200", "Countess", "one\\ntwo", ""]);
  assert.deepEqual(lines[2].split("\t").slice(1), ["501", "500", "100", "me", "", "https://cdn.example/a.png"]);
});

const upload = (w, filename, mimeType, old) => { w.D.next = { filename, mimeType, old }; w.run(`new (fushicho.metro.findByProps("CloudUpload").CloudUpload)(__test.discord.next).upload()`); return w.D.uploads.at(-1); };
test("auto-spoiler-attachments: every file you send is a spoiler", async () => {
  const w = await world("auto-spoiler-attachments");
  const sent = (name, type, old) => { upload(w, name, type, old); return plain(w.D.uploaded); };
  assert.deepEqual(sent("a.png", "image/png"), { filename: "a.png", spoiler: true });
  assert.deepEqual(sent("a.txt", "text/plain"), { filename: "a.txt", spoiler: true });
  assert.deepEqual(sent("a.png", "image/png", true), { filename: "SPOILER_a.png" }, "a Discord without that switch goes by the name");
  assert.deepEqual(sent("SPOILER_a.png", "image/png", true), { filename: "SPOILER_a.png" });
});

test("channel-locker: nothing goes out in a locked channel", async () => {
  const w = await world("channel-locker");
  assert.equal(await w.send("a"), "a");
  await w.command("lockchannel");
  assert.equal(await w.send("b"), null);
  assert.deepEqual(plain(w.D.inserted), [["10", "b"]]);
  assert.equal(await w.send("b", undefined, "11"), "b");
  await w.command("lockchannel");
  assert.equal(await w.send("c"), "c");
});

test("reaction-notifier: reactions to your messages in other channels", async () => {
  const run = async (settings, event = {}, author = "100") => {
    const w = await world("reaction-notifier", settings);
    w.message({ author, channel_id: "11", content: "my message" });
    await w.dispatch({ type: "MESSAGE_REACTION_ADD", channelId: "11", messageId: "500", userId: "200", emoji: { name: "\u{1F44D}" }, ...event });
    return w.toasts();
  };
  assert.deepEqual(await run(), ["Ada reacted with \u{1F44D} to: my message"]);
  assert.deepEqual(await run({}, { type: "MESSAGE_REACTION_REMOVE" }), []);
  assert.deepEqual(await run({ removed: true }, { type: "MESSAGE_REACTION_REMOVE" }), ["Ada took back \u{1F44D} from: my message"]);
  assert.deepEqual(await run({ ignoreBots: true }, { userId: "300" }), []);
  assert.deepEqual(await run({}, {}, "200"), [], "not your message");
  assert.deepEqual(await run({}, { userId: "100" }), [], "your own reaction");
  const here = await world("reaction-notifier");
  here.message({ author: "100", channel_id: "10" });
  await here.dispatch({ type: "MESSAGE_REACTION_ADD", channelId: "10", messageId: "500", userId: "200", emoji: { name: "x" } });
  assert.deepEqual(here.toasts(), [], "you see it yourself");
});

test("startup-channel: /startupchannel picks where Discord opens", async () => {
  const w = await world("startup-channel");
  assert.match((await w.command("startupchannel", {}, "11")).local[0], /opens here/);
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(1000);
  assert.deepEqual(plain(w.D.calls.filter((c) => c[0] === "transitionToChannel")), [["transitionToChannel", "11"]]);
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(1000);
  assert.equal(w.D.calls.filter((c) => c[0] === "transitionToChannel").length, 1, "only at the start");
  assert.match((await w.command("startupchannel", {}, "11")).local[0], /no longer/);
});

test("block-them-calls: a direct message's calls don't ring", async () => {
  const w = await world("block-them-calls");
  const ring = async (channelId) => { await w.dispatch({ type: "CALL_CREATE", channelId, ringing: ["100", "300"], ongoingRings: { 100: {}, 300: {} } }); return plain(w.D.dispatched.at(-1)); };
  assert.deepEqual((await ring("20")).ringing, ["100", "300"]);
  assert.match((await w.command("blockcalls", {}, "20")).local[0], /don't ring/);
  const silent = await ring("20");
  assert.deepEqual(silent.ringing, ["300"]);
  assert.deepEqual(silent.ongoingRings, { 300: {} });
  assert.deepEqual((await ring("30")).ringing, ["100", "300"]);
  assert.match((await w.command("blockcalls", {}, "20")).local[0], /ring again/);
  assert.match((await w.command("blockcalls", {}, "10")).local[0], /direct message/);
});

test("green-text: messages of >lines turn green", async () => {
  const w = await world("green-text");
  const color = (content) => w.row(w.message({ content })).message.textColor;
  assert.equal(color(">be me\n>write a mod"), w.run("(0xff789922 | 0)"));
  assert.equal(color("> a quote"), undefined);
  assert.equal(color(">be me\nordinary"), undefined);
  assert.equal(color(">"), undefined);
});

test("clear-urls: a removed parameter goes with its last sign, and rules for the whole link apply", async () => {
  const rules = { providers: { ...RULES.providers, all: { ...RULES.providers.all, rules: ["utm_[a-z]*", "si"] }, lead: { urlPattern: "^https?:\\/\\/lead\\.example", rawRules: ["#lead.*"] } } };
  const w = await world("clear-urls", {}, { fetch: answers({ "ClearURLs/Rules": rules }) });
  await w.settle();
  w.tick(1);
  await w.settle();
  // YouTube's share tokens can end in _ or -: what is left behind would name another video.
  assert.equal(await w.send("https://youtu.example/abc?si=AbCd_"), "https://youtu.example/abc");
  assert.equal(await w.send("my_file https://youtu.example/abc?si=AbCd_ ok"), "my_file https://youtu.example/abc ok");
  assert.equal(await w.send("_so_ https://youtu.example/abc?si=AbCd_ https://youtu.example/abc?si=AbCd_"), "_so_ https://youtu.example/abc https://youtu.example/abc");
  assert.equal(await w.send("https://a.example/x_?b=1_"), "https://a.example/x_?b=1_");
  for (const mark of ["_", "*", "**", "~~", "||", "***"]) {
    assert.equal(await w.send(mark + "see https://a.example/?utm_source=1" + mark), mark + "see https://a.example/" + mark);
    assert.equal(await w.send(mark + "https://a.example/?utm_source=1" + mark), mark + "https://a.example/" + mark);
  }
  assert.equal(await w.send("[a](https://a.example/?utm_source=1) (https://a.example/?utm_source=1)."), "[a](https://a.example/) (https://a.example/).");
  assert.equal(await w.send("https://lead.example/topic/1#lead_abc"), "https://lead.example/topic/1");
});

test("startup-channel: a channel picked today isn't opened when Discord connects again", async () => {
  const w = await world("startup-channel");
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(1000);
  await w.command("startupchannel", {}, "11");
  await w.dispatch({ type: "CONNECTION_OPEN" });
  await w.pass(1000);
  assert.equal(w.D.calls.filter((c) => c[0] === "transitionToChannel").length, 0);
});

test("hide-messages: a hidden message stays away when the channel loads again", async () => {
  const w = await world("hide-messages");
  await w.menu(w.message({ id: "500" }));
  await w.press("Hide message");
  const author = { id: "200", username: "ada" };
  await w.dispatch({ type: "LOAD_MESSAGES_SUCCESS", channelId: "10", messages: [{ id: "500", channel_id: "10", author }, { id: "501", channel_id: "10", author }] });
  assert.deepEqual(plain(w.D.dispatched.at(-1).messages.map((m) => m.id)), ["501"]);
});

test("more-tags: each permission alone, also from two roles, as Discord keeps them", async () => {
  const w = await world("more-tags");
  const roles = w.D.guilds["1"].roles;
  w.D.guilds["1"].ownerId = "9";
  roles["78"] = { id: "78", name: "Other", color: 0, position: 1 }; // no permissions known
  w.D.members["1:200"].roles = ["78", "77"];
  const tag = (bit) => { roles["77"].permissions = BigInt(1024) | (BigInt(1) << BigInt(bit)); return w.row(w.message({})).message.tagText; };
  for (const [want, bits] of [["ADMIN", [3]], ["STAFF", [4, 5, 28]], ["MOD", [1, 2, 13, 40]], [undefined, [0, 11, 26, 41]]]) for (const bit of bits) assert.equal(tag(bit), want, "bit " + bit);
  roles["78"].permissions = String(1 << 5);
  assert.equal(tag(13), "STAFF");
});

test("more-tags: a bot's answer to a command isn't a webhook", async () => {
  const w = await world("more-tags");
  const tag = (author) => w.row(w.message({ author, webhookId: "900" })).message.tagText;
  assert.equal(tag({ id: "300", username: "bob", discriminator: "1234", bot: true }), "APP");
  assert.equal(tag({ id: "900", username: "hook", discriminator: "0000", bot: true }), "WEBHOOK");
  assert.equal(tag({ id: "900", username: "hook", bot: true }), "WEBHOOK");
});

test("better-spoiler: threads count as the channel they are in, channels not as their category", async () => {
  const covered = async (settings, channel) => {
    const w = await world("better-spoiler", settings);
    w.D.channels["40"] = { id: "40", guild_id: "1", name: "x", ...channel };
    return w.row(w.message({ channel_id: "40", attachments: [{ url: "a" }] })).message.attachments[0].isSpoiler === true;
  };
  assert.equal(await covered({ nsfw: true }, { type: 11, parent_id: "11" }), true);
  assert.equal(await covered({ channels: "11" }, { type: 11, parent_id: "11" }), true);
  assert.equal(await covered({ nsfw: true }, { type: 11, parent_id: "10" }), false);
  assert.equal(await covered({ channels: "11" }, { type: 0, parent_id: "11" }), false);
});

test("reaction-notifier: also for people this phone doesn't know yet", async () => {
  const w = await world("reaction-notifier");
  w.message({ author: "100", channel_id: "11", content: "my message" });
  await w.dispatch({ type: "MESSAGE_REACTION_ADD", channelId: "11", messageId: "500", userId: "999", emoji: { name: "x" } });
  assert.deepEqual(w.toasts(), ["Someone reacted with x to: my message"]);
});

test("first-message: searches age-restricted channels too, and says when Discord can't search yet", async () => {
  const w = await world("first-message");
  w.D.http = () => ({ ok: true, status: 202, body: { message: "Index not yet available. Try again later", code: 110000, retry_after: 2 } });
  const out = (await w.command("firstmessage", { user: "200" })).local[0];
  assert.doesNotMatch(out, /no message/i);
  assert.match(out, /try again/i);
  assert.equal(w.D.calls.filter((c) => c[0] === "http.get").at(-1)[1].query.include_nsfw, true);
});

test("whois: only an unknown user is called that", async () => {
  const w = await world("whois");
  const ask = async (status) => {
    w.D.http = () => w.run("Object.assign(new Error('x'), { status: " + status + " })");
    return (await w.command("whois", { id: "175928847299117063" })).local[0];
  };
  assert.match(await ask(404), /no user/i);
  assert.doesNotMatch(await ask(429), /no user/i);
  assert.match(await ask(429), /couldn't be asked/i);
});

test("translate: an edited message shows its new text, not the old one's translation", async () => {
  const w = await world("translate", { to: "en" }, { fetch: answers({ "tl=en": [[["Hello", "Hallo"]], null, "de"] }) });
  const m = w.message({ content: "Hallo" });
  await w.menu(m);
  await w.press("Translate message");
  assert.equal(w.rowText(m), "Hello");
  assert.equal(w.row(m).message.edited, "translated: de \u2192 en");
  m.content = "Hallo zusammen";
  assert.equal(w.rowText(m), "Hallo zusammen");
});

test("yoink: a forward has its text and isn't a reply; neither is a note about a pin", async () => {
  const w = await world("yoink");
  w.message({ id: "500", type: 0, content: "", messageReference: { type: 1, message_id: "400", channel_id: "11" }, messageSnapshots: [{ message: { content: "from afar", attachments: [{ url: "https://cdn.example/b.png" }] } }] });
  w.message({ id: "501", type: 6, content: "", messageReference: { type: 0, message_id: "400" } });
  w.message({ id: "502", type: 19, content: "yes", messageReference: { type: 0, message_id: "400" } });
  await w.command("yoink");
  const rows = w.D.copied.split("\n").slice(1).map((l) => l.split("\t"));
  assert.deepEqual(rows.map((r) => r[2]), ["", "", "400"]);
  assert.deepEqual(rows[0].slice(5), ["from afar", "https://cdn.example/b.png"]);
});

test("clear-urls: rules of an unexpected shape are said to be missing, and one bad entry doesn't cost the others", async () => {
  const run = async (rules) => {
    const lost = [];
    const note = (e) => lost.push(e.message);
    process.on("unhandledRejection", note);
    const w = await world("clear-urls", {}, { fetch: answers({ "ClearURLs/Rules": JSON.stringify(rules) }) });
    await w.settle();
    w.tick(1);
    await w.settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    process.off("unhandledRejection", note);
    assert.deepEqual(lost, []);
    return [await w.send("https://a.example/?utm_source=1&x=2"), w.T.logs.some((l) => /ClearURLs rules couldn't be loaded/.test(l.text))];
  };
  for (const rules of [null, {}, [], 5, { providers: null }]) assert.deepEqual(await run(rules), ["https://a.example/?utm_source=1&x=2", true], JSON.stringify(rules));
  assert.deepEqual(await run({ providers: { a: null, b: { urlPattern: ".*", rules: 5 }, all: RULES.providers.all } }), ["https://a.example/?x=2", false]);
});

test("aur-search, xkcd and translate: an answer of an unexpected shape is a failure, not a result", async () => {
  for (const [name, command, args, says] of [["aur-search", "aur", { query: "a" }, /couldn't be asked/], ["xkcd", "xkcd", {}, /couldn't be loaded/]]) {
    for (const body of ["null", "{}", "[]", '{"resultcount":3}']) {
      const w = await world(name, {}, { fetch: answers({ "://": body }) });
      assert.match((await w.command(command, args)).local[0] || "", says, name + " " + body);
    }
  }
  for (const body of ["null", "{}", '[null,null,"en"]', "[[null]]"]) {
    const w = await world("translate", {}, { fetch: answers({ "://": body }) });
    await w.command("translate", { text: "a" });
    assert.deepEqual(w.toasts(), ["/translate failed: Google Translate gave no translation"], body);
  }
});

/** Lets the rows that are due be drawn again. */
async function draw(w) {
  for (let i = 0; i < 4; i++) { w.tick(100); await w.settle(); }
}

test("message-timestamps and no-timestamps: a message without a time gets none", async () => {
  for (const name of ["message-timestamps", "no-timestamps"]) {
    const w = await world(name);
    assert.equal(w.row(w.message({ noTime: true })).message.timestamp, undefined, name);
    assert.notEqual(w.row(w.message({})).message.timestamp, "Today at 12:00", name);
  }
});

test("message-timestamps, highlight-own-messages, green-text and translate leave what other plugins add, whichever starts first", async () => {
  // "probe" adds to the same parts of the row, once as the plugin before and once as the one after.
  const add = { id: "probe", name: "Probe", version: "1.0.0", start(api) {
    api.discord.onRow((row, m, whole) => { row.timestamp += " +"; row.textColor = 7; api.discord.addText(row, " +"); api.discord.highlight(whole, "#010203", "#010203"); });
  } };
  for (const before of [true, false]) {
    const row = async (name, settings, m, prepare) => {
      const w = await world(name, settings, { fetch: answers({ "tl=en": [[["Hello", "Hallo"]], null, "de"] }) });
      if (before) w.fushicho.plugins.stop("aliucord-" + name);
      w.fushicho.plugins.register(add);
      if (before) w.fushicho.plugins.start("aliucord-" + name);
      await w.settle();
      const message = w.message({ author: "100", ...m });
      if (prepare) await prepare(w, message);
      return w.row(message);
    };
    const time = (await row("message-timestamps", { format: "[T]" })).message.timestamp;
    assert.equal(time, "T +", "before: " + before);
    assert.equal((await row("green-text", {}, { content: ">be me" })).message.textColor, 7);
    const own = await row("highlight-own-messages", { background: "#112233", text: "#00ff00" });
    assert.equal(own.message.textColor, 7);
    assert.equal(own.backgroundHighlight.backgroundColor, 0xff010203 | 0);
    const translated = await row("translate", { to: "en" }, { content: "Hallo" }, async (w, m) => { await w.menu(m); await w.press("Translate message"); });
    assert.equal(textOf(translated.message.content), "Hello +");
  }
});

test("translate: shows at once in the open chat, with a small label like (edited), and goes again", async () => {
  const w = await world("translate", { to: "en" }, { fetch: answers({ "tl=en": [[["Hello", "Hallo"]], null, "de"] }) });
  const m = w.message({ content: "Hallo", editedTimestamp: new Date() });
  w.openChat();
  await w.menu(m);
  await w.press("Translate message");
  await draw(w);
  assert.equal(textOf(w.chat.rows["500"].message.content), "Hello");
  assert.equal(w.chat.rows["500"].message.edited, "edited, translated: de \u2192 en");
  w.fushicho.plugins.setEnabled("aliucord-translate", false);
  await draw(w);
  assert.equal(textOf(w.chat.rows["500"].message.content), "Hallo");
});

test("slash-nick: stays away where Discord has its own /nick", async () => {
  const own = (names) => ({ without: [5023], modules: [{ id: 6023, code: `module.exports = { getBuiltInCommands: function () { return ${JSON.stringify(names)}.map(function (n) { return { name: n, type: 1 }; }); } };` }] });
  assert.deepEqual((await world("slash-nick", {}, own(["shrug", "nick"]))).commands(), ["nick"]);
  const w = await world("slash-nick", {}, own(["shrug"]));
  assert.deepEqual(w.commands(), ["nick"]);
  assert.deepEqual(w.commands(), ["nick"]);
});

test("clear-urls: without a connection at the start, the rules come later; a blocked site isn't asked every time", async () => {
  const link = "https://a.example/?utm_source=1";
  let asked = 0;
  let online = false;
  const fetch = (url) => { asked++; return online ? answers({ "ClearURLs/Rules": RULES })(url) : Promise.reject(new Error("no connection")); };
  const start = async () => { online = false; asked = 0; const w = await world("clear-urls", {}, { fetch }); await w.settle(); assert.equal(asked, 1); return w; };
  const wait = (w, ms) => { w.run("(function (ms) { var real = Date.now; Date.now = function () { return real() + ms; }; })")(ms); };

  const connects = await start();
  online = true;
  wait(connects, 15000);
  await connects.dispatch({ type: "CONNECTION_OPEN" });
  await connects.settle();
  assert.equal(await connects.send(link), "https://a.example/");
  await connects.dispatch({ type: "CONNECTION_OPEN" });
  assert.equal(asked, 2, "not again once they are there");

  const sends = await start();
  for (let i = 0; i < 5; i++) assert.equal(await sends.send(link), link, "goes out, not held back");
  assert.equal(asked, 1, "not for every message");
  wait(sends, 6 * 60000);
  await sends.send("no link here");
  assert.equal(asked, 1);
  online = true;
  assert.equal(await sends.send(link), link);
  await sends.settle();
  assert.equal(asked, 2);
  assert.equal(await sends.send(link), "https://a.example/");
});
