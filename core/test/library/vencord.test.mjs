// Library plugins after Vencord ones, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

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
