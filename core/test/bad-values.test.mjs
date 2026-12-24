// The badValues tweak: values from plugins that crash Discord's native code are
// fixed or left out before they reach it (src/tweaks/badValues.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld, DEFAULT_NATIVE } from "./helpers/harness.mjs";

const importTracker = { id: 200, code: "exports.fileFinishedImporting = function () {};" };
const fastImage = (body) => ({ id: 401, code: `var t = require(200); ${body} t.fileFinishedImporting("components_native/common/FastImage.tsx");` });
const MEMO = "exports.default = { $$typeof: 'memo', type: function (props) { return props; } };";
const rows = {
  id: 402,
  code: "function RowManager() {} RowManager.prototype.generate = function (row) { return row; }; module.exports = RowManager;",
};

// Discord 357.17 reads options.nonce without a look at whether there are options.
const send = { id: 403, code: "module.exports = { sendMessage: function (channelId, message, wait, options) { return [message.content, wait, options, options.nonce]; }, receiveMessage: function () {} };" };

function world({ image = MEMO, plugin = true, on = true } = {}) {
  const native = { ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, tweaks: { ...DEFAULT_NATIVE.config.tweaks, badValues: on } } };
  const w = createWorld({ native }).loadCore();
  if (plugin) w.fushicho.plugins.register({ id: "p", name: "P", start(api) { w.papi = api; } });
  w.boot({ extraModules: [importTracker, fastImage(image), rows, send], mainExtra: "require(401); require(402); require(403);" });
  const RowManager = w.run("__r(402)");
  const generate = (value) => new RowManager().generate(value);
  // Rows are made inside the world, as Discord's are: plain objects there have that world's Object.prototype.
  return { w, RowManager, generate, row: (code) => generate(w.run("(" + code + ")")), Image: w.run("__r(401)").default };
}
const tweak = (w) => w.fushicho.tweaks.list().find((t) => t.id === "badValues");
const plain = (v) => JSON.parse(JSON.stringify(v));

test("badValues: a number as an image's uri becomes text; other sources are passed on as they are", () => {
  const { w, Image } = world();
  assert.deepEqual(plain(Image.type({ source: { uri: 123, width: 4 }, style: 1 })), { source: { uri: "123", width: 4 }, style: 1 });
  assert.deepEqual(plain(Image.type({ source: [{ uri: "a" }, { uri: 7 }] })), { source: [{ uri: "a" }, { uri: "7" }] });
  for (const props of [{ source: 42 }, { source: { uri: "https://x/y.png" } }, { source: null }, {}, { source: [{ uri: "a" }, 5] }]) {
    assert.equal(Image.type(props), props, "the same props object: " + JSON.stringify(props));
  }
  const frozen = Object.freeze({ source: Object.freeze({ uri: 9 }) });
  assert.equal(Image.type(frozen).source.uri, "9");
  assert.equal(frozen.source.uri, 9, "the plugin's own object isn't changed");
  assert.equal(tweak(w).state, "active");
  assert.match(tweak(w).status, /^Fixed 3 values this session/);
});

test("badValues: FastImage as a forwardRef component, plain or inside memo, is covered too", () => {
  for (const image of [
    "exports.default = { $$typeof: 'ref', render: function (props) { return props; } };",
    "exports.default = { $$typeof: 'memo', type: { $$typeof: 'ref', render: function (props) { return props; } } };",
  ]) {
    const { w, Image } = world({ image });
    const render = (Image.type || Image).render;
    assert.equal(render({ source: { uri: 5 } }).source.uri, "5");
    assert.equal(tweak(w).state, "active");
  }
});

test("badValues: numbers and colours no phone can draw are left out of a chat row, whatever plugin patched last", () => {
  const { w, RowManager, row } = world();
  // Patched after the tweak was: the tweak still sees the row after it.
  w.papi.patcher.after(RowManager.prototype, "generate", (args, r) => {
    r.height = NaN;
    r.message.roleColor = 1.5;
    r.message.embeds[0].width = Infinity;
    r.message.embeds[0].borderColor = 2 ** 40;
    r.message.usernameColor = "#12345";
    r.sizes[1] = NaN;
  });
  const out = row("{ rowType: 1, message: { content: 'hi', embeds: [{ url: 'x' }] }, sizes: [10, 20] }");
  assert.deepEqual(plain(out), { rowType: 1, message: { content: "hi", embeds: [{ url: "x" }] }, sizes: [10, null] });
  assert.ok(!("height" in out));
  assert.equal(out.sizes[1], null);
  assert.match(tweak(w).status, /^Fixed 6 values this session/);
  const lines = () => w.logs(2).filter((t) => /badValues: a plugin gave/.test(t));
  assert.equal(lines().length, 1, "one line for the row");
  assert.ok(lines()[0].endsWith("fixed message.embeds.*.width (Infinity), message.embeds.*.borderColor (1099511627776), message.roleColor (1.5), message.usernameColor (#12345), sizes.* (NaN), height (NaN)"), lines()[0]);
  row("{ message: { embeds: [{}] }, sizes: [1, 2] }");
  assert.equal(lines().length, 1, "the same values again aren't logged again");
  assert.match(tweak(w).status, /^Fixed 12 values this session/);
});

