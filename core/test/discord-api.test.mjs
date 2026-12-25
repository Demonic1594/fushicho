// api.discord (src/discord.ts): the shared helper plugins use for messages,
// chat rows, the long-press menu, slash commands, Flux and uploads.
// Everything set up through it is undone when the plugin stops.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { atPath, discordWorld, textOf } from "./helpers/discord.mjs";
import { repoRoot } from "./helpers/harness.mjs";
import { plain } from "./helpers/vendetta.mjs";

test("onSend changes a message, also after a promise; stopping the plugin undoes it", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onSend((m) => { m.content += "!"; });
    api.discord.onSend((m) => Promise.resolve().then(() => { m.content = m.content.toUpperCase(); }));
  } });
  assert.equal(await w.send("hi"), "HI!");
  assert.deepEqual(plain(w.sendResult), { body: { id: "9" } }, "Discord's own answer comes back");
  w.stop();
  assert.equal(await w.send("hi"), "hi");
});

test("onSend: false holds the message back and puts its text into the input again; a failing hook never loses a message", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onSend((m) => (m.content === "no" ? false : m.content === "later no" ? Promise.resolve(false) : undefined));
    api.discord.onSend((m) => { if (m.content === "boom") throw new Error("broken"); if (m.content === "late boom") return Promise.reject(new Error("broken")); });
  } });
  assert.equal(await w.send("no"), null);
  assert.equal(await w.send("later no"), null);
  assert.deepEqual(plain(w.D.inserted), [["10", "no"], ["10", "later no"]]);
  assert.equal(await w.send("boom"), "boom");
  assert.equal(await w.send("late boom"), "late boom");
});

test("onSend: a message held back returns as the user typed it, whichever hook ran first, also between plugins and after promises", async () => {
  const late = (fn) => (m) => Promise.resolve().then(() => fn(m));
  const grow = (m) => { m.content = m.content.replace("omw", "omw omw"); };
  const hold = () => false;
  for (const [a, b] of [[grow, hold], [hold, grow], [late(grow), late(hold)], [late(hold), late(grow)], [late(grow), hold], [hold, late(grow)]]) {
    for (const together of [true, false]) {
      const w = await discordWorld({ plugin(api) { api.discord.onSend(a); if (together) api.discord.onSend(b); } });
      if (!together) w.fushicho.plugins.register({ id: "second", start(api) { api.discord.onSend(b); } });
      w.fushicho.plugins.start("second");
      assert.equal(await w.send("omw"), null);
      assert.deepEqual(plain(w.D.inserted), [["10", "omw"]]);
    }
  }
});

test("onSend: a message another plugin made silent comes back as a silent one; a used message object isn't remembered", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onSend((m) => (/hold/.test(m.content) ? false : undefined));
    api.discord.onSend((m) => { if (/quiet/.test(m.content)) m.content = "@silent " + m.content; });
  } });
  await w.send("hold quiet");
  assert.equal(w.D.inserted.at(-1)[1], "@silent hold quiet");
  const m = { content: "one" };
  await w.find("sendMessage").sendMessage("10", m);
  m.content = "hold two";
  await w.find("sendMessage").sendMessage("10", m);
  assert.equal(w.D.inserted.at(-1)[1], "hold two");
});

test("onSend: a hook that fails halfway leaves the message as it was before that hook", async () => {
  for (const late of [false, true]) {
    const w = await discordWorld({ plugin(api) {
      api.discord.onSend((m) => { m.content = "half"; if (late) return Promise.reject(new Error("broken")); throw new Error("broken"); });
      api.discord.onSend((m) => { m.content += "!"; });
    } });
    assert.equal(await w.send("hi"), "hi!");
  }
});

test("onSend: when one of several parts is held back, it and those after it return, and none after it is sent", async () => {
  const run = async (held, text = "a|b|c") => {
    const w = await discordWorld({ plugin(api) {
      api.discord.onSend((m) => (m.content.includes(held) ? false : undefined));
      api.discord.onSend((m) => (m.content.includes("|") ? m.content.split("|") : undefined));
      api.discord.onSend((m) => { m.content = m.content.replace("omw", "omw omw"); });
    } });
    await w.send(text);
    await w.settle(20);
    return [Array.from(w.D.sent, (s) => s.content), plain(w.D.inserted).map((i) => i[1])];
  };
  assert.deepEqual(await run("b"), [["a"], ["b\nc"]]);
  assert.deepEqual(await run("a"), [[], ["a|b|c"]], "nothing went out: what was typed");
  assert.deepEqual(await run("a", "a omw|b"), [[], ["a omw|b"]]);
});

