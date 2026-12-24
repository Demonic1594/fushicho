// An open chat shows at once what Vendetta plugins (and native ones that patch
// Discord's chat rows by themselves) do to messages: when they start or stop,
// when the user changes their settings, and when a message logger dispatches
// an update for a message whose content stays the same. Discord itself only
// draws rows again whose message changed. Plugins here are our own fixtures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discordWorld, textOf } from "./helpers/discord.mjs";
import { installed, plain, pump } from "./helpers/vendetta.mjs";

const texts = (chat) => Object.fromEntries(Object.entries(chat.rows).map(([id, r]) => [id, textOf(r.message.content)]));
const all = (suffix) => ({ 500: "text 500" + suffix, 501: "text 501" + suffix, 502: "text 502" + suffix });

async function open(o) {
  const w = await discordWorld(o);
  await pump(w);
  for (const id of ["500", "501", "502"]) w.message({ id, content: "text " + id });
  w.openChat();
  w.vdId = (w.fushicho.plugins.list().find((p) => p.kind === "vendetta") || {}).id;
  return w;
}
const withVendetta = async (code) => open({ vendetta: [await installed(code)] });
const draw = (w, rounds = 5) => pump(w, rounds, 100);

const ROWS = `(function () {
  globalThis.__vd = vendetta;
  var off;
  return {
    onLoad: function () {
      vendetta.plugin.storage.mark = vendetta.plugin.storage.mark || "!";
      var R = vendetta.metro.findByName("RowManager");
      off = vendetta.patcher.after("generate", R.prototype, function (args, row) {
        if (args[0].rowType === 1) row.message.content = row.message.content.concat([{ type: "text", content: vendetta.plugin.storage.mark }]);
      });
    },
    onUnload: function () { off(); }
  };
})()`;

test("a Vendetta plugin that patches rows shows in the open chat as soon as it is turned off or on", async () => {
  const w = await withVendetta(ROWS);
  assert.deepEqual(texts(w.chat), all("!"));
  w.fushicho.plugins.setEnabled(w.vdId, false);
  await draw(w);
  assert.deepEqual(texts(w.chat), all(""));
  assert.equal(w.chat.changes.length, 1, "one update for all rows");
  w.fushicho.plugins.setEnabled(w.vdId, true);
  await draw(w);
  assert.deepEqual(texts(w.chat), all("!"));
  assert.equal(w.chat.changes.length, 2);
});

test("one that changes the rows' JSON on its way to the phone's list (updateRows) does too", async () => {
  const w = await withVendetta(`(function () { var off; return {
    onLoad: function () { off = vendetta.patcher.before("updateRows", vendetta.metro.findByProps("updateRows", "getConstants"), function (args) {
      var rows = JSON.parse(args[1]); rows.forEach(function (r) { if (r.message.content) r.message.content.push({ type: "text", content: " (json)" }); }); args[1] = JSON.stringify(rows);
    }); },
    onUnload: function () { off(); } }; })()`);
  assert.deepEqual(texts(w.chat), all(" (json)"));
  w.fushicho.plugins.setEnabled(w.vdId, false);
  await draw(w);
  assert.deepEqual(texts(w.chat), all(""));
  w.fushicho.plugins.setEnabled(w.vdId, true);
  await draw(w);
  assert.deepEqual(texts(w.chat), all(" (json)"));
});

test("a native plugin that patches rows without api.discord.onRow does too, also when it takes the patch away itself", async () => {
  let undo;
  const w = await open({ plugin(api) {
    undo = api.patcher.after(api.metro.findByName("RowManager").prototype, "generate", (_args, row) => { row.message.content = row.message.content.concat([{ type: "text", content: "?" }]); });
  } });
  assert.deepEqual(texts(w.chat), all("?"));
  assert.equal(undo(), true);
  await draw(w);
  assert.deepEqual(texts(w.chat), all(""));
  assert.equal(undo(), false);
  await draw(w);
  assert.equal(w.chat.changes.length, 1, "undone already: nothing to draw");
  w.fushicho.plugins.setEnabled("probe", false);
  w.fushicho.plugins.setEnabled("probe", true);
  await draw(w);
  assert.deepEqual(texts(w.chat), all("?"));
});

