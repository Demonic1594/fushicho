// The Discord check (src/parts.ts): which parts of Discord plugins can use on
// this phone, as the app shows it and as "Share diagnostics" sends it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { IDS } from "./helpers/bundle.mjs";
import { discordWorld } from "./helpers/discord.mjs";
import { byKey, labelsOf, mount, repoRoot } from "./helpers/harness.mjs";
import { loadSrc } from "./helpers/unit.mjs";
import { plain } from "./helpers/vendetta.mjs";

const partsOf = (w, id = "probe") => plain([...w.fushicho.plugins.list()].find((p) => p.id === id).parts);
const open = (w, page) => mount(w.T.React.createElement(w.run(`__r(${IDS.rendererConfig}).SETTING_RENDERER_CONFIG`).FUSHICHO_SETTINGS.screen.getComponent(), { route: { params: { fushichoPage: page } } }), w.T);

test("a plugin's entry says which Discord parts it waits for, which came, and what is missing in them", async () => {
  const w = await discordWorld({ late: true, plugin(api) {
    api.discord.onRow(() => {});
    api.discord.onRow(() => {}); // the same part twice is one
    api.discord.hold(["call", "ring"], "noSuchFunction", () => true);
    api.discord.hold("path:modules/gone/Gone.tsx", "default", () => true);
    api.metro.waitFor((e) => e.neverThere === true, () => {}); // a plugin's own filter has no name: left out
  } });
  assert.deepEqual(partsOf(w), { found: [], waiting: ["name:RowManager", "props:call,ring", "path:modules/gone/Gone.tsx"], missing: [] });
  w.loadDiscord();
  await w.settle();
  assert.deepEqual(partsOf(w), { found: ["name:RowManager", "props:call,ring"], waiting: ["path:modules/gone/Gone.tsx"], missing: ["noSuchFunction"] });
  w.stop();
  assert.deepEqual(partsOf(w), { found: [], waiting: [], missing: [] }, "nothing is waited for once it is off");
});

test("the check tells found, changed and not seen parts apart, and names the plugins a part matters to", async () => {
  const w = await discordWorld({ library: "vencord-silent-typing", setup: "" });
  const check = () => plain(w.fushicho.app.discordCheck());
  const by = (list) => Object.fromEntries(list.map((p) => [p.key, p]));
  const now = by(check());
  assert.equal(now["props:sendMessage,receiveMessage"].state, "found");
  assert.equal(now["name:RowManager"].state, "found");
  assert.deepEqual(now["props:startTyping,stopTyping"].plugins, ["Silent typing"]);
  // Discord renamed a function: the module is there, the function isn't.
  w.run(`delete __test.discord.RowManager.prototype.generate`);
  const changed = by(check())["name:RowManager"];
  assert.equal(changed.state, "changed");
  assert.deepEqual(changed.missing, ["generate"]);
  assert.ok(changed.does.length > 5, "says in words what it is for");
});

test("before Discord loaded its modules every part is 'not seen', with a hint where one has to be opened first", async () => {
  const w = await discordWorld({ late: true, plugin() {} });
  const list = plain(w.fushicho.app.discordCheck());
  const early = (key) => key.startsWith("store:") || key === "props:Image,View"; // React Native itself is there first
  assert.ok(list.every((p) => p.state === "not seen" || early(p.key)), JSON.stringify(list.filter((p) => p.state !== "not seen").map((p) => p.key)));
  assert.match(list.find((p) => /LongPressMessageActionSheet/.test(p.key)).hint, /hold/i);
  // Discord 357.17 loads these two when they are first needed, not with a channel.
  assert.match(list.find((p) => /ChatInputSendUtils/.test(p.key)).hint, /send a message/i);
  assert.match(list.find((p) => /isSpam/.test(p.key)).hint, /tap a reply/i);
});