test("onSend: \"taken\" means the plugin deals with the message itself", async () => {
  const w = await discordWorld({ plugin(api) { api.discord.onSend((m, c) => { api.discord.send(c, "a"); return "taken"; }); } });
  // send() from a plugin goes to Discord directly, not through the hooks again.
  assert.equal(await w.send("x"), "a");
  assert.equal(w.D.sent.length, 1);
  assert.equal(w.D.inserted.length, 0);
});

test("onEdit, onReply and onUpload see what Discord is about to do", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onEdit((m, c, id) => { m.content = id + ":" + m.content; });
    api.discord.onReply((r) => { r.shouldMention = false; });
    api.discord.onUpload((u) => { u.filename = "x" + u.filename; });
  } });
  assert.equal(await w.edit("new"), "501:new");
  const r = { shouldMention: true };
  w.find("createPendingReply").createPendingReply(r);
  assert.equal(r.shouldMention, false);
  const { CloudUpload } = w.find("CloudUpload");
  const file = { filename: "cat.png", mimeType: "image/png" };
  await new CloudUpload(file).upload();
  assert.deepEqual([...w.D.uploads], ["xcat.png"]);
});

test("onRow and beforeRow: chat rows; editText walks nested text; other row types are left alone", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onRow((row, message) => { row.content = api.discord.editText(row.content, (t) => t.replace("a", "b")); row.username = message.author.username; });
    api.discord.beforeRow((data) => { if (data.message.content === "hide") data.renderContentOnly = true; });
  } });
  const row = w.row({ content: "cat" });
  assert.equal(textOf(row.message.content), "cbt");
  assert.equal(row.message.username, "ada");
  assert.equal(w.rowText({ content: "hide" }), "");
  assert.equal(new w.D.RowManager().generate({ rowType: "day", text: "Today" }).text, "Today");
  const nested = w.api.discord.editText([{ type: "strong", content: [{ type: "text", content: "aa" }] }, { type: "link", target: "a", content: [{ type: "text", content: "a" }] }, { type: "codeBlock", content: "a" }], (t) => t.replace(/a/g, "z"));
  assert.deepEqual(plain(nested), [{ type: "strong", content: [{ type: "text", content: "zz" }] }, { type: "link", target: "a", content: [{ type: "text", content: "z" }] }, { type: "codeBlock", content: "a" }]);
});

for (const deep of [false, true]) {
  test("addMessageAction: a row in the long-press menu" + (deep ? ", also when the menu is drawn by an inner component" : ""), async () => {
    const seen = [];
    const w = await discordWorld({ plugin(api) {
      api.discord.addMessageAction({ label: "Shout", icon: "FileIcon", run: (m) => { seen.push(m.content); } });
      api.discord.addMessageAction({ label: (m) => "About " + m.author.username, show: (m) => m.content !== "secret", run() { throw new Error("broken"); } });
    } });
    const rows = await w.menu({ content: "hey" }, { deep });
    assert.deepEqual(Object.keys(rows), ["Shout", "About ada"]);
    await w.press("Shout");
    assert.deepEqual(seen, ["hey"]);
    assert.ok(w.D.calls.some((c) => c[0] === "hideActionSheet"));
    await w.press("About ada");
    assert.ok(w.T.toasts.some((t) => /broken/.test(t)), [...w.T.toasts].join());
    assert.deepEqual(Object.keys(await w.menu({ content: "secret" }, { deep })), ["Shout"]);
    w.stop();
    assert.deepEqual(Object.keys(await w.menu({ content: "hey" }, { deep })), []);
  });
}

test("addCommand: options by name; text is sent, { local } only you see; errors are told", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.addCommand({ name: "say", description: "Says", options: [{ name: "text", description: "What", required: true }, { name: "loud", type: "switch" }], run: (a, c) => (a.loud ? a.text.toUpperCase() : a.text) + c.channelId });
    api.discord.addCommand({ name: "peek", description: "Peeks", run: () => Promise.resolve({ local: "only you" }) });
    api.discord.addCommand({ name: "bad", description: "Fails", run() { throw new Error("no luck"); } });
  } });
  assert.deepEqual(w.commands(), ["say", "peek", "bad"]);
  assert.deepEqual(await w.command("say", { text: "hi", loud: true }), { sent: ["HI10"], local: [] });
  assert.deepEqual(await w.command("peek"), { sent: [], local: ["only you"] });
  await w.command("bad");
  assert.ok(w.T.toasts.some((t) => /no luck/.test(t)));
  const say = w.find("getBuiltInCommands").getBuiltInCommands(1).find((c) => c.name === "say");
  assert.deepEqual(plain(say.options.map((o) => [o.name, o.type, !!o.required])), [["text", 3, true], ["loud", 5, false]]);
  w.stop();
  assert.deepEqual(w.commands(), []);
});

