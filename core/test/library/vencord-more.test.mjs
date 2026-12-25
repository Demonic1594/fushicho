// The second group of library plugins after Vencord ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "vencord-" + name, settings, ...o });
const answers = (table) => (url) => {
  const hit = Object.keys(table).find((k) => String(url).includes(k));
  return Promise.resolve(hit ? { status: 200, text: () => Promise.resolve(typeof table[hit] === "string" ? table[hit] : JSON.stringify(table[hit])) } : { status: 404, text: () => Promise.resolve("") });
};
const send = (w, event) => w.dispatch(w.run("(function (o) { return JSON.parse(o); })")(JSON.stringify(event)));
const said = async (w, name, args, channel) => (await w.command(name, args || {}, channel)).local[0];
const labels = async (w, m) => Object.keys(await w.menu(m));
const calls = (w, name) => plain(w.D.calls.filter((c) => c[0] === name)).map((c) => c[1]);
const store = (id, name, methods) => ({ id, code: `function S() {} S.prototype.getName = function () { return ${JSON.stringify(name)}; }; S.prototype.addChangeListener = function () {}; var D = globalThis.__test.discord, P = S.prototype; ${methods} module.exports = new S(); module.exports._dispatchToken = "x";` });
const ME = "100";

test("copy-emoji-markdown: every emoji of a message, as text that Discord understands", async () => {
  const w = await world("copy-emoji-markdown");
  await w.menu({ content: "a <:cat:123456789012345678> <a:run~1:223456789012345678> \u{1F600} <:cat:123456789012345678>" });
  await w.press("Copy emoji markdown");
  assert.equal(w.D.copied, "<:cat:123456789012345678> <a:run:223456789012345678> \u{1F600}");
  assert.deepEqual(await labels(w, w.message({ id: "2", content: "none 12 #" })), []);
});

test("copy-file-contents: the text of a small text file", async () => {
  const w = await world("copy-file-contents", {}, { fetch: answers({ "notes.txt": "line one\nline two" }) });
  await w.menu({ content: "", attachments: [{ id: "1", filename: "notes.txt", size: 17, content_type: "text/plain; charset=utf-8", url: "https://cdn.discordapp.com/attachments/1/2/notes.txt" }] });
  await w.press("Copy file contents");
  assert.equal(w.D.copied, "line one\nline two");
  assert.deepEqual(await labels(w, w.message({ id: "2", attachments: [{ id: "1", filename: "a.png", size: 5, content_type: "image/png", url: "https://x.example/a.png" }] })), []);
});

test("dearrow: a video's crowd-sourced title and picture, and back", async () => {
  const fetch = answers({ "branding?videoID=abcdefghijk": { titles: [{ title: ">How >Glass is made", votes: 2 }], thumbnails: [{ timestamp: 12.5, votes: 1, original: false }] } });
  const embed = { type: "video", rawTitle: "YOU WON'T BELIEVE THIS", provider: { name: "YouTube" }, video: { url: "https://www.youtube.com/embed/abcdefghijk" }, thumbnail: { url: "https://i.ytimg.com/a.jpg", proxyURL: "https://p.example/a.jpg", width: 10, height: 5 } };
  const w = await world("dearrow", {}, { fetch });
  const m = w.message({ id: "500", content: "x", embeds: [embed] });
  w.row(m);
  await w.settle();
  const shown = () => plain(w.row(m).message.embeds[0]);
  assert.equal(shown().rawTitle, "How Glass is made");
  assert.equal(shown().thumbnail.proxyURL, "https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=abcdefghijk&time=12.5");
  assert.equal(shown().thumbnail.width, 10);
  assert.equal(embed.rawTitle, "YOU WON'T BELIEVE THIS", "the message itself stays");
  await w.menu(m);
  await w.press("Show original title");
  assert.equal(shown().rawTitle, "YOU WON'T BELIEVE THIS");
  const only = await world("dearrow", { replace: "Only pictures" }, { fetch });
  const n = only.message({ id: "500", content: "x", embeds: [embed] });
  only.row(n);
  await only.settle();
  assert.equal(only.row(n).message.embeds[0].rawTitle, "YOU WON'T BELIEVE THIS");
});