test("the list has every Discord part that api.discord and the library's plugins use", async () => {
  const { PARTS } = await loadSrc("src/parts.ts");
  const known = new Map(PARTS.map((p) => [p.key, p]));
  assert.equal(known.size, PARTS.length, "each once");
  const files = ["vencord", "equicord", "aliucord", "bluecord", "unbound"].flatMap((c) => readdirSync(join(repoRoot, "plugins/library", c)).map((f) => join(repoRoot, "plugins/library", c, f)));
  const lost = new Set();
  const need = (key, method, where) => {
    // Exports of one module can be asked for in more than one way.
    const names = key.startsWith("props:") ? key.slice(6).split(",") : null;
    const hit = known.get(key) || (names && PARTS.find((p) => p.key.startsWith("props:") && names.every((n) => p.key.slice(6).split(",").concat(p.methods || []).includes(n))));
    if (!hit) lost.add(key + " (" + where + ")");
    else if (method && !(hit.methods || []).concat(hit.key.slice(6).split(",")).includes(method)) lost.add(key + " → " + method + " (" + where + ")");
  };
  for (const file of [...files, join(repoRoot, "core/src/discord.ts")]) {
    const code = readFileSync(file, "utf8");
    const where = file.split("/").slice(-2).join("/");
    const list = (s) => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    for (const m of code.matchAll(/\b(?:hold|replace)\((\[[^\]]*\]|"(?:store|path):[^"]+"), "(\w+)"/g)) need(m[1][0] === "[" ? "props:" + list(m[1]).join(",") : m[1].slice(1, -1), m[2], where);
    for (const m of code.matchAll(/\b(?:props|byProps)\(((?:"\w+"(?:, )?)+)\)/g)) need("props:" + list(m[1]).join(","), null, where);
    for (const m of code.matchAll(/\b(?:store|fromStore|byStoreName)\("(\w+)"(?:, "(\w+)")?/g)) need("store:" + m[1], m[2], where);
  }
  assert.deepEqual([...lost].sort(), []);
});

test("Settings: the check's page lists what changed first, and a plugin's page says what it waits for", async () => {
  const w = await discordWorld({ plugin(api) {
    api.discord.hold(["call", "ring"], "noSuchFunction", () => true);
    api.discord.hold("path:modules/gone/Gone.tsx", "default", () => true);
    api.discord.onRow(() => {});
  } });
  w.run(`delete __test.discord.RowManager.prototype.generate`);
  const page = open(w, "check");
  const labels = labelsOf(page.tree);
  assert.ok(labels.some((t) => /generate/.test(t)), labels.join(" | "));
  byKey(page.tree, "check-again").props.onPress();
  const row = byKey(open(w, "plugin:probe").tree, "discord-parts").props;
  assert.match(row.subLabel, /How messages look/);
  assert.match(row.subLabel, /Not seen yet: .*Gone\.tsx/);
  assert.match(row.subLabel, /Missing: noSuchFunction/);
  byKey(open(w, "logs").tree, "discord-check").props.onPress();
  assert.match(JSON.stringify(plain(w.T.navigation.pushes.at(-1).params)), /check/);
});

test("Share diagnostics lists the parts, so one text from a phone shows what works there", async () => {
  const { buildDiagnostics } = await loadSrc("src/diagnostics.ts");
  const text = buildDiagnostics({
    generatedAt: "now", core: "1", loader: "1", discord: "357", safeMode: false, safeModeReason: null, bridgeProblem: null, tweaks: [], coreLog: [], loaderLog: null,
    plugins: [{ id: "a", name: "A", version: "1", enabled: true, running: true, error: null, parts: { found: ["name:RowManager"], waiting: ["props:call,ring"], missing: ["noSuchFunction"] } }],
    parts: [
      { key: "name:RowManager", does: "How messages look", state: "found", missing: [], plugins: [] },
      { key: "props:createPendingReply", does: "The reply bar", state: "not seen", missing: [], plugins: ["Reply"] },
      { key: "store:SlowmodeStore", does: "Slow mode", state: "changed", missing: ["isChannelOnCooldown"], plugins: [] },
    ],
  });
  assert.match(text, /== Discord parts\nfound 1, changed 1, not seen 1\nchanged: store:SlowmodeStore \(without isChannelOnCooldown\)\nnot seen: props:createPendingReply\nfound: name:RowManager\n/);
  assert.match(text, /- a "A" 1: on, running, waits for props:call,ring, missing noSuchFunction/);
});
