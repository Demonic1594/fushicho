// Library plugins after Bluecord's settings, each against the stand-in for Discord.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "../helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const world = (name, settings, o) => discordWorld({ library: "bluecord-" + name, settings, ...o });

test("anti-message-delete: deleted messages stay, in the colour you pick, until the channel loads again", async () => {
  const w = await world("anti-message-delete");
  const m = w.message({});
  await w.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  assert.equal(w.D.dispatched.some((e) => e.type === "MESSAGE_DELETE"), false);
  assert.equal(w.row(m).message.textColor, w.run("(0xffe00404 | 0)"));
  assert.equal(w.row(m).backgroundHighlight, undefined);
  await w.dispatch({ type: "MESSAGE_DELETE", id: "999", channelId: "10" });
  assert.equal(w.D.dispatched.at(-1).id, "999", "one that isn't loaded is Discord's business");
  const own = await world("anti-message-delete", { color: "#00ff00" });
  const n = own.message({});
  await own.dispatch({ type: "MESSAGE_DELETE_BULK", ids: ["500"], channelId: "10" });
  assert.equal(own.row(n).message.textColor, -16711936);
  await own.dispatch({ type: "LOAD_MESSAGES_SUCCESS", channelId: "10", messages: [], isBefore: false, isAfter: false });
  assert.equal(own.row(n).message.textColor, undefined);
});

test("anti-message-edit: the earlier text stays above the new", async () => {
  const w = await world("anti-message-edit");
  const m = w.message({ content: "first" });
  await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "500", channel_id: "10", content: "second", edited_timestamp: "2024-03-05T15:00:00Z" } });
  m.content = "second";
  assert.match(w.rowText(m), /first[\s\S]*second/);
});

test("anti-reaction-delete: reactions others take away stay, your own go", async () => {
  const w = await world("anti-reaction-delete");
  await w.dispatch({ type: "MESSAGE_REACTION_REMOVE", userId: "200", messageId: "500" });
  assert.equal(w.D.dispatched.length, 0);
  await w.dispatch({ type: "MESSAGE_REACTION_REMOVE", userId: "100", messageId: "500" });
  assert.equal(w.D.dispatched.length, 1);
});

test("show-edit-timestamp and exact-timestamps", async () => {
  const w = await world("show-edit-timestamp");
  assert.equal(w.row(w.message({ editedTimestamp: new Date(2024, 2, 5, 15, 30) })).message.edited, "edited 2024-03-05 15:30");
  assert.equal(w.row(w.message({})).message.edited, "");
  const today = new Date();
  today.setHours(9, 5, 0, 0);
  assert.equal(w.row(w.message({ editedTimestamp: today })).message.edited, "edited 09:05");
  const exact = await world("exact-timestamps");
  assert.equal(exact.row(exact.message({ timestamp: new Date(2024, 2, 5, 15, 30, 9) })).message.timestamp, "2024-03-05 15:30:09");
  const us = await world("exact-timestamps", { format: "MM/DD/YYYY hh:mm:ss A" });
  assert.equal(us.row(us.message({ timestamp: new Date(2024, 2, 5, 15, 30, 9) })).message.timestamp, "03/05/2024 03:30:09 PM");
});

test("media-spoilers: pictures and videos you send are spoilers, other files not", async () => {
  const w = await world("media-spoilers");
  const upload = (filename, mimeType, old) => { w.D.next = { filename, mimeType, old }; w.run(`new (fushicho.metro.findByProps("CloudUpload").CloudUpload)(__test.discord.next).upload()`); return plain(w.D.uploaded); };
  assert.deepEqual(upload("a.png", "image/png"), { filename: "a.png", spoiler: true });
  assert.deepEqual(upload("a.mp4", undefined), { filename: "a.mp4", spoiler: true });
  assert.deepEqual(upload("a.txt", "text/plain"), { filename: "a.txt", spoiler: false });
  assert.deepEqual(upload("a.png", "image/png", true), { filename: "SPOILER_a.png" }, "a Discord without that switch goes by the name");
});

test("message-colors: names and texts, yours and other people's", async () => {
  const w = await world("message-colors", { otherName: "#ff0000", myText: "#00ff00" });
  const other = w.row(w.message({ author: "200" })).message;
  const mine = w.row(w.message({ author: "100" })).message;
  assert.equal(other.roleColor, -65536);
  assert.equal(other.textColor, undefined);
  assert.equal(mine.roleColor, undefined);
  assert.equal(mine.textColor, -16711936);
});

test("high-quality-icons: profile pictures in the chat load larger", async () => {
  const w = await world("high-quality-icons");
  assert.equal(w.row(w.message({})).message.avatarURL, "https://cdn.discordapp.com/avatars/1/a_b.webp?size=1024", "Discord 357 asks for 480 by itself");
});