test("image-filename: the name under a picture, the whole link for GIF sites", async () => {
  const w = await world("image-filename");
  assert.match(w.rowText({ content: "", attachments: [{ id: "1", filename: "holiday.png", url: "https://cdn.discordapp.com/attachments/1/2/holiday.png?ex=1" }] }), /holiday\.png$/);
  assert.match(w.rowText(w.message({ id: "2", content: "x", embeds: [{ type: "gifv", url: "https://tenor.com/view/cat-1", provider: { name: "Tenor" } }] })), /https:\/\/tenor\.com\/view\/cat-1/);
  assert.equal(w.rowText(w.message({ id: "3", content: "x", attachments: [{ id: "1", filename: "a.zip", url: "https://a.example/a.zip" }] })), "x");
  const full = await world("image-filename", { full: true });
  assert.match(full.rowText({ content: "", attachments: [{ id: "1", filename: "holiday.png", url: "https://cdn.discordapp.com/attachments/1/2/holiday.png?ex=1" }] }), /https:\/\/cdn\.discordapp\.com\/attachments\/1\/2\/holiday\.png$/);
});

const LINK = "https://discord.com/channels/1/11/700000000000000001";
test("message-link-embeds: a card with the message behind a link", async () => {
  const w = await world("message-link-embeds");
  w.D.http = () => ({ ok: true, body: [{ id: "700000000000000001", channel_id: "11", content: "the **answer**", author: { id: "300", username: "bob", avatar: "abc" }, timestamp: "2026-01-02T03:04:05Z", attachments: [{ filename: "a.png", content_type: "image/png", url: "https://c.example/a.png", proxy_url: "https://m.example/a.png", width: 4, height: 3 }], embeds: [] }] });
  const m = w.message({ id: "500", content: "see " + LINK });
  w.row(m); w.row(m);
  await w.settle();
  const e = plain(w.row(m).message.embeds);
  assert.equal(e.length, 1);
  assert.equal(e[0].rawDescription, "the **answer**");
  assert.equal(e[0].author.name, "bob");
  assert.match(e[0].footer.text, /Home.*#off-topic/);
  assert.equal(e[0].image.proxyURL, "https://m.example/a.png");
  assert.equal(calls(w, "http.get").length, 1, "asked once");
  assert.equal(m.embeds.length, 0, "the message itself stays");
  const own = w.message({ id: "700000000000000002", channel_id: "10", content: "nearby" });
  assert.equal(plain(w.row(w.message({ id: "501", content: "https://discord.com/channels/1/10/" + own.id })).message.embeds)[0].rawDescription, "nearby", "one that is loaded needs no request");
  const not = await world("message-link-embeds", { ids: "11" });
  not.row({ content: LINK });
  await not.settle();
  assert.equal(calls(not, "http.get").length, 0);
  const hidden = await world("message-link-embeds");
  hidden.D.permissions = false;
  hidden.row({ content: LINK });
  await hidden.settle();
  assert.equal(calls(hidden, "http.get").length, 0, "a channel you can't see");
});

test("platform-indicators: what someone is online with, next to their name", async () => {
  const w = await world("platform-indicators");
  w.D.clients = { 200: { mobile: "online", desktop: "idle" } };
  assert.equal(w.row({ content: "x" }).message.username, "Ada \u{1F5A5}\uFE0F\u{1F4F1}");
  assert.equal(w.row(w.message({ id: "2", author: "300" })).message.username, "bob");
});

test("review-db: what people wrote about someone", async () => {
  const w = await world("review-db", {}, { fetch: answers({ "/users/200/reviews": { success: true, reviewCount: 2, hasNextPage: false, reviews: [{ id: 0, comment: "Be nice", type: 3, timestamp: 0, sender: { username: "Warning", discordID: "1" } }, { id: 5, comment: "Very **kind**", type: 0, timestamp: 1700000000, sender: { username: "carol", discordID: "900" } }, { id: 6, comment: "bad", type: 0, timestamp: 1700000000, sender: { username: "blockedone", discordID: "300" } }] } }) });
  w.D.blocked["300"] = true;
  const out = await said(w, "reviews", { user: "200" });
  assert.match(out, /Ada/);
  assert.match(out, /\*\*carol\*\*.*<t:1700000000:d>\n> Very \*\*kind\*\*/);
  assert.ok(!/blockedone/.test(out));
  assert.match(out, /Be nice/);
});

test("role-color-everywhere: mentions in the person's colour; whole messages if you like", async () => {
  const w = await world("role-color-everywhere");
  w.D.members["1:200"].colorString = "#ff0000";
  const nodes = (id) => [{ type: "mention", userId: id, parsedUserId: id, content: [{ type: "text", content: "@Ada" }] }];
  assert.equal(w.row({ content: "x", nodes: nodes("200") }).message.content[0].roleColor, -65536);
  assert.equal(w.row(w.message({ id: "2", nodes: nodes("999") })).message.content[0].roleColor, undefined);
  assert.equal(w.row(w.message({ id: "3" })).message.textColor, undefined);
  const all = await world("role-color-everywhere", { messages: true, strength: 100 });
  all.D.members["1:200"].colorString = "#ff0000";
  assert.equal(all.row({ content: "x" }).message.textColor, -65536);
});

test("user-voice-show: a speaker next to people in a voice channel, and a way there", async () => {
  const w = await world("user-voice-show");
  w.D.channels["40"] = { id: "40", type: 2, guild_id: "1", name: "Lounge" };
  w.D.voice = { "200": { userId: "200", channelId: "40" } };
  assert.equal(w.row({ content: "x" }).message.username, "Ada \u{1F50A}");
  assert.equal(w.row(w.message({ id: "2", author: "300" })).message.username, "bob");
  await w.menu(w.message({ id: "3" }));
  await w.press("In voice: Lounge");
  assert.deepEqual(calls(w, "transitionToChannel"), ["40"]);
});

test("voice-download: the file of a voice message", async () => {
  const w = await world("voice-download");
  await w.menu({ content: "", flags: 8192, attachments: [{ id: "1", filename: "voice-message.ogg", waveform: "AAA", url: "https://cdn.discordapp.com/attachments/1/2/voice-message.ogg?ex=1" }] });
  await w.press("Download voice message");
  assert.deepEqual(plain(w.T.opened), ["https://cdn.discordapp.com/attachments/1/2/voice-message.ogg?ex=1"]);
  assert.deepEqual(await labels(w, w.message({ id: "2", content: "x" })), []);
});

test("permissions-viewer: what someone may do, and which role gives it", async () => {
  const w = await world("permissions-viewer");
  w.D.guilds["1"].ownerId = "300";
  const roles = w.D.guilds["1"].roles;
  roles["1"] = { id: "1", name: "@everyone", permissions: "1024", position: 0 };
  roles["77"] = { id: "77", name: "Mod", permissions: String(8192 + 1024), position: 5 };
  const out = await said(w, "permissions", { user: "200" });
  assert.match(out, /Ada/);
  assert.match(out, /Manage Messages\*?\*?: Mod/);
  assert.match(out, /View Channels\*?\*?: Mod/, "the highest role that gives it");
  assert.match(await said(w, "permissions", { role: "77" }), /Mod[\s\S]*Manage Messages/);
  assert.match(await said(w, "permissions", { user: "200" }, "20"), /server/);
});

test("no-profile-themes: nobody's profile has colours but yours", async () => {
  const w = await world("no-profile-themes");
  const fetched = async (id) => { await send(w, { type: "USER_PROFILE_FETCH_SUCCESS", userProfile: { user: { id }, user_profile: { bio: "hi", theme_colors: [1, 2] }, guild_member_profile: { theme_colors: [3, 4] } } }); return plain(w.D.dispatched.at(-1)).userProfile; };
  const e = await fetched("200");
  assert.deepEqual([e.user_profile.theme_colors, e.user_profile.bio, e.guild_member_profile.theme_colors], [null, "hi", null]);
  assert.deepEqual((await fetched(ME)).user_profile.theme_colors, [1, 2]);
});

test("valid-reply: loads the message that an answer is about, once", async () => {
  const record = { id: 6021, code: `module.exports = { createMessageRecord: function (o) { return { id: o.id, channel_id: o.channel_id, content: o.content, record: true }; }, updateMessageRecord: function () {} };` };
  const w = await world("valid-reply", {}, { modules: [store(6022, "ReferencedMessageStore", "P.getMessageByReference = function (r) { return { state: 1 }; }; P.getMessage = function () { return { state: 1 }; }; D.refs = P;"), record] });
  w.D.http = () => ({ ok: true, body: [{ id: "400", channel_id: "10", content: "old", author: { id: "300" } }] });
  const ref = { channel_id: "10", message_id: "400" };
  const ask = () => plain(w.run("(function (r) { return fushicho.metro.findByStoreName('ReferencedMessageStore').getMessageByReference(JSON.parse(r)); })")(JSON.stringify(ref)));
  assert.equal(ask().state, 1);
  const m = w.message({ id: "500", type: 19, messageReference: ref });
  w.row(m); w.row(m);
  await w.wait(2000);
  assert.deepEqual(ask(), { state: 0, message: { id: "400", channel_id: "10", content: "old", record: true } });
  assert.equal(calls(w, "http.get").length, 1);
  w.stop();
  assert.equal(ask().state, 1);
});

const GAME = { modules: [{ id: 6023, code: `var on = true; module.exports = { ShowCurrentGame: { getSetting: function () { return on; }, updateSetting: function (v) { on = v; __test.discord.game = v; } } };` }] };
test("game-activity-toggle: others see what you play, or not", async () => {
  const w = await world("game-activity-toggle", {}, GAME);
  assert.match(await said(w, "gameactivity"), /no longer/);
  assert.equal(w.D.game, false);
  assert.match(await said(w, "gameactivity"), /see/);
  assert.equal(w.D.game, true);
});

test("pause-invites-forever: a server's invites stop working until you say so", async () => {
  const w = await world("pause-invites-forever");
  w.D.guilds["1"].features = ["COMMUNITY"];
  await w.command("pauseinvites");
  assert.deepEqual(calls(w, "http.patch"), [{ url: "/guilds/1", body: { features: ["COMMUNITY", "INVITES_DISABLED"] } }]);
  w.D.guilds["1"].features = ["COMMUNITY", "INVITES_DISABLED"];
  await w.command("pauseinvites");
  assert.deepEqual(calls(w, "http.patch").at(-1).body.features, ["COMMUNITY"]);
  w.D.permissions = false;
  assert.match(await said(w, "pauseinvites"), /may/);
  assert.equal(calls(w, "http.patch").length, 2);
});

test("music-rich-presence: the song that Last.fm says you play, gone when it ends", async () => {
  let track = { name: "Song", artist: { "#text": "Band" }, album: { "#text": "Record" }, url: "https://last.fm/song", image: [{ size: "large", "#text": "https://i.example/a.png" }], "@attr": { nowplaying: "true" } };
  const asked = [];
  const fetch = (url) => { asked.push(url); return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify({ recenttracks: { track: [track] } })) }); };
  const w = await world("music-rich-presence", { username: "ada", apiKey: "k", appId: "123456789012345678" }, { fetch });
  await w.wait(1000);
  const last = () => plain(w.D.dispatched.filter((e) => e.type === "LOCAL_ACTIVITY_UPDATE").at(-1) || {}).activity;
  assert.match(asked[0], /ws\.audioscrobbler\.com.*user=ada/);
  assert.deepEqual([last().type, last().details, last().state, last().assets.large_text], [2, "Song", "Band", "Record"]);
  assert.match(last().assets.large_image, /i\.example/);
  const before = w.D.dispatched.length;
  await w.wait(31000);
  assert.equal(w.D.dispatched.length, before, "the same song isn't sent again");
  track = { ...track, "@attr": undefined };
  await w.wait(31000);
  assert.equal(last(), null);
  const bare = await world("music-rich-presence", { username: "ada", apiKey: "k" }, { fetch: answers({ audioscrobbler: { recenttracks: { track: [{ ...track, "@attr": { nowplaying: "true" } }] } } }) });
  await bare.wait(1000);
  assert.equal(plain(bare.D.dispatched.filter((e) => e.type === "LOCAL_ACTIVITY_UPDATE").at(-1)).activity.assets.large_image, undefined, "a picture needs an app");
  const lb = await world("music-rich-presence", { service: "ListenBrainz", username: "ada" }, { fetch: answers({ "api.listenbrainz.org/1/user/ada/playing-now": { payload: { count: 1, listens: [{ track_metadata: { track_name: "T", artist_name: "A", release_name: "R" } }] } } }) });
  await lb.wait(1000);
  assert.equal(plain(lb.D.dispatched.filter((e) => e.type === "LOCAL_ACTIVITY_UPDATE").at(-1)).activity.details, "T");
});

