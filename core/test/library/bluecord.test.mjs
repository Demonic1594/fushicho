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
  assert.equal(w.row(w.message({ editedTimestamp: new Date(2024, 2, 5, 15, 30) })).message.edited, "(edited 2024-03-05 15:30)");
  assert.equal(w.row(w.message({})).message.edited, undefined);
  const today = new Date();
  today.setHours(9, 5, 0, 0);
  assert.equal(w.row(w.message({ editedTimestamp: today })).message.edited, "(edited 09:05)");
  const exact = await world("exact-timestamps");
  assert.equal(exact.row(exact.message({ timestamp: new Date(2024, 2, 5, 15, 30, 9) })).message.timestamp, "2024-03-05 15:30:09");
  const us = await world("exact-timestamps", { format: "MM/DD/YYYY hh:mm:ss A" });
  assert.equal(us.row(us.message({ timestamp: new Date(2024, 2, 5, 15, 30, 9) })).message.timestamp, "03/05/2024 03:30:09 PM");
});

test("media-spoilers: pictures and videos you send are spoilers, other files not", async () => {
  const w = await world("media-spoilers");
  const upload = (filename, mimeType) => { w.D.next = { filename, mimeType }; w.run(`new (fushicho.metro.findByProps("CloudUpload").CloudUpload)(__test.discord.next).upload()`); return w.D.uploads.at(-1); };
  assert.equal(upload("a.png", "image/png"), "SPOILER_a.png");
  assert.equal(upload("a.mp4", undefined), "SPOILER_a.mp4");
  assert.equal(upload("a.txt", "text/plain"), "a.txt");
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
  assert.equal(w.row(w.message({})).message.avatarURL, "https://cdn.discordapp.com/avatars/1/a_b.webp?size=256");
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