test("reject-incoming-calls: a call neither rings nor waits", async () => {
  const w = await world("reject-incoming-calls");
  await w.dispatch({ type: "CALL_CREATE", channelId: "20", ringing: ["100"], ongoingRings: { 100: {} } });
  assert.deepEqual(plain(w.D.dispatched.at(-1).ringing), []);
  await w.pass(1000);
  assert.deepEqual(plain(w.D.calls.filter((c) => c[0] === "stopRinging")), [["stopRinging", "20"]]);
  assert.deepEqual(w.toasts(), ["Rejected a call from Ada"]);
  await w.dispatch({ type: "CALL_UPDATE", channelId: "20", ringing: ["200"], ongoingRings: {} });
  await w.pass(1000);
  assert.equal(w.D.calls.filter((c) => c[0] === "stopRinging").length, 1, "your own call to somebody");
});

test("do-not-add: leaves groups others add you to, not your own", async () => {
  const w = await world("do-not-add");
  const left = () => plain(w.D.calls.filter((c) => c[0] === "http.del").map((c) => c[1].url));
  await w.dispatch({ type: "CHANNEL_CREATE", channel: { id: "40", type: 3, ownerId: "100" } });
  await w.dispatch({ type: "CHANNEL_CREATE", channel: { id: "41", type: 0, guild_id: "1" } });
  await w.pass(1000);
  assert.deepEqual(left(), []);
  await w.dispatch({ type: "CHANNEL_CREATE", channel: { id: "42", type: 3, ownerId: "300", name: "Spam" } });
  await w.pass(1000);
  assert.deepEqual(left(), ["/channels/42"]);
  assert.deepEqual(w.toasts(), ["Left the group Spam"]);
  const friends = await world("do-not-add", { keepFriends: true });
  await friends.dispatch({ type: "CHANNEL_CREATE", channel: { id: "43", type: 3, ownerId: "200" } });
  await friends.pass(1000);
  assert.equal(friends.D.calls.filter((c) => c[0] === "http.del").length, 0);
});

test("anti-message-delete: a message that never went out can still be thrown away", async () => {
  const w = await world("anti-message-delete");
  for (const [id, state] of [["500", "SEND_FAILED"], ["501", "SENDING"]]) {
    const m = w.message({ id, author: "100", state });
    await w.dispatch({ type: "MESSAGE_DELETE", id, channelId: "10" });
    assert.equal(w.D.dispatched.at(-1).id, id, state);
    assert.equal(w.row(m).message.textColor, undefined);
  }
  w.message({ id: "502", state: "SENT" });
  await w.dispatch({ type: "MESSAGE_DELETE", id: "502", channelId: "10" });
  assert.equal(w.D.dispatched.some((e) => e.type === "MESSAGE_DELETE" && e.id === "502"), false);
});

test("anti-message-edit: a message that is edited all the time doesn't fill the screen or the memory", async () => {
  const w = await world("anti-message-edit");
  const m = w.message({ content: "tick 0" });
  for (let i = 1; i <= 200; i++) {
    await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "500", channel_id: "10", content: "tick " + i, edited_timestamp: "2024-03-05T15:00:00Z" } });
    m.content = "tick " + i;
  }
  const lines = w.rowText(m).split("\n");
  assert.ok(lines.length <= 30, lines.length + " lines");
  assert.match(lines.at(-2), /tick 199 /, "the latest ones stay");
});

test("anti-reaction-delete: someone who takes a reaction away and adds it again counts once", async () => {
  const w = await world("anti-reaction-delete");
  const event = (what, userId, name = "👍", more = {}) => ({ type: "MESSAGE_REACTION_" + what, userId, messageId: "500", channelId: "10", emoji: { id: null, name }, ...more });
  const count = () => w.D.dispatched.splice(0).length;
  await w.dispatch(event("ADD", "200"));
  assert.equal(count(), 1);
  for (let i = 0; i < 3; i++) {
    await w.dispatch(event("REMOVE", "200"));
    await w.dispatch(event("ADD", "200"));
  }
  assert.equal(count(), 0, "Discord still counts the first one");
  await w.dispatch(event("REMOVE", "200"));
  await w.dispatch(event("ADD", "200", "🎉"));
  await w.dispatch(event("ADD", "300"));
  await w.dispatch(event("ADD", "200", "👍", { messageId: "501" }));
  assert.equal(count(), 3, "another emoji, person or message is new");
  for (const reset of [{ type: "MESSAGE_REACTION_REMOVE_ALL", messageId: "500" }, { type: "LOAD_MESSAGES_SUCCESS", channelId: "10", messages: [{ id: "500", author: { id: "200" } }] }]) {
    await w.dispatch(event("REMOVE", "200"));
    await w.dispatch(reset);
    await w.dispatch(event("ADD", "200"));
    assert.equal(count(), 2, "after " + reset.type + " Discord's count is the real one");
  }
});