test("badValues: good rows are untouched, and Records, cycles and very large rows are safe", () => {
  const { w, generate, row } = world();
  const good = `{ height: 0, big: 1e300, color: null, tintColor: undefined, roleColor: 0xff5865f2, backgroundColor: -16777216,
    borderColor: "rgba(0,0,0,0.65)", textColor: "red", linkColor: "#FF0000", shortColor: "#abc", embedColor: { semantic: "x" }, borderColors: [1.5],
    color2: "#12345", nested: { deep: [{ size: 12.5 }] } }`;
  const made = w.run("(" + good + ")");
  assert.equal(generate(made), made);
  assert.deepEqual(made, w.run("(" + good + ")"));
  const cyclic = w.run(`(function () { function Rec() { this.value = NaN; }
    var c = { rec: new Rec(), list: [], bad: NaN }; c.self = c; for (var i = 0; i < 50; i++) c.list.push(c); return c; })()`);
  const t0 = Date.now();
  assert.equal(generate(cyclic), cyclic);
  assert.ok(Date.now() - t0 < 1000, "a row that refers to itself doesn't hold up the chat");
  assert.ok(!("bad" in cyclic));
  assert.ok(Number.isNaN(cyclic.rec.value), "class instances belong to Discord");
  assert.ok(Number.isNaN(row("Object.freeze({ height: NaN })").height), "a frozen row can't be fixed; nothing throws");
  for (const v of [undefined, null, 5, "x"]) assert.equal(generate(v), v);
  assert.equal(w.logs(3).filter((t) => /badValues|generate/.test(t)).length, 0);
});

test("badValues: does no work while no plugin runs, and none when switched off", () => {
  const idle = world({ plugin: false });
  assert.ok(Number.isNaN(idle.row("{ height: NaN }").height), "the row isn't looked at");
  assert.equal(idle.Image.type({ source: { uri: 1 } }).source.uri, 1);
  assert.equal(tweak(idle.w).state, "active");
  const off = world({ on: false });
  assert.ok(Number.isNaN(off.row("{ height: NaN }").height));
  assert.equal(off.Image.type({ source: { uri: 1 } }).source.uri, 1);
  assert.equal(tweak(off.w).state, "off");
});

test("badValues: an image component of another shape is reported missing", () => {
  const { w } = world({ image: "exports.default = 5;" });
  w.tick(30005);
  assert.equal(tweak(w).state, "partial");
  assert.deepEqual([...tweak(w).missing], ["fastImage"]);
});

test("badValues: a message a plugin sends without options gets empty ones, so Discord sends it", () => {
  const m = world().w.run("__r(403)");
  assert.deepEqual(plain(m.sendMessage("1", { content: "a" })), ["a", null, {}, null]);
  assert.deepEqual(plain(m.sendMessage("1", { content: "a" }, false, null)), ["a", false, {}, null]);
  const own = { nonce: "5" };
  assert.equal(m.sendMessage("1", { content: "a" }, undefined, own)[2], own, "options that are there stay as they are");
  const alone = world({ plugin: false }).w.run("__r(403)");
  assert.throws(() => alone.sendMessage("1", { content: "a" }), /nonce/, "Discord alone isn't touched");
});

test("badValues: options are also there when a plugin's own hook passes a message on without any", () => {
  const { w } = world();
  const m = w.run("__r(403)");
  const seen = [];
  w.fushicho.patcher.instead(m, "sendMessage", (args, original) => { seen.push(args[3]); return original([args[0], args[1]]); });
  assert.deepEqual(plain(m.sendMessage("1", { content: "a" })), ["a", null, {}, null]);
  assert.deepEqual(plain(seen), [{}], "the hook got them too");
});

test("badValues: what else a call of sendMessage passes stays", () => {
  const w = createWorld().loadCore();
  w.fushicho.plugins.register({ id: "p", start() {} });
  w.boot({ extraModules: [{ id: 404, code: "module.exports = { receiveMessage: function () {}, sendMessage: function () { return Array.prototype.slice.call(arguments); } };" }], mainExtra: "require(404);" });
  assert.deepEqual(plain(w.run('__r(404).sendMessage("1", { content: "a" }, false, null, "more")')), ["1", { content: "a" }, false, {}, "more"]);
});
