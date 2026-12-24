// A chat that is open shows what plugins do to its rows at once: when they ask
// for it (redraw), when they start or stop, and when their settings change.
// Discord itself only draws rows again whose message changed.
import test from "node:test";
import assert from "node:assert/strict";
import { discordWorld, textOf } from "./helpers/discord.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const texts = (chat) => Object.fromEntries(Object.entries(chat.rows).map(([id, r]) => [id, textOf(r.message.content)]));
async function open(o) {
  const w = await discordWorld(o);
  for (const id of ["500", "501", "502"]) w.message({ id, content: "text " + id });
  w.openChat();
  return w;
}
/** Lets the redraws that are due happen. */
async function draw(w) {
  for (let i = 0; i < 4; i++) { w.tick(100); await w.settle(); }
}

test("redraw: a row on screen changes at once, and only that row", async () => {
  const marked = new Set();
  const w = await open({ plugin(api) { api.discord.onRow((row, m) => { if (marked.has(m.id)) api.discord.addText(row, " (marked)"); }); } });
  marked.add("501");
  w.D.view.update();
  assert.equal(texts(w.chat)["501"], "text 501", "Discord sees no difference by itself");
  w.api.discord.redraw("10", "501");
  await draw(w);
  assert.deepEqual(texts(w.chat), { 500: "text 500", 501: "text 501 (marked)", 502: "text 502" });
  assert.deepEqual(plain(w.chat.changes), [[[2, "501"]]]);
  w.D.view.update();
  assert.equal(w.chat.changes.length, 1, "drawn once, not at every later change too");
});

test("redraw: other parts of Discord hear nothing of it", async () => {
  const w = await open({ plugin() {} });
  const before = w.D.dispatched.length;
  const old = w.D.messages["501"];
  w.api.discord.redraw("10", "501");
  await draw(w);
  assert.equal(w.D.dispatched.length, before, "no event: Discord saves those messages on the phone");
  assert.notEqual(w.D.messages["501"], old, "a new object, else Discord wouldn't look at the message");
  assert.deepEqual(plain(w.D.messages["501"]), plain(old));
  assert.deepEqual(plain(w.chat.changes), [[[2, "501"]]]);
});

test("redraw: with changes to the message, for this phone only", async () => {
  const w = await open({ plugin() {} });
  w.api.discord.redraw("10", "501", { content: "changed here" });
  await draw(w);
  assert.equal(texts(w.chat)["501"], "changed here");
});

test("redraw: many at once are one update of the chat", async () => {
  const w = await open({ plugin() {} });
  for (const id of ["500", "501", "502", "404"]) w.api.discord.redraw("10", id);
  w.api.discord.redraw("no such channel", "500");
  await draw(w);
  assert.deepEqual(plain(w.chat.changes), [[[2, "500"], [2, "501"], [2, "502"]]]);
});

test("redraw: a chat opened later draws its rows as new, not as changes", async () => {
  const w = await open({ plugin() {} });
  w.api.discord.redraw("10", "501");
  await draw(w);
  w.D.view = null;
  w.openChat();
  assert.equal(w.D.messages["501"].content, "text 501");
  assert.equal(w.chat.rows["501"].changeType, 0);
  w.D.view.update();
  assert.equal(w.chat.changes.length, 0);
});

const loud = { plugin(api) { api.discord.onRow((row) => { api.discord.addText(row, api.settings.get("mark")); }); }, page: { items: [{ type: "text", key: "mark", title: "Mark", default: "!" }] } };

test("a plugin that changes rows shows in the open chat as soon as it is turned off or on", async () => {
  const w = await open(loud);
  assert.equal(texts(w.chat)["500"], "text 500!");
  w.fushicho.plugins.setEnabled("probe", false);
  await draw(w);
  assert.deepEqual(texts(w.chat), { 500: "text 500", 501: "text 501", 502: "text 502" });
  assert.equal(w.chat.changes.length, 1);
  w.fushicho.plugins.setEnabled("probe", true);
  await draw(w);
  assert.deepEqual(texts(w.chat), { 500: "text 500!", 501: "text 501!", 502: "text 502!" });
  assert.equal(w.chat.changes.length, 2);
});