test("on and intercept: Flux events; false drops one; both end with the plugin", async () => {
  const got = [];
  const w = await discordWorld({ plugin(api) {
    api.discord.on("TYPING_START", (e) => got.push(e.userId));
    api.discord.intercept(["MESSAGE_DELETE"], (e) => { if (e.id === "1") return false; e.seen = true; });
  } });
  const stored = [];
  w.D.flux.subscribe("MESSAGE_DELETE", (e) => stored.push([e.id, e.seen]));
  await w.dispatch({ type: "TYPING_START", userId: "7" });
  await w.dispatch({ type: "MESSAGE_DELETE", id: "1" });
  await w.dispatch({ type: "MESSAGE_DELETE", id: "2" });
  assert.deepEqual(got, ["7"]);
  assert.deepEqual(stored, [["2", true]]);
  w.stop();
  await w.dispatch({ type: "TYPING_START", userId: "8" });
  await w.dispatch({ type: "MESSAGE_DELETE", id: "1" });
  assert.deepEqual(got, ["7"]);
  assert.equal(stored.length, 2);
});

test("lookups and actions: stores, current place, copy, open, confirm, colours, times", async () => {
  const w = await discordWorld({});
  const d = w.api.discord;
  assert.equal(d.me().id, "100");
  assert.equal(d.user("200").username, "ada");
  assert.equal(d.channel("10").name, "general");
  assert.equal(d.guild("1").name, "Home");
  assert.equal(d.channelId(), "10");
  assert.equal(d.guildId(), "1");
  assert.equal(d.store("ReadStateStore").getName(), "ReadStateStore");
  assert.equal(d.store("NoSuchStore"), undefined);
  assert.equal(d.nameOf(d.user("200")), "Ada");
  assert.equal(d.nameOf(d.user("300")), "bob");
  d.copy("text", "Copied it");
  assert.equal(w.D.copied, "text");
  assert.ok(w.T.toasts.includes("Copied it"));
  d.openUrl("https://example.org/a");
  assert.deepEqual([...w.T.opened], ["https://example.org/a"]);
  assert.throws(() => d.openUrl("intent://x"), /https/);
  const yes = d.confirm({ title: "Sure?", body: "Really", confirm: "Do it" });
  assert.equal(w.T.alerts[0].title, "Sure?");
  await w.answer(true);
  assert.equal(await yes, true);
  const no = d.confirm({ title: "Again?" });
  await w.answer(false);
  assert.equal(await no, false);
  assert.equal(new Date(d.idTime("175928847299117063")).toISOString(), "2016-04-30T11:18:25.796Z");
  assert.equal(d.formatDate(new Date(2024, 2, 5, 14, 7, 9), "YYYY-MM-DD HH:mm:ss [at] h:mm A dddd D MMM"), "2024-03-05 14:07:09 at 2:07 PM Tuesday 5 Mar");
  assert.equal(d.color("#ff8000"), 0xffff8000 | 0);
  assert.equal(d.color("#ff800040"), 0x40ff8000 | 0);
});

test("fetchJson: https only, a size limit and errors that say what happened", async () => {
  const w = await discordWorld({ fetch: (url, o) => Promise.resolve({ status: url.includes("bad") ? 500 : 200, url, text: () => Promise.resolve(url.includes("big") ? "x".repeat(5000) : JSON.stringify({ method: o.method, body: o.body })) }) });
  const d = w.api.discord;
  assert.deepEqual(plain(await d.fetchJson("https://a.example/x", { method: "POST", body: "q" })), { method: "POST", body: "q" });
  await assert.rejects(d.fetchJson("https://a.example/bad"), /500/);
  await assert.rejects(d.fetchText("https://a.example/big", { limit: 1000 }), /larger/);
  await assert.rejects(d.fetchText("http://a.example/x"), /https/);
});

test("parts Discord loads later are still found; nothing is patched for a plugin that stopped before", async () => {
  const w = await discordWorld({ late: true, plugin(api) { api.discord.onSend((m) => { m.content += "?"; }); api.discord.onRow((r) => { r.username = "x"; }); api.discord.on("A", () => {}); } });
  assert.equal(await w.api.discord.send("10", "x"), false, "nothing to send with yet");
  w.loadDiscord();
  w.D = w.T.discord;
  await w.find("sendMessage").sendMessage("10", { content: "hi" }, undefined, {});
  assert.equal(w.D.sent[0].content, "hi?");

  const s = await discordWorld({ late: true, plugin(api) { api.discord.onSend((m) => { m.content += "?"; }); api.discord.addMessageAction({ label: "L", run() {} }); api.discord.addCommand({ name: "c", description: "d", run() {} }); } });
  s.stop();
  s.loadDiscord();
  s.D = s.T.discord;
  await s.find("sendMessage").sendMessage("10", { content: "hi" }, undefined, {});
  assert.equal(s.D.sent[0].content, "hi");
  assert.equal(s.find("getBuiltInCommands").getBuiltInCommands(1).length, 1);
});