test("show-timeout-duration: how much longer someone's timeout lasts", async () => {
  const w = await world("show-timeout-duration");
  w.D.members["1:200"].communicationDisabledUntil = new Date(Date.now() + 65 * 60000).toISOString();
  assert.match(w.row({ content: "x" }).message.username, /^Ada \u23F3 1h 5m$/);
  w.D.members["1:200"].communicationDisabledUntil = new Date(Date.now() - 1000).toISOString();
  assert.equal(w.row(w.message({ id: "2" })).message.username, "Ada");
});

test("valid-user: @unknown-user gets its name", async () => {
  const w = await world("valid-user");
  w.D.http = () => ({ ok: true, body: { id: "999", username: "zed", global_name: "Zed" } });
  const m = w.message({ id: "500", nodes: [{ type: "mention", userId: null, parsedUserId: "999", content: [{ type: "text", content: "@unknown-user" }] }] });
  w.row(m); w.row(m);
  await w.wait(1500);
  assert.deepEqual(calls(w, "http.get").map((c) => c.url), ["/users/999"]);
  assert.deepEqual(plain(w.D.dispatched.filter((e) => e.type === "USER_UPDATE").at(-1).user).username, "zed");
  assert.equal(w.row(m).message.content[0].content[0].content, "@Zed");
});

