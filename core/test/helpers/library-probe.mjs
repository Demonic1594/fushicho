// The whole plugin library in one world: a script, run in node:vm and in the
// real Hermes, that starts each plugin, gives it hostile messages, stops it
// and looks at what is left behind.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { DISCORD_MODULES } from "./discord.mjs";
import { coreRoot, coreSource, DEFAULT_NATIVE, repoRoot } from "./harness.mjs";
import { IDS, makeBundle } from "./bundle.mjs";

const LIB = join(repoRoot, "plugins", "library");
export const LIBRARY = JSON.parse(readFileSync(join(LIB, "index.json"), "utf8")).plugins.map((p) => {
  const code = readFileSync(join(LIB, p.client, p.id.slice(p.client.length + 1) + ".js"), "utf8");
  let def;
  vm.runInNewContext(code, { fushicho: { plugins: { register: (d) => { def = d; } } } });
  return { ...p, code, def };
});

const fill = (s, n = 4000) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
/** Texts that make a careless pattern look at every part of a message over and over. */
export const HOSTILE = [
  "a", " ", "1", "`", "`a", "\n", "\n\n ", "a-", "a.", "1.", "1,1", "-1 ", "5'1", "((", "1+(", "[a](b", "[[", "<@", "<@1", "<a:a", "<:a:1", "<t:1:", "@everyone", "||", "||a", "*_~", "**a", "__", "```a", "> ", ">a\n", "# ",
  "http://", "https://a.b/", "https://a.b/?a=1&", "https://bit.ly/", "www.", "a@", "/j", " /j", ":a", ":a:", "s/a/", "s/a", "\\", "\\/", "eyJ-", "eyJaaaaaaaaaa.", "password:", "password : ", "secret = ", "-----BEGIN ", "-----BEGIN A PRIVATE KEY-----", "ghp_", "sk-", "MMM.", "xoxb-",
  "12:30 ", "12:", "today at ", "5 ft ", "fl oz", ".- ", "... / ", "\u0300", "a\u0300\u0300\u0300", "\u{1F600}", "\u200d", "\uFF21", "'", "\"", "=", "&", "a=b&", "%20", "$1", "rl", "R", "aA",
].map((s) => fill(s)).concat([fill("a") + "!", fill("1") + "x", "https://a.b/?" + fill("utm_a=1&"), fill("(", 2000) + fill(")", 2000)]);

/** Every switch on, so each plugin does all it can; and words for those that need some. */
const NEEDED = {
  "unbound-keyword-notify": { keywords: "hot dog\na", ignored: "" }, "unbound-tone-indicators": { custom: "rp=Roleplay" }, "bluecord-message-colors": { myText: "#00ff00", otherName: "#00ff00" },
  "aliucord-better-spoiler": { users: "200" }, "unbound-client-side-block": { users: "9" }, "vencord-custom-rpc": { name: "Chess" },
};
function settingsOf(p) {
  const out = {};
  const walk = (items) => (items || []).forEach((i) => { if (i.type === "switch") out[i.key] = true; if (i.type === "page") walk(i.items || (i.page && i.page.items)); });
  walk(p.def.settings && p.def.settings.items);
  return { ...out, ...NEEDED[p.id] };
}