test("hold and replace: Discord's own functions, by exported names, store or source path", async () => {
  const w = await discordWorld({
    modules: [{ id: 6001, code: `module.exports = { dial: function (c) { __test.discord.calls.push(["dial", c]); return "rang"; }, buzz: function () {} };` }, atPath(6002, "modules/x/y.tsx", `exports.default = function () { return "asks"; }`)],
    plugin(api) {
      api.discord.hold(["dial", "buzz"], "dial", (args) => (args[0] === "no" ? false : args[0] === "ask" ? api.discord.confirm({ title: "Call?" }) : undefined));
      api.discord.hold(["dial", "buzz"], "buzz", () => { throw new Error("broken"); });
      api.discord.replace("store:MaskedLinkStore", "isTrustedDomain", () => true);
      api.discord.replace("store:RelationshipStore", "getPendingCount", (args, original) => original() + 1);
      api.discord.replace("path:modules/x/y.tsx", "default", () => "goes");
    },
  });
  const calls = w.find("buzz");
  assert.equal(calls.dial("no"), undefined);
  assert.equal(calls.dial("yes"), "rang");
  const asked = calls.dial("ask");
  await w.answer(true);
  assert.equal(await asked, "rang");
  calls.dial("ask");
  await w.answer(false);
  assert.deepEqual(plain(w.D.calls.filter((c) => c[0] === "dial").map((c) => c[1])), ["yes", "ask"]);
  assert.equal(calls.buzz(), undefined, "a hook that fails lets the call through");
  assert.equal(w.api.discord.store("MaskedLinkStore").isTrustedDomain("x"), true);
  assert.equal(w.api.discord.store("RelationshipStore").getPendingCount(), 4);
  assert.equal(w.run("__r(6002).default()"), "goes");
  w.stop();
  assert.equal(w.api.discord.store("MaskedLinkStore").isTrustedDomain("x"), false);
});

test("dropMessages: new and loaded messages a plugin doesn't want never reach Discord's stores", async () => {
  const w = await discordWorld({ plugin(api) { api.discord.dropMessages((m) => m.author.id === "200"); } });
  await w.dispatch({ type: "MESSAGE_CREATE", message: { id: "1", author: { id: "200" } } });
  await w.dispatch({ type: "MESSAGE_CREATE", message: { id: "2", author: { id: "300" } } });
  const load = { type: "LOAD_MESSAGES_SUCCESS", messages: [{ id: "3", author: { id: "200" } }, { id: "4", author: { id: "300" } }] };
  await w.dispatch(load);
  assert.deepEqual([...w.D.dispatched].map((e) => (e.message ? e.message.id : e.messages.map((m) => m.id).join())), ["2", "4"]);
});

test("row helpers: tags, highlight, added text", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onRow((row, message, whole) => {
      api.discord.addTag(row, "Friend", "#336699");
      api.discord.highlight(whole, "#ff000020", "#ff0000");
      api.discord.addText(row, " after");
      api.discord.addText(row, "before ", true);
    });
  } });
  const row = w.row({ content: "x" });
  assert.equal(row.message.tagText, "Friend");
  assert.equal(row.message.tagBackgroundColor, 0xff336699 | 0);
  assert.equal(row.message.tagTextColor, 0xffffffff | 0);
  assert.deepEqual(plain(row.backgroundHighlight), { backgroundColor: 0x20ff0000, gutterColor: 0xffff0000 | 0 });
  assert.equal(textOf(row.message.content), "before x after");
  const bot = { tagText: "APP" };
  w.api.discord.addTag(bot, "Mod");
  assert.equal(bot.tagText, "APP · Mod");
});

test("send resolves once Discord took the message, so several can go out in order", async () => {
  const w = await discordWorld({ plugin() {} });
  assert.equal(await w.api.discord.send("10", "one"), true);
  assert.equal(await w.api.discord.send("10", "two"), true);
  assert.deepEqual(Array.from(w.D.sent, (s) => s.content), ["one", "two"]);
  w.run(`__r(5001).sendMessage = function () { return Promise.reject(new Error("no")); }`);
  assert.equal(await w.api.discord.send("10", "three"), false);
});