test("view-icons: pictures of people and servers, large", async () => {
  const w = await world("view-icons", { size: 2048, format: "png" });
  w.D.users["200"].avatar = "abc";
  await w.menu({ content: "x" });
  await w.press("View avatar");
  assert.equal(plain(w.T.opened).at(-1), "https://cdn.discordapp.com/avatars/200/abc.png?size=2048");
  w.D.guilds["1"].icon = "a_fff";
  await w.command("viewicon", { what: "Server icon" });
  assert.equal(plain(w.T.opened).at(-1), "https://cdn.discordapp.com/icons/1/a_fff.webp?size=2048&animated=true");
  assert.match(await said(w, "viewicon", { what: "Server banner" }), /no/i);
});

test("jump-to-top: the channel's first message", async () => {
  const w = await world("jump-to-top");
  await w.command("top");
  const jump = () => { const j = calls(w, "jumpToMessage").at(-1); return [j.channelId, j.messageId]; };
  assert.deepEqual(jump(), ["10", "10"]);
  // All of it is loaded: Discord ignores a jump to a message it knows isn't there.
  w.message({ id: "400" });
  w.message({ id: "401" });
  w.D.complete = true;
  await w.command("top");
  assert.deepEqual(jump(), ["10", "400"]);
});

test("member-count: online, all, and in voice", async () => {
  const w = await world("member-count");
  w.D.http = () => ({ ok: true, body: { approximate_member_count: 1200, approximate_presence_count: 340 } });
  w.D.channels["40"] = { id: "40", type: 2, guild_id: "1", name: "Lounge" };
  w.D.vocal = [w.D.channels["40"]];
  w.D.voice = { "200": { userId: "200", channelId: "40" } };
  assert.match(await said(w, "membercount"), /340 online.*1\s200 members.*1 in voice/s);
});

