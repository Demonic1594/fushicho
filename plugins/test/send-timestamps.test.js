"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeCore, pluginPath } = require("./harness");

function running() {
  const core = createFakeCore();
  core.loadPluginFile(pluginPath("send-timestamps.js"));
  const sent = [];
  const mod = {
    sendMessage(channelId, message) { sent.push(message); return "sent"; },
    editMessage(channelId, messageId, message) { sent.push(message); return "edited"; },
    receiveMessage() {},
  };
  core.loadModule(mod);
  core.start("send-timestamps");
  return { core, mod, sent, send: (content) => { mod.sendMessage("1", { content }); return sent[sent.length - 1].content; } };
}

/** The next time the clock shows h:m here, in seconds. */
function next(h, m) {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return Math.round(d.getTime() / 1000);
}

test("a time in backticks becomes a timestamp for its next occurrence", () => {
  const { send } = running();
  for (const [text, h, m] of [["`18:30`", 18, 30], ["`3:05`", 3, 5], ["`00:00`", 0, 0], ["`24:00`", 0, 0], ["`6:30 PM`", 18, 30], ["`6:30pm`", 18, 30], ["`12:15 AM`", 0, 15], ["`12:15PM`", 12, 15]]) {
    assert.equal(send("meet at " + text + "!"), "meet at <t:" + next(h, m) + ":t>!", text);
  }
  assert.equal(send("`18:30` or `19:00`"), "<t:" + next(18, 30) + ":t> or <t:" + next(19, 0) + ":t>");
});

test("anything else stays as written", () => {
  const { send } = running();
  for (const text of ["18:30", "`25:00`", "`12:60`", "`13:00 PM`", "`0:10 AM`", "`18:30:10`", "`at 18:30`", "```\n`18:30`\n```", "```18:30```", "``18:30``", "``a `18:30` b``", "", "`1:2`"]) {
    assert.equal(send(text), text, JSON.stringify(text));
  }
});

test("messages without text pass through, edits are left alone", () => {
  const { mod, sent } = running();
  assert.equal(mod.sendMessage("1", undefined), "sent");
  assert.equal(mod.sendMessage("1", { content: 5 }), "sent");
  mod.editMessage("1", "2", { content: "`18:30`" });
  assert.equal(sent[2].content, "`18:30`");
});

test("stopping it puts Discord's function back", () => {
  const { core, send } = running();
  core.stop("send-timestamps");
  assert.equal(send("`18:30`"), "`18:30`");
  assert.equal(core.activeHooks(), 0);
});

test("a message made of backticks doesn't hold Discord up", () => {
  const { send } = running();
  let runs = "";
  for (let i = 1; runs.length < 3900; i++) runs += "`".repeat(i) + "a";
  for (const text of ["`".repeat(4000), runs, "`a".repeat(2000), "``a".repeat(1333)]) {
    const before = process.hrtime.bigint();
    assert.equal(send(text), text);
    const ms = Number(process.hrtime.bigint() - before) / 1e6;
    assert.ok(ms < 200, JSON.stringify(text.slice(0, 12)) + "… took " + Math.round(ms) + " ms");
  }
});