test("addCommand: { local, embeds } shows cards only you see; the text where cards can't be shown", async () => {
  const embeds = [{ type: "rich", title: "A card" }];
  const plugin = (api) => { api.discord.addCommand({ name: "card", description: "x", run: () => ({ local: "as text", embeds }) }); };
  const w = await discordWorld({ plugin });
  assert.deepEqual(await w.command("card"), { sent: [], local: [], cards: embeds });
  const [, channelId, message] = plain(w.D.calls.find((c) => c[0] === "receiveMessage"));
  assert.equal(channelId, "10");
  assert.equal(message.content, "");
  const old = await discordWorld({ plugin, without: [5042] });
  assert.deepEqual(await old.command("card"), { sent: [], local: ["as text"] });
  const none = await discordWorld({ plugin: (api) => { api.discord.addCommand({ name: "card", description: "x", run: () => ({ local: "as text", embeds: [] }) }); } });
  assert.deepEqual(await none.command("card"), { sent: [], local: ["as text"] });
});

test("addCommand returns a function that takes the command away; roles by id", async () => {
  let gone;
  const w = await discordWorld({ plugin(api) { gone = api.discord.addCommand({ name: "x", description: "x", run() { return "hi"; } }); api.discord.addCommand({ name: "y", description: "y", run() {} }); } });
  assert.deepEqual(w.commands(), ["x", "y"]);
  gone();
  gone();
  assert.deepEqual(w.commands(), ["y"]);
  assert.equal(w.api.discord.roles("1")["77"].name, "Mods");
  assert.deepEqual(Object.keys(w.api.discord.roles("404")), []);
  let early;
  const late = await discordWorld({ late: true, plugin(api) { early = api.discord.addCommand({ name: "x", description: "x", run() {} }); } });
  early();
  late.loadDiscord();
  await late.settle();
  assert.equal(late.run(`(function(){ return fushicho.metro.findByProps("getBuiltInCommands").getBuiltInCommands(1).length; })()`), 1);
});

test("rows: colorName, spoilerMedia and revealSpoilers, forwarded messages included", async () => {
  const w = await discordWorld({ plugin() {} });
  const d = w.api.discord;
  const row = w.row({ content: "x" }).message;
  d.colorName(row, "#00ff00");
  assert.equal(row.roleColor, d.color("#00ff00"));
  assert.equal(row.usernameColor, row.roleColor);
  const media = () => w.run(`({ attachments: [{ url: "a" }], embeds: [{ image: { url: "b" } }, { title: "text only" }], messageSnapshots: [{ message: { attachments: [{ url: "c" }], embeds: [] } }],
    content: [{ type: "strong", content: [{ type: "spoiler", content: [{ type: "text", content: "secret" }] }] }] })`);
  const m = media();
  d.spoilerMedia(m);
  assert.equal(m.attachments[0].isSpoiler, true);
  assert.ok(m.attachments[0].spoiler && m.embeds[0].spoiler && m.messageSnapshots[0].message.attachments[0].spoiler);
  assert.equal(m.embeds[1].spoiler, undefined);
  d.revealSpoilers(m);
  assert.equal(JSON.stringify(m.content).includes("spoiler"), false);
  assert.equal(textOf(m.content), "secret");
  assert.equal(m.attachments[0].isSpoiler, false);
  assert.ok(!m.attachments[0].spoiler && !m.embeds[0].spoiler && !m.messageSnapshots[0].message.attachments[0].spoiler);
});

test("later and every stop with the plugin", async () => {
  const seen = [];
  const w = await discordWorld({ plugin(api) { api.discord.later(1000, () => seen.push("later")); api.discord.every(2000, () => seen.push("every")); const cancel = api.discord.later(1000, () => seen.push("never")); cancel(); } });
  await w.pass(5000);
  assert.deepEqual(seen, ["later", "every", "every"]);
  w.stop();
  await w.pass(5000);
  assert.equal(seen.length, 3);
});

test("every goes on after its function failed", async () => {
  let n = 0;
  const w = await discordWorld({ plugin(api) { api.discord.every(1000, () => { n++; throw new Error("no"); }); } });
  await w.pass(3000);
  assert.equal(n, 3);
});

test("later and every: nothing starts for a plugin that has stopped, for example after a slow answer", async () => {
  const seen = [];
  for (const before of [false, true]) {
    const w = await discordWorld({ plugin(api) { if (before) api.discord.later(1, () => {}); } });
    const d = w.api.discord;
    w.stop();
    d.later(1000, () => seen.push("later"))();
    d.later(1000, () => seen.push("later"));
    d.every(1000, () => seen.push("every"));
    await w.pass(3000);
  }
  assert.deepEqual(seen, []);
});

test("hold and onSend hand Discord's function the arguments it was called with, a list as the first one too", async () => {
  const w = await discordWorld({
    modules: [{ id: 6001, code: `module.exports = { addAll: function (list, where) { __test.discord.calls.push(["addAll", list, where]); }, dropAll: function () {} };` }],
    plugin(api) {
      api.discord.hold(["addAll", "dropAll"], "addAll", () => undefined);
      api.discord.hold(["addAll", "dropAll"], "addAll", () => Promise.resolve());
    },
  });
  await w.find("addAll").addAll(["a", "b"], "10");
  assert.deepEqual(plainCalls(w, "addAll"), [["addAll", ["a", "b"], "10"]]);
});