test("a setting the user changes in a Vendetta plugin's storage shows in the open chat, once the changes stop", async () => {
  const w = await withVendetta(ROWS);
  const storage = w.context.__vd.plugin.storage;
  for (const mark of ["a", "ab", "abc"]) { storage.mark = mark; await pump(w, 1, 50); }
  await draw(w);
  assert.deepEqual(texts(w.chat), all("abc"));
  assert.equal(w.chat.changes.length, 1);
  storage.mark = "abc"; // the same value again
  await draw(w);
  assert.equal(w.chat.changes.length, 1);
});

test("what a plugin writes down by itself while it handles messages doesn't redraw the chat", async () => {
  const w = await withVendetta(ROWS.replace("args[0].rowType === 1)", "args[0].rowType === 1 && (vendetta.plugin.storage.seen = (vendetta.plugin.storage.seen || 0) + 1))")
    .replace("var off;", `var off; vendetta.metro.common.FluxDispatcher.subscribe("TYPING_START", function () { vendetta.plugin.storage.typing = Date.now() + Math.random(); });`));
  w.D.view.update();
  await w.dispatch({ type: "TYPING_START" });
  await draw(w, 10);
  assert.equal(w.chat.changes.length, 0);
});

test("a storage that keeps changing (a log written after a request) can't redraw the chat more than every 2 seconds", async () => {
  const w = await withVendetta(ROWS);
  w.run("globalThis.nativePerformanceNow = function () { return __test.now; };"); // the core's clock follows the test's
  const storage = w.context.__vd.plugin.storage;
  for (let i = 0; i < 100; i++) { storage.count = i; await pump(w, 1, 100); } // 10 s
  assert.ok(w.chat.changes.length >= 2 && w.chat.changes.length <= 5, w.chat.changes.length + " redraws");
});

test("a Vendetta plugin that leaves rows alone never redraws the chat", async () => {
  const w = await withVendetta(`(globalThis.__vd = vendetta, { onLoad: function () { vendetta.patcher.after("getUser", vendetta.metro.findByStoreName("UserStore"), function () {}); }, onUnload: function () {} })`);
  w.context.__vd.plugin.storage.a = 1;
  await draw(w);
  w.fushicho.plugins.setEnabled(w.vdId, false);
  await draw(w);
  assert.equal(w.chat.changes.length, 0);
});

// The way Vendetta message loggers work: the delete becomes an update of the same message.
const LOGGER = `(function () {
  var gone = {}, undo = [];
  return {
    onLoad: function () {
      var store = vendetta.metro.findByStoreName("MessageStore"), R = vendetta.metro.findByName("RowManager");
      undo.push(vendetta.patcher.before("dispatch", vendetta.metro.common.FluxDispatcher, function (args) {
        var e = args[0];
        if (e.type !== "MESSAGE_DELETE") return;
        var old = store.getMessage(e.channelId, e.id);
        if (!old) return;
        gone[e.id] = true;
        return [{ type: "MESSAGE_UPDATE", message: Object.assign({}, old, { channel_id: e.channelId }) }];
      }));
      undo.push(vendetta.patcher.after("generate", R.prototype, function (args, row) { if (args[0].rowType === 1 && gone[args[0].message.id]) row.message.edited = "deleted"; }));
    },
    onUnload: function () { undo.forEach(function (u) { u(); }); }
  };
})()`;

test("a message logger's deleted message is marked at once, and only that row is drawn", async () => {
  const w = await withVendetta(LOGGER);
  await w.dispatch({ type: "MESSAGE_DELETE", id: "501", channelId: "10" });
  await draw(w);
  assert.deepEqual(plain(w.chat.changes), [[[2, "501"]]]);
  assert.equal(w.chat.rows["501"].message.edited, "deleted");
  assert.equal(texts(w.chat)["501"], "text 501");
  await w.dispatch({ type: "MESSAGE_CREATE", message: { id: "503", channel_id: "10", content: "new", author: w.D.users["200"] } });
  await draw(w);
  assert.deepEqual(plain(w.chat.changes.slice(1)), [[[1, "503"]]], "not drawn again with every later change");
});

test("a logger's update draws the row also when Discord says nothing changed at all", async () => {
  const w = await withVendetta(LOGGER);
  const event = w.D.view.event;
  w.D.view.event = (a) => { if (a.type !== "MESSAGE_UPDATE") event(a); }; // the store keeps its message and stays quiet
  await w.dispatch({ type: "MESSAGE_DELETE", id: "501", channelId: "10" });
  await draw(w);
  assert.equal(w.chat.rows["501"].message.edited, "deleted");
  assert.deepEqual(plain(w.chat.changes), [[[2, "501"]]]);
});