test("a changed setting of a plugin that changes rows shows in the open chat, once typing has stopped", async () => {
  const w = await open(loud);
  for (const mark of ["?", "??", "???"]) { w.api.settings.set("mark", mark); w.tick(50); await w.settle(); }
  await draw(w);
  assert.deepEqual(texts(w.chat), { 500: "text 500???", 501: "text 501???", 502: "text 502???" });
  assert.equal(w.chat.changes.length, 1);
  w.api.storage.set("other", 1); // a plugin's own notes are no setting
  await draw(w);
  assert.equal(w.chat.changes.length, 1);
});

test("a plugin that leaves rows alone never redraws the chat", async () => {
  const w = await open({ plugin() {}, page: loud.page });
  w.api.settings.set("mark", "?");
  w.fushicho.plugins.setEnabled("probe", false);
  await draw(w);
  assert.equal(w.chat.changes.length, 0);
});

test("starting Discord with plugins that change rows redraws nothing", async () => {
  const w = await discordWorld(loud);
  await draw(w);
  assert.equal((w.D.emitted || []).length, 0);
});

test("redraw without Discord's message cache or chat list: falls back to an event, says so once", async () => {
  const seen = [];
  const w = await discordWorld({ without: [5039, 5040], plugin(api) { api.discord.intercept(["MESSAGE_UPDATE"], (e) => { seen.push(e.message.id); return false; }); } });
  w.message({ id: "500", content: "hi" });
  await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "500", channel_id: "10", content: "x" } });
  assert.deepEqual(seen, ["500"]);
  w.api.discord.redraw("10", "500");
  await draw(w);
  w.api.discord.redraw("10", "500", { content: "changed here" });
  w.api.discord.redraw("10", "404");
  await draw(w);
  const sent = w.D.dispatched.filter((e) => e.type === "MESSAGE_UPDATE").map((e) => e.message);
  assert.deepEqual(plain(sent.map((m) => [m.id, m.channel_id, m.content, m.author.id])), [["500", "10", "hi", "200"], ["500", "10", "changed here", "200"]]);
  assert.deepEqual(seen, ["500"], "the plugins' own hooks aren't asked about it");
  assert.equal(w.logs().filter((l) => /message cache/.test(l)).length, 1);
});

// Redraws run in timers, where an error nobody catches closes Discord.
test("a Discord whose message cache or stores moved: a redraw is given up with a line in the log, nothing throws", async () => {
  const w = await open(loud);
  w.run(`(function () { var c = fushicho.metro.findByProps("getOrCreate", "commit"); c.get = function () { return { size: 1 }; }; })()`);
  w.api.discord.redraw("10", "501");
  w.tick(100);
  assert.ok(w.hasLog(/drawing messages again failed/));
  w.run(`fushicho.metro.findByStoreName("MessageStore").getMessages = function () { throw new Error("moved"); };`);
  w.fushicho.plugins.setEnabled("probe", false);
  w.tick(500);
  assert.ok(w.hasLog(/drawing the chat again failed/));
});

test("a plugin that counts rows in its settings doesn't make the chat draw for ever", async () => {
  let built = 0;
  const w = await open({ plugin(api) { api.discord.onRow(() => { api.settings.set("seen", ++built); }); api.discord.beforeRow(() => { api.settings.set("before", built); }); } });
  await draw(w);
  const after = built;
  await draw(w);
  await draw(w);
  assert.equal(built, after);
  // From outside a row it is a setting like any other.
  w.api.settings.set("seen", 0);
  await draw(w);
  assert.ok(built > after);
});

test("saving the setting that is there already draws nothing", async () => {
  const w = await open(loud);
  w.api.settings.set("mark", "?");
  await draw(w);
  w.api.settings.set("mark", "?");
  await draw(w);
  assert.equal(w.chat.changes.length, 1);
});

test("a store that throws when it is told to look again costs a line in the log: an error in a timer would close Discord", async () => {
  const w = await open({ plugin(api) { api.discord.replace("store:ChannelStore", "getChannel", (args, original) => original(...args)); } });
  w.run(`fushicho.metro.findByStoreName("ChannelStore").emitChange = function () { throw new Error("moved"); };`);
  w.api.settings.set("mark", "?");
  w.tick(200);
  w.tick(10);
  assert.ok(w.hasLog(/telling Discord about a change failed/));
});