test("onRow: a function that wants to be first sees the row before other plugins' functions, whatever order they started in", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onRow((row) => { row.username += " (friend)"; });
    api.discord.onRow((row) => { row.username = "ada"; }, true);
    api.discord.onRow(() => { throw new Error("broken"); }, true);
  } });
  assert.equal(w.row({ content: "x" }).message.username, "ada (friend)");
  w.stop();
  assert.equal(w.row({ content: "x" }).message.username, "Ada");
});

test("onRequest: what Discord asks its API for, and what plugins do", async () => {
  const seen = [];
  const w = await discordWorld({ plugin(api) {
    api.discord.onRequest(["del", "post"], (request, verb) => { seen.push(verb + " " + request.url); });
    api.discord.onRequest(["del"], () => { throw new Error("broken"); });
  } });
  await w.request("del", { url: "/channels/30" });
  await w.request("post", "/users/@me/x");
  await w.request("get", { url: "/no" });
  await w.api.discord.http().del({ url: "/mine" });
  assert.deepEqual(seen, ["del /channels/30", "post /users/@me/x", "del /mine"]);
  assert.equal(w.D.calls.filter((c) => /^http\./.test(c[0])).length, 4, "every request still goes out");
  w.stop();
  await w.request("del", { url: "/after" });
  assert.equal(seen.length, 3);
});

test("onSend: hooks with an order run after the others, whichever started first", async () => {
  const add = (letter, order) => ({ id: "plugin-" + letter, start(api) { api.discord.onSend((m) => { m.content += letter; }, order); } });
  for (const plugins of [[add("a"), add("b", 1), add("c", 2)], [add("c", 2), add("b", 1), add("a")], [add("b", 1), add("c", 2), add("a")]]) {
    const w = await discordWorld({ plugin() {} });
    const original = w.find("sendMessage").sendMessage;
    for (const p of plugins) { w.fushicho.plugins.register(p); w.fushicho.plugins.start(p.id); }
    assert.equal(await w.send("-"), "-abc");
    w.fushicho.plugins.stop("plugin-b");
    assert.equal(await w.send("-"), "-ac");
    w.fushicho.plugins.stop("plugin-a");
    w.fushicho.plugins.stop("plugin-c");
    assert.equal(w.find("sendMessage").sendMessage, original, "nothing left behind");
  }
});

test("onSend: a hook with an order may hold back, split and wait like any other", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.onSend((m) => Promise.resolve().then(() => (m.content.includes("no") ? false : undefined)), 2);
    api.discord.onSend((m) => (m.content.includes("|") ? m.content.split("|") : undefined), 1);
    api.discord.onSend((m) => { m.content = m.content.replace("bar", "|"); });
  } });
  await w.send("a bar b");
  await w.settle(20);
  assert.deepEqual(Array.from(w.D.sent, (s) => s.content), ["a ", " b"]);
  await w.send("one bar no");
  await w.settle(20);
  assert.equal(w.D.sent.at(-1).content, "one ");
  assert.equal(w.D.inserted.at(-1)[1], " no");
  await w.send("no bar one");
  await w.settle(20);
  assert.equal(w.D.inserted.at(-1)[1], "no bar one");
});

test("addCommand: a text that is sent answers the message the reply bar is open for, and closes it", async () => {
  const w = await discordWorld({ plugin(api) { api.discord.addCommand({ name: "say", description: "Says", run: () => "hi" }); api.discord.onSend((m) => { m.content += "!"; }); } });
  assert.deepEqual((await w.command("say")).sent, ["hi!"]);
  assert.equal(w.D.sent.at(-1).options.messageReference, undefined);
  w.D.replies = { 10: { channel: { id: "10" }, message: { id: "500" } } };
  assert.deepEqual((await w.command("say")).sent, ["hi!"]);
  assert.equal(w.D.sent.at(-1).options.messageReference.message_id, "500");
  assert.deepEqual(plain(w.D.dispatched.filter((e) => e.type === "DELETE_PENDING_REPLY").map((e) => e.channelId)), ["10"]);
});

test("replacing a store's function tells the store's readers, when it starts late, stops or a setting changes", async () => {
  const w = await discordWorld({ page: { items: [{ type: "switch", key: "on", title: "On", default: true }] }, plugin(api) { api.discord.replace("store:RelationshipStore", "getPendingCount", () => 0); } });
  const told = () => (w.D.emitted || []).filter((n) => n === "RelationshipStore").length;
  await w.draw();
  assert.equal(told(), 0, "not at a start of Discord");
  w.api.settings.set("on", false);
  await w.draw();
  assert.equal(told(), 1);
  w.fushicho.plugins.setEnabled("probe", false);
  await w.draw();
  assert.equal(told(), 2);
  w.fushicho.plugins.setEnabled("probe", true);
  await w.draw();
  assert.equal(told(), 3);
});

