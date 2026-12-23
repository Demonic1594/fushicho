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