test("many updates at once are drawn together; those of other channels cost nothing", async () => {
  const w = await withVendetta(LOGGER);
  w.D.view.event = () => {};
  for (const id of ["500", "501", "502"]) w.D.flux.dispatch({ type: "MESSAGE_UPDATE", message: { id, channel_id: "10", content: "text " + id } });
  for (let i = 0; i < 20; i++) w.D.flux.dispatch({ type: "MESSAGE_UPDATE", message: { id: "9" + i, channel_id: "11", content: "x" } });
  await draw(w);
  assert.deepEqual(plain(w.chat.changes), [[[2, "500"], [2, "501"], [2, "502"]]]);
  assert.equal(w.D.commits, 1);
});

test("without a plugin that changes rows, an update with equal content is left to Discord", async () => {
  const w = await open({ plugin() {} });
  await w.dispatch({ type: "MESSAGE_UPDATE", message: { id: "501", channel_id: "10", content: "text 501" } });
  await draw(w);
  assert.equal(w.chat.changes.length, 0);
});

test("without Discord's message cache the way back through an event doesn't go in circles", async () => {
  const plugin = await installed(LOGGER);
  const w = await discordWorld({ vendetta: [plugin], without: [5039] });
  await pump(w);
  w.message({ id: "500", content: "hi" });
  await w.dispatch({ type: "MESSAGE_DELETE", id: "500", channelId: "10" });
  await draw(w, 20);
  assert.ok(w.D.dispatched.filter((e) => e.type === "MESSAGE_UPDATE").length <= 2);
});

test("a native logger that turns a delete into an update with api.discord does the same", async () => {
  const gone = new Set();
  const w = await open({ plugin(api) {
    api.discord.intercept(["MESSAGE_DELETE"], (e) => { const m = api.discord.message(e.channelId, e.id); if (!m) return; gone.add(e.id); e.type = "MESSAGE_UPDATE"; e.message = Object.assign({}, m); });
    api.discord.onRow((row, m) => { if (gone.has(m.id)) row.edited = "deleted"; });
  } });
  await w.dispatch({ type: "MESSAGE_DELETE", id: "501", channelId: "10" });
  await draw(w);
  assert.equal(w.chat.rows["501"].message.edited, "deleted");
  assert.equal(w.chat.changes.length, 1);
});

test("a plugin that patches rows anew for every row it draws doesn't keep the chat redrawing itself", async () => {
  const w = await withVendetta(`(function () {
    var R = vendetta.metro.findByName("RowManager"), undo;
    function again() { undo = vendetta.patcher.after("generate", R.prototype, function () { undo(); again(); }); }
    return { onLoad: again, onUnload: function () { undo(); } };
  })()`);
  w.run("globalThis.nativePerformanceNow = function () { return __test.now; };");
  w.D.view.update();
  await draw(w, 100); // 10 s
  assert.ok(w.chat.changes.length <= 6, w.chat.changes.length + " redraws");
});

// ---------------------------------------------------------------- the message menu

/** A plugin that adds its row to the message menu the way Vendetta plugins do; `find` is its filter. */
const MENU = (find, push) => `({ onLoad: function () {
  var sheets = vendetta.metro.findByProps("openLazy", "hideActionSheet"), Row = vendetta.metro.findByProps("ActionSheetRow").ActionSheetRow, React = vendetta.metro.common.React;
  vendetta.patcher.before("openLazy", sheets, function (args) {
    if (args[1] !== "MessageLongPressActionSheet") return;
    args[0].then(function (sheet) {
      var undo = vendetta.patcher.after("default", sheet, function (_p, tree) {
        undo();
        var groups = ${push ? `vendetta.utils.findInReactTree(tree, function (x) { return Array.isArray(x) && x[0] && x[0].type && x[0].type.name === "ActionSheetRowGroup"; })` : "null"};
        var rows = vendetta.utils.findInReactTree(tree, ${find});
        __test.menu = { rows: !!rows, groups: !!groups, isReal: !!rows && rows[0].type === Row };
        if (rows) rows.push(React.createElement(Row, { label: "Mine", key: "mine", onPress: function () { __test.pressed = true; } }));
      });
    });
  });
} })`;