test("onSettings: once after the last change, not for the plugin's own notes, and not after it stopped", async () => {
  let n = 0;
  const w = await discordWorld({ page: { items: [{ type: "text", key: "a", title: "A", default: "" }] }, plugin(api) { api.discord.onSettings(() => { n++; }); } });
  for (const v of ["x", "xy", "xyz"]) { w.api.settings.set("a", v); w.tick(50); }
  assert.equal(n, 0);
  await w.draw();
  assert.equal(n, 1);
  w.api.storage.set("note", 1);
  await w.draw();
  assert.equal(n, 1);
  w.api.settings.set("a", "q");
  w.stop();
  await w.draw();
  assert.equal(n, 1);
});

test("dropMessages: what is in the open chat already goes at once, and comes back when the plugin stops", async () => {
  const w = await discordWorld({ page: { items: [{ type: "text", key: "who", title: "Who", default: "200" }] }, plugin(api) { api.discord.dropMessages((m) => m.author.id === api.settings.get("who") || !!m.referenced_message && m.referenced_message.author.id === "300"); } });
  w.message({ id: "500", author: "200" });
  w.message({ id: "501", author: "100" });
  w.message({ id: "502", author: "300" });
  w.message({ id: "503", author: "100", type: 19, messageReference: { channel_id: "10", message_id: "502" } });
  w.openChat();
  const on = () => Object.keys(w.chat.rows).sort();
  w.stop();
  await w.draw();
  assert.equal(plainCalls(w, "fetchMessages").length, 0, "nothing was dropped yet");
  w.fushicho.plugins.start("probe");
  await w.draw();
  assert.deepEqual(on(), ["501", "502"], "a reply is dropped by what it answers, as when it arrives");
  w.api.settings.set("who", "100");
  await w.draw();
  assert.deepEqual(on(), ["502"]);
  assert.deepEqual(plainCalls(w, "fetchMessages").at(-1)[1], { channelId: "10", limit: 50 }, "Discord loads the others again");
  const before = plainCalls(w, "fetchMessages").length;
  w.stop();
  await w.draw();
  assert.equal(plainCalls(w, "fetchMessages").length, before + 1);
});

test("openChannel and finalUrl", async () => {
  const asked = [];
  const fetch = (url, o) => { asked.push([url, o.method]); return Promise.resolve({ status: 404, url: "https://long.example/x" }); };
  const w = await discordWorld({ plugin() {}, fetch });
  assert.equal(w.api.discord.openChannel("11"), true);
  assert.deepEqual(plainCalls(w, "transitionToChannel"), [["transitionToChannel", "11"]]);
  assert.equal(w.api.discord.openChannel("404"), false, "a channel that is gone");
  assert.equal(await w.api.discord.finalUrl("https://bit.ly/x"), "https://long.example/x");
  assert.deepEqual(asked, [["https://bit.ly/x", "HEAD"]]);
  await assert.rejects(w.api.discord.finalUrl("javascript:1"));
});
function plainCalls(w, name) { return JSON.parse(JSON.stringify(w.D.calls.filter((c) => c[0] === name))); }

