// The whole plugin library at once: every plugin starts, survives hostile
// messages, and leaves Discord as it was. Each plugin's own tests are in the
// files named after the clients.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import vm from "node:vm";
import { discordWorld } from "../helpers/discord.mjs";
import { LIBRARY, probeScript } from "../helpers/library-probe.mjs";

const hermes = process.env.HERMES_BIN;
const ids = LIBRARY.map((p) => p.id);
// Errors and warnings in the log, less the module that is broken on purpose in every test bundle.
const complaints = (w, id) => w.T.logs.filter((l) => l.level >= 2 && !/module 11 is broken/.test(l.text)).map((l) => id + ": " + l.text.slice(0, 200));

function check(r, count) {
  assert.deepEqual(r.failed, [], "starts");
  assert.equal(r.count, count);
  assert.deepEqual(r.left, [], "stops without a trace");
  assert.deepEqual(r.logs, [], "without errors or warnings");
  assert.deepEqual(r.slow, [], "no text holds the app up");
}

test("every library plugin starts, takes hostile messages, and leaves nothing behind when it stops", () => {
  assert.ok(ids.length >= 100, ids.length + " plugins");
  const context = vm.createContext({});
  vm.runInContext(probeScript({ limit: 100 }), context);
  check(JSON.parse(vm.runInContext("JSON.stringify(result)", context)), ids.length);
});

// The same in the engine Discord uses. Its patterns are slower than Node's; a frame is 16 ms, a stall people notice about 100.
test("real Hermes: every library plugin starts, takes hostile messages, and leaves nothing behind", { skip: hermes ? false : "set HERMES_BIN to run" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fushicho-library-"));
  const parts = [0, 1, 2, 3].map((n) => ids.filter((_, i) => i % 4 === n));
  const results = await Promise.all(parts.map(async (part, n) => {
    const file = join(dir, "part" + n + ".js");
    writeFileSync(file, probeScript({ ids: part, limit: 100 }) + "\n;print(JSON.stringify(result));");
    const { stdout } = await promisify(execFile)(hermes, ["-w", file], { encoding: "utf8", maxBuffer: 1 << 26 });
    return JSON.parse(stdout.trim().split("\n").pop());
  }));
  const all = (key) => results.flatMap((r) => r[key]);
  check({ failed: all("failed"), left: all("left"), logs: all("logs"), slow: all("slow"), count: results.reduce((n, r) => n + r.count, 0) }, ids.length);
});

test("every library plugin waits for Discord's parts when they load after it", async () => {
  const problems = [];
  for (const p of LIBRARY) {
    const w = await discordWorld({ library: p.id, late: true });
    w.loadDiscord();
    await w.settle();
    if (w.T.discord) {
      w.D = w.T.discord;
      new w.D.RowManager().generate({ rowType: 1, message: { id: "500", channel_id: "10", content: "hello", author: w.D.users["200"], embeds: [], attachments: [], reactions: [], timestamp: new Date() } });
    } else problems.push(p.id + ": Discord's parts didn't load");
    w.stop();
    problems.push(...complaints(w, p.id));
  }
  assert.deepEqual(problems, []);
});

test("every library plugin's settings page is a valid one", async () => {
  const problems = [];
  for (const p of LIBRARY.filter((x) => x.def.settings)) {
    const w = await discordWorld({ page: p.def.settings, plugin(api) { api.settings.get("x"); } });
    problems.push(...complaints(w, p.id));
  }
  assert.deepEqual(problems, []);
});

// Rich enough that each plugin that changes how messages look has something to change.
const REF = "175928847299117063";
const CHAT = [
  { id: REF, content: "old", nick: "Countess" },
  { content: "||x|| hello", nodes: [{ type: "spoiler", content: [{ type: "text", content: "x" }] }, { type: "codeBlock", content: "  a\n  b" }, { type: "mention", userId: "200", content: [{ type: "text", content: "@Ada" }] }], editedTimestamp: new Date(1e12), messageReference: { message_id: REF, channel_id: "10" }, nonce: "175928800000000000", id: "175928900000000000" },
  { author: "100", attachments: [{ id: "1", url: "a.png", filename: "a.png", flags: 8 }] },
  { noTime: true, author: "300", embeds: [{ image: { url: "b" } }] },
  { type: 7, content: "" },
];
const COLORS = { myName: "#ff0000", myText: "#00ff00", otherName: "#0000ff", otherText: "#112233" };

test("Vencord and Bluecord plugins that change messages show in an open chat when turned on, and vanish when turned off", async () => {
  const problems = [];
  for (const p of LIBRARY.filter((x) => /^(vencord|bluecord)$/.test(x.client) && /\.onRow\(/.test(x.code))) {
    const settings = p.id === "bluecord-message-colors" ? COLORS : p.id === "vencord-show-me-your-name" ? { inReplies: true } : p.id === "vencord-hide-media" ? { hidden: ["502"] } : {};
    const w = await discordWorld({ library: p.id, settings, setup: `__test.discord.profiles = { 200: { pronouns: "They/Them" } };` });
    w.D.channels["10"].nsfw_ = true;
    w.D.clients = { 200: { mobile: "online" } };
    w.D.voice = { 200: { userId: "200", channelId: "11" } };
    w.D.members["1:200"].communicationDisabledUntil = "2999-01-01T00:00:00Z";
    CHAT.forEach((m, i) => w.message({ id: "50" + i, ...m }));
    const rows = () => JSON.stringify(Object.keys(w.chat.rows).sort().map((id) => ({ ...w.chat.rows[id], changeType: 0 })));
    w.openChat();
    const on = rows();
    w.fushicho.plugins.setEnabled(p.id, false);
    await w.draw();
    const off = rows();
    const base = await discordWorld({});
    CHAT.forEach((m, i) => base.message({ id: "50" + i, ...m }));
    base.openChat();
    if (off !== JSON.stringify(Object.keys(base.chat.rows).sort().map((id) => ({ ...base.chat.rows[id], changeType: 0 })))) problems.push(p.id + " leaves something in the chat");
    w.fushicho.plugins.setEnabled(p.id, true);
    await w.draw();
    if (rows() !== on) problems.push(p.id + " doesn't show at once");
    // These only act on what happens while they run, what you pick, or what Discord's server answers; their own tests cover them.
    const waits = ["vencord-edit-users", "vencord-valid-reply", "vencord-valid-user", "vencord-message-logger", "vencord-reveal-all-spoilers", "vencord-translate", "bluecord-anti-message-delete", "bluecord-anti-message-edit"].includes(p.id);
    if (!waits && on === off) problems.push(p.id + " changes nothing in this chat");
  }
  assert.deepEqual(problems, []);
});