test("show-hidden-channels: a list of the channels that are hidden from you", async () => {
  const w = await world("show-hidden-channels");
  w.D.channels["12"] = { id: "12", type: 0, guild_id: "1", name: "staff", topic: "Secret things", position: 3, lastMessageId: "1100000000000000000" };
  w.D.channels["13"] = { id: "13", type: 2, guild_id: "1", name: "Meeting", position: 1 };
  w.D.voice = { "200": { userId: "200", channelId: "13" } };
  w.D.permissions = false;
  const out = await said(w, "hiddenchannels");
  assert.match(out, /#staff[\s\S]*<t:\d+:R>[\s\S]*Secret things/);
  assert.match(out, /Meeting[\s\S]*Ada/);
  const voice = await world("show-hidden-channels", { which: "Voice channels" });
  voice.D.permissions = false;
  assert.match(await said(voice, "hiddenchannels"), /no/i);
  w.D.permissions = true;
  assert.match(await said(w, "hiddenchannels"), /no/i);
});

test("mutual-group-dms: groups you share with someone", async () => {
  const w = await world("mutual-group-dms");
  w.D.channels["30"].recipients = ["200", "300"];
  assert.match(await said(w, "mutualgroups", { user: "200" }), /https:\/\/discord\.com\/channels\/@me\/30/);
  assert.match(await said(w, "mutualgroups", { user: "999" }), /no/i);
});

test("sort-friend-requests: the newest first, with their dates", async () => {
  const w = await world("sort-friend-requests", {}, { without: [5008], modules: [store(6024, "RelationshipStore", "P.getMutableRelationships = function () { return new Map([['200', 3], ['300', 3], ['301', 4]]); }; P.getSince = function (id) { return id === '200' ? '2026-01-01T00:00:00Z' : '2026-02-01T00:00:00Z'; }; P.isBlocked = function () { return false; }; P.getNickname = function () {};")] });
  const out = await said(w, "friendrequests");
  assert.ok(out.indexOf("bob") < out.indexOf("Ada") && out.indexOf("bob") !== -1, out);
  assert.match(out, /<t:1767225600:d>/);
  assert.match(await said(w, "friendrequests", { sent: true }), /301/);
});

test("override-forum-defaults: your order and look for forums, unless you picked another there", async () => {
  const classes = { id: 6025, code: `function Base() {} Base.prototype.getDefaultSortOrder = function () { return 0; }; Base.prototype.getDefaultLayout = function () { return 1; }; Base.prototype.isForumLikeChannel = function () { return true; }; module.exports = { ChannelRecordBase: Base, createChannelRecordFromServer: function () { return new Base(); } };` };
  const w = await world("override-forum-defaults", { layout: 2, order: 1 }, { modules: [classes] });
  const forum = w.find("createChannelRecordFromServer").createChannelRecordFromServer();
  assert.deepEqual([forum.getDefaultLayout(), forum.getDefaultSortOrder()], [2, 1]);
  w.stop();
  assert.deepEqual([forum.getDefaultLayout(), forum.getDefaultSortOrder()], [1, 0]);
});

test("greet-sticker-picker: any of the hello stickers", async () => {
  const w = await world("greet-sticker-picker", {}, { modules: [{ id: 6026, code: `module.exports = { WELCOME_STICKERS: [{ id: "71", description: "Wumpus waves hello", name: "Wave" }, { id: "72", description: "Clyde says hi", name: "Hi" }] };` }] });
  await w.menu({ type: 7, content: "" });
  await w.press("Greet: Clyde");
  const post = calls(w, "http.post").at(-1);
  assert.equal(post.url, "/channels/10/greet");
  assert.deepEqual(post.body.sticker_ids, ["72"]);
  assert.equal(post.body.message_reference.message_id, "500");
  assert.deepEqual(await labels(w, w.message({ id: "2", content: "x" })), []);
});

const EMOJIS = [store(6027, "EmojiStore", `var all = [{ id: "1", name: "cat1", guildId: "1" }, { id: "2", name: "cat2", guildId: "2" }, { uniqueName: "cat", surrogates: "c" }, { id: "3", name: "cat3", guildId: "1" }];
  P.searchWithoutFetchingLatest = function (o) { D.search = o; return { unlocked: all.slice(0, o.count || 99), locked: [{ id: "9", name: "locked", guildId: "2" }] }; };
  P.getDisambiguatedEmojiContext = function () { return { favoriteEmojisWithoutFetchingLatest: [{ id: "3", name: "cat3" }, { uniqueName: "cat" }] }; };`)];
const search = (w, o) => plain(w.run("(function (o) { return fushicho.metro.findByStoreName('EmojiStore').searchWithoutFetchingLatest(JSON.parse(o)); })")(JSON.stringify({ channel: { id: "10", guild_id: "1" }, query: "cat", count: 2, matchComparator: 1, ...o })));
test("no-server-emojis: only standard emojis while you type, or also this server's", async () => {
  const w = await world("no-server-emojis", {}, { modules: EMOJIS });
  assert.deepEqual(search(w), { unlocked: [{ uniqueName: "cat", surrogates: "c" }], locked: [] });
  const here = await world("no-server-emojis", { show: "And this server's" }, { modules: EMOJIS });
  assert.deepEqual(search(here).unlocked.map((e) => e.id || e.uniqueName), ["1", "cat"]);
});

test("favorite-emoji-first: your favourites lead the suggestions", async () => {
  const w = await world("favorite-emoji-first", {}, { modules: EMOJIS });
  assert.deepEqual(search(w).unlocked.map((e) => e.id || e.uniqueName), ["3", "cat"]);
  assert.deepEqual(search(w, { count: 4 }).unlocked.map((e) => e.id || e.uniqueName), ["3", "cat", "1", "2"]);
});

test("edit-users: another name, picture and colour for someone, only for you", async () => {
  const w = await world("edit-users");
  await w.command("edituser", { user: "200", name: "Boss", avatar: "https://i.example/a.png", color: "#00ff00" });
  const m = w.message({ id: "500" });
  const row = w.row(m).message;
  assert.deepEqual([row.username, row.avatarURL, row.usernameColor], ["Boss", "https://i.example/a.png", -16711936]);
  assert.match(await said(w, "edituser", { user: "200", avatar: "nope" }), /https/);
  await w.command("edituser", { user: "200" });
  assert.equal(w.row(w.message({ id: "501" })).message.username, "Ada");
});

test("show-connections: the accounts on someone's profile, with links", async () => {
  const w = await world("show-connections");
  w.D.http = () => ({ ok: true, body: { connected_accounts: [{ type: "github", id: "77", name: "ada-l", verified: true }, { type: "steam", id: "765", name: "Ada", verified: false }, { type: "xbox", id: "5", name: "AdaX", verified: false }] } });
  const out = await said(w, "connections", { user: "200" });
  assert.match(out, /GitHub: \[ada-l\]\(<https:\/\/github\.com\/ada-l>\) \u2713/);
  assert.match(out, /Steam: \[Ada\]\(<https:\/\/steamcommunity\.com\/profiles\/765>\)/);
  assert.match(out, /Xbox: AdaX/);
});

test("implicit-relationships: people you often write with who are no friends", async () => {
  const w = await world("implicit-relationships", {}, { modules: [store(6028, "UserAffinitiesV2Store", "P.getUserAffinities = function () { return [{ otherUserId: '200', communicationRank: 1 }, { otherUserId: '300', communicationRank: 9 }, { otherUserId: '301', communicationRank: 12 }]; };")] });
  const out = await said(w, "implicitfriends");
  assert.ok(!/Ada/.test(out), out);
  assert.ok(out.indexOf("301") < out.indexOf("bob") && out.indexOf("301") !== -1, out);
});