test("the plugin guide names every member of api.discord, and none that isn't there", async () => {
  const w = await discordWorld({ plugin(api) { api.log.info(Object.keys(api.discord).join(",")); } });
  const line = w.T.logs.map((l) => l.text).find((t) => /onSend,/.test(t));
  const members = line.slice(line.lastIndexOf("] ") + 2).trim().split(",").sort();
  const guide = readFileSync(join(repoRoot, "docs", "plugins.md"), "utf8").split("### `api.discord`")[1].split("\n### ")[0];
  const named = new Set();
  for (const row of guide.split("\n").filter((l) => /^\| `/.test(l))) for (const m of row.split(" | ")[0].matchAll(/`([a-zA-Z]+)\(/g)) named.add(m[1]);
  assert.deepEqual([...named].sort(), members);
});

// Loading a channel again takes somebody who scrolled up to its newest message.
test("dropMessages: what Discord loaded since isn't missing any more, so the channel isn't loaded for it", async () => {
  const w = await discordWorld({
    page: { items: [{ type: "text", key: "who", title: "Who", default: "200" }, { type: "switch", key: "other", title: "Other" }] },
    plugin(api) { api.discord.dropMessages((m) => m.author.id === api.settings.get("who")); },
  });
  const loads = () => plainCalls(w, "fetchMessages").length;
  const message = { id: "900", channel_id: "11", content: "x", author: { id: "200" } };
  await w.dispatch({ type: "MESSAGE_CREATE", message });
  assert.equal(w.D.messages["900"], undefined, "dropped in a channel that isn't open");
  w.api.settings.set("who", "999");
  await w.draw();
  w.D.channelId = "11"; // the user opens it: Discord loads it, with the message
  await w.dispatch({ type: "LOAD_MESSAGES_SUCCESS", channelId: "11", messages: [message] });
  assert.equal(w.D.dispatched.at(-1).messages.length, 1);
  w.api.settings.set("other", true);
  await w.draw();
  assert.equal(loads(), 0, "another setting");
  w.stop();
  await w.draw();
  assert.equal(loads(), 0, "the plugin turned off");
});

test("dropMessages: a test that fails on one message still drops the others", async () => {
  const w = await discordWorld({ plugin(api) { api.discord.dropMessages((m) => m.embeds.length > 5 || m.author.id === "200"); } });
  const load = { type: "LOAD_MESSAGES_SUCCESS", channelId: "10", messages: [{ id: "1", channel_id: "10", author: { id: "300" } }, { id: "2", channel_id: "10", author: { id: "200" }, embeds: [] }] };
  await w.dispatch(load);
  assert.deepEqual(plain(w.D.dispatched.at(-1).messages.map((m) => m.id)), ["1"]);
  assert.ok(w.hasLog(/looking at a message failed/));
});

test("onTap sees taps in the chat before Discord does: false keeps them from it, also later", async () => {
  const seen = [];
  let answer;
  const w = await discordWorld({ plugin(api) {
    api.discord.onTap("link", (e) => { seen.push(["a", e.data.url]); return answer; });
    api.discord.onTap("link", (e) => { seen.push(["b", e.data.url]); });
    api.discord.onTap("reply", () => false);
  } });
  const link = { data: { url: "https://example.com/", messageId: "500" } };
  assert.deepEqual(await w.tap("onTapLink", link), [link], "Discord gets what the phone sent");
  assert.deepEqual(seen, [["a", "https://example.com/"], ["b", "https://example.com/"]]);
  answer = false;
  assert.deepEqual(await w.tap("onTapLink", link), []);
  assert.equal(seen.length, 3, "nobody after it is asked");
  answer = Promise.resolve(false);
  assert.deepEqual(await w.tap("onTapLink", link), []);
  answer = Promise.resolve(true);
  assert.deepEqual(await w.tap("onTapLink", link), [link]);
  assert.deepEqual(await w.tap("onTapMessageReply", { originId: "1" }), []);
  assert.deepEqual(await w.tap("onTapImage", { id: "1", index: 0 }), [{ id: "1", index: 0 }], "nobody asked for these");
});

test("onTap: works in a chat that was on screen before the plugin started, and ends with it", async () => {
  const w = await discordWorld({ plugin(api) { api.discord.onTap("code", () => false); } });
  w.stop();
  w.D.chatElement(); // on screen while no plugin asks for taps
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "x" } })).length, 1);
  w.fushicho.plugins.start("probe");
  await w.settle();
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "x" } })).length, 0);
  w.stop();
  assert.equal((await w.tap("onTapInlineCode", { node: { content: "x" } })).length, 1);
});

test("onTap: a plugin that fails doesn't keep a link from opening, and drawing the chat again doesn't ask twice", async () => {
  let asked = 0;
  const w = await discordWorld({ plugin(api) {
    api.discord.onTap("link", () => { asked++; throw new Error("broken"); });
    api.discord.onTap("link", () => Promise.reject(new Error("also broken")));
    assert.throws(() => api.discord.onTap("smell", () => {}), /link, image, code, reply/);
  } });
  for (let i = 0; i < 3; i++) w.D.chatElement();
  assert.equal((await w.tap("onTapLink", { data: { url: "https://example.com/" } })).length, 1);
  assert.equal(asked, 1);
  assert.ok(w.hasLog(/looking at a tapped link failed/));
});

test("onTap: a chat without such taps is left as it is, and the log says so", async () => {
  const chat = atPath(5045, "modules/messages/native/MessagesRenderer.tsx", `
    var D = __test.discord, props = { onTapLink: function (e) { D.tapped.push(["onTapLink", e.nativeEvent]); } }; D.tapped = [];
    exports.default = function () { return { type: "Chat", props: props }; }; D.chatElement = function () { return exports.default({}); };`);
  const w = await discordWorld({ modules: [chat], without: [5044], plugin(api) { api.discord.onTap("code", () => false); } });
  assert.equal((await w.tap("onTapLink", { data: {} })).length, 1);
  assert.deepEqual(Object.keys(w.D.chatElement().props), ["onTapLink"]);
  assert.ok(w.hasLog(/onTapInlineCode was not found/));
});