const PROBE = `
  // The functions a plugin may have replaced, and who listens to Discord's events.
  function functions() {
    var out = [];
    ${JSON.stringify([...DISCORD_MODULES.map((m) => m.id), IDS.lazy].filter((id) => id !== IDS.lazy && id !== 5000 && id !== 4999))}.forEach(function (id) {
      var e = __r(id);
      [e, Object.getPrototypeOf(e), e.default && e.default.prototype, e.CloudUpload && e.CloudUpload.prototype].forEach(function (o) {
        if (o && o !== Object.prototype && o !== Function.prototype) Object.getOwnPropertyNames(o).forEach(function (k) { if (typeof o[k] === "function") out.push([id + "." + k, o, k, o[k]]); });
      });
    });
    return out;
  }
  function listeners() { return Object.keys(D.flux._subs).reduce(function (n, t) { return n + D.flux._subs[t].length; }, 0); }
  var D = __test.discord, before = functions(), heard = listeners(), result = { count: 0, failed: [], slow: [], left: [], logs: [], took: 0 };
  function logsNow() { return __test.logs.filter(function (l) { return l.level >= 2; }).map(function (l) { return l.text.slice(0, 300); }); }
  function each(name, text, fn) {
    function time() { var t = Date.now(); fn(); return Date.now() - t; }
    var t = time();
    if (t > LIMIT) t = Math.min(t, time(), time()); // a busy computer isn't a slow plugin
    result.took += t;
    if (t > LIMIT) result.slow.push(name + ": " + t + " ms on " + JSON.stringify(text.slice(0, 20)) + "...");
  }
  var seen = logsNow().length;
  IDS_TO_TRY.forEach(function (id) {
    if (fushicho.plugins.start(id) !== true) return void result.failed.push(id);
    result.count++;
    var api = fushicho.metro.findByProps("sendMessage", "receiveMessage"), Rows = D.RowManager, sheets = fushicho.metro.findByProps("openLazy");
    TEXTS.forEach(function (text, i) {
      var m = { id: "500", channel_id: "10", content: text, author: D.users["200"], type: 0, flags: 0, embeds: [], attachments: [], reactions: [], mentions: [], timestamp: new Date(1709647629000), editedTimestamp: null };
      D.messages = { "500": m };
      each(id + " sending", text, function () { api.sendMessage("10", { content: text, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] }, undefined, {}); });
      each(id + " editing", text, function () { api.editMessage("10", "500", { content: text }); });
      each(id + " drawing", text, function () { new Rows().generate({ rowType: 1, message: m }); });
      each(id + " receiving", text, function () { D.flux.dispatch({ type: "MESSAGE_CREATE", channelId: "11", message: Object.assign({}, m, { id: "7" + i, channel_id: "11" }) }); });
      each(id + " opening the menu", text, function () {
        function Sheet() { return null; }
        var module = { default: Sheet };
        sheets.openLazy({ then: function (f) { f(module); } }, "MessageLongPressActionSheet", { message: m });
        var React = __r(${IDS.react}), S = __r(5022);
        module.default = Sheet;
        var shown = { default: function () { return React.createElement("Sheet", null, [React.createElement(S.ActionSheetRowGroup, { key: "g" }, [])]); } };
        sheets.openLazy({ then: function (f) { f(shown); } }, "MessageLongPressActionSheet", { message: m });
        shown.default({ message: m });
      });
    });
    fushicho.plugins.stop(id);
    before.forEach(function (b) { if (b[1][b[2]] !== b[3]) result.left.push(id + " leaves " + b[0] + " changed"); });
    if (listeners() !== heard) { result.left.push(id + " leaves " + (listeners() - heard) + " event listeners"); heard = listeners(); }
    var logs = logsNow();
    logs.slice(seen).forEach(function (l) { result.logs.push(id + ": " + l); });
    seen = logs.length;
    D.sent = []; D.edited = []; D.local = []; D.inserted = []; D.dispatched = []; D.calls = []; __test.alerts.length = 0;
  });
`;

/** The script; run it, and \`result\` holds what was found. \`limit\` is for one step of one plugin with one text, in ms. */
export function probeScript({ ids = LIBRARY.map((p) => p.id), texts = HOSTILE, limit }) {
  const plugins = LIBRARY.filter((p) => ids.includes(p.id));
  const config = { ...DEFAULT_NATIVE.config, plugins: { disabled: plugins.map((p) => p.id), enabled: [], settings: Object.fromEntries(plugins.map((p) => [p.id, settingsOf(p)])) } };
  const requires = DISCORD_MODULES.map((m) => "require(" + m.id + ");").join("");
  const each = (code) => "(0, eval)(" + JSON.stringify(code) + ");";
  return [
    "globalThis.__testOptions = {};",
    readFileSync(join(coreRoot, "test", "fixtures", "fake-env.js"), "utf8"),
    "globalThis.__fushicho_native = " + JSON.stringify({ ...DEFAULT_NATIVE, config }) + ";",
    coreSource(),
    ...plugins.filter((p) => !p.builtIn).map((p) => each(p.code)),
    each(makeBundle({ extraModules: DISCORD_MODULES, mainExtra: requires })),
    "__test.tick(0);",
    "var LIMIT = " + limit + ", IDS_TO_TRY = " + JSON.stringify(ids) + ", TEXTS = " + JSON.stringify(texts) + ";",
    PROBE,
  ].join("\n;\n");
}