test("a plugin that looks for the old ButtonRow list in the message menu gets a list of today's rows", async () => {
  const w = await withVendetta(MENU(`function (x) { return x && x[0] && x[0].type && x[0].type.name === "ButtonRow"; }`));
  const rows = await w.menu(w.D.messages["500"]);
  assert.deepEqual(plain(w.T.menu), { rows: true, groups: false, isReal: true });
  assert.equal(typeof rows.Mine.onPress, "function");
  await w.press("Mine");
  assert.equal(w.T.pressed, true);
});

test("one that knows today's menu and only tries the old list as well isn't sent there; other searches still miss", async () => {
  const old = await withVendetta(MENU(`function (x) { return x && x[0] && x[0].type && x[0].type.name === "ButtonRow"; }`, true));
  await old.menu(old.D.messages["500"]);
  assert.deepEqual(plain(old.T.menu), { rows: false, groups: true, isReal: false });
  const other = await withVendetta(MENU(`function (x) { return x && x[0] && x[0].type && x[0].type.name === "NoSuchRow"; }`));
  await other.menu(other.D.messages["500"]);
  assert.equal(other.T.menu.rows, false);
});

test("a storage change right after a start doesn't hold the start's redraw back", async () => {
  const w = await withVendetta(ROWS);
  w.run("globalThis.nativePerformanceNow = function () { return __test.now; };");
  w.fushicho.plugins.setEnabled(w.vdId, false);
  await draw(w, 3);
  assert.deepEqual(texts(w.chat), all(""));
  w.fushicho.plugins.setEnabled(w.vdId, true); // within 2 s of that redraw
  await pump(w, 1, 0);
  w.context.__vd.plugin.storage.mark = "1"; // an answer that came now
  await draw(w, 3);
  assert.deepEqual(texts(w.chat), all("1"));
});

test("a plugin that counts rows in its settings from its own patch doesn't make the chat draw for ever", async () => {
  let built = 0;
  const w = await open({ plugin(api) {
    api.patcher.after(api.metro.findByName("RowManager").prototype, "generate", function (args, row) {
      assert.equal(typeof this.generate, "function", "the hook keeps its `this`");
      api.settings.set("seen", ++built);
      return row;
    });
  } });
  await draw(w);
  const after = built;
  await draw(w);
  await draw(w);
  assert.equal(built, after);
});

/** The core's clock follows the test's. */
const clocked = (w) => { w.run("globalThis.nativePerformanceNow = function () { return __test.now; };"); return w; };

test("patches that come and go while a row is built never redraw the chat", async () => {
  const w = clocked(await open({ plugin(api) {
    const list = api.metro.findByProps("updateRows", "getConstants");
    api.patcher.after(api.metro.findByName("RowManager").prototype, "generate", () => { api.patcher.before(list, "updateRows", () => {})(); });
  } }));
  w.D.view.update();
  await draw(w, 100); // 10 s
  assert.equal(w.D.commits || 0, 0);
});

test("a change the user makes shows at once, also when the plugin changes something by itself right after a redraw", async () => {
  let api;
  const w = clocked(await open({ plugin(a) { api = a; a.patcher.after(a.metro.findByName("RowManager").prototype, "generate", () => {}); } }));
  const byItself = () => api.patcher.after(api.metro.findByName("RowManager").prototype, "generate", () => {})();
  byItself();
  await draw(w, 50);
  byItself();
  await draw(w, 3); // drawn: its next own changes rest for 2 s
  const before = w.D.commits;
  api.settings.set("mark", "x");
  byItself();
  await draw(w, 3);
  assert.equal(w.D.commits, before + 1);
});

test("updates of two channels within a moment: the one that is open now is drawn too", async () => {
  const w = clocked(await withVendetta(LOGGER));
  w.message({ id: "700", channel_id: "11", content: "other" });
  w.D.view.event = () => {}; // Discord sees no change by itself
  const old = w.D.messages["700"];
  const update = (id, channelId) => w.D.flux.dispatch({ type: "MESSAGE_UPDATE", message: { id, channel_id: channelId } });
  update("501", "10");
  w.D.channelId = "11"; // the user goes to another channel
  update("700", "11");
  await draw(w);
  assert.notEqual(w.D.messages["700"], old);
});