test("reject-incoming-calls: calling again straight away is rejected again", async () => {
  const w = await world("reject-incoming-calls");
  const stopped = () => w.D.calls.filter((c) => c[0] === "stopRinging").length;
  const ring = async (type) => { await w.dispatch({ type, channelId: "20", ringing: ["100"], ongoingRings: {} }); await w.pass(1000); };
  await ring("CALL_CREATE");
  await ring("CALL_UPDATE");
  assert.equal(stopped(), 1, "news about the same ring");
  await ring("CALL_CREATE");
  assert.equal(stopped(), 2, "a new call");
  await w.dispatch({ type: "CALL_UPDATE", channelId: "20", ringing: [], ongoingRings: {} });
  await ring("CALL_UPDATE");
  assert.equal(stopped(), 3, "rung again in a call that goes on");
});

test("do-not-add: a group you join with an invite link is yours to stay in", async () => {
  const left = (w) => plain(w.D.calls.filter((c) => c[0] === "http.del").map((c) => c[1].url));
  const create = { type: "CHANNEL_CREATE", channel: { id: "42", type: 3, ownerId: "300" } };
  const accept = (id) => ({ type: "INVITE_ACCEPT_SUCCESS", invite: { code: "x", channel: { id, type: 3 } } });
  for (const events of [[accept("42"), create], [create, accept("42")]]) {
    const w = await world("do-not-add");
    for (const e of events) await w.dispatch(e);
    await w.pass(3000);
    assert.deepEqual(left(w), []);
  }
  const other = await world("do-not-add");
  await other.dispatch(accept("50"));
  await other.dispatch(create);
  await other.pass(3000);
  assert.deepEqual(left(other), ["/channels/42"], "joining something else changes nothing");
});

test("exact-timestamps and show-edit-timestamp leave what other plugins add, whichever started first", async () => {
  const profiles = { setup: `__test.discord.profiles = { 200: { pronouns: "They/Them" } };` };
  const w = await world("exact-timestamps", {}, { ...profiles, also: { "vencord-user-messages-pronouns": {} } });
  const time = () => w.row(w.message({ timestamp: new Date(2024, 2, 5, 15, 30, 9) })).message.timestamp;
  assert.equal(time(), "2024-03-05 15:30:09 · they/them");
  w.fushicho.plugins.stop("bluecord-exact-timestamps");
  w.fushicho.plugins.start("bluecord-exact-timestamps");
  assert.equal(time(), "2024-03-05 15:30:09 · they/them");

  const e = await world("show-edit-timestamp", {}, { also: { "vencord-message-logger": {} } });
  e.fushicho.plugins.stop("bluecord-show-edit-timestamp");
  e.fushicho.plugins.start("bluecord-show-edit-timestamp");
  const m = e.message({ editedTimestamp: new Date(2024, 2, 5, 15, 30) });
  assert.equal(e.row(m).message.edited, "edited 2024-03-05 15:30");
  await e.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  assert.equal(e.row(m).message.edited, "edited 2024-03-05 15:30, deleted");
});

test("message-colors: a deleted message keeps the colour that says so", async () => {
  const w = await world("anti-message-delete", {}, { also: { "bluecord-message-colors": { otherText: "#00ff00" } } });
  const m = w.message({});
  assert.equal(w.row(m).message.textColor, -16711936);
  await w.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  assert.equal(w.row(m).message.textColor, w.run("(0xffe00404 | 0)"));
});

test("exact-timestamps and high-quality-icons: rows without a time or a picture stay without", async () => {
  const w = await world("exact-timestamps");
  assert.equal(w.row(w.message({ noTime: true })).message.timestamp, undefined);
  assert.equal(w.row(w.message({ type: 7 })).message.timestamp, undefined);
  const icons = await world("high-quality-icons");
  assert.equal(icons.row(icons.message({ noTime: true })).message.avatarURL, undefined);
});

test("anti-message-delete: a picture without text says that it was deleted; turned off, the plugin lets all go", async () => {
  const w = await world("anti-message-delete");
  w.message({ id: "500" });
  w.message({ id: "501", content: "", attachments: [{ id: "1", url: "a.png" }] });
  w.openChat();
  for (const id of ["500", "501"]) await w.dispatch({ type: "MESSAGE_DELETE", id, channelId: "10" });
  await w.draw();
  assert.equal(w.chat.rows["500"].message.edited, "");
  assert.equal(w.chat.rows["501"].message.edited, "deleted", "there is no text to colour");
  w.stop();
  await w.draw();
  assert.deepEqual(Object.keys(w.chat.rows), []);
});

test("anti-reaction-delete: turned off, the plugin takes away what others had taken away", async () => {
  const w = await world("anti-reaction-delete");
  const e = { type: "MESSAGE_REACTION_REMOVE", userId: "200", messageId: "500", channelId: "10", emoji: { id: null, name: "👍" } };
  await w.dispatch(e);
  assert.equal(w.D.dispatched.length, 0);
  w.stop();
  await w.draw();
  assert.deepEqual(plain(w.D.dispatched), [e]);
});
