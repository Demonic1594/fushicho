// Our own sample plugin in the Vendetta bundle format (an IIFE that takes the
// parts of the `vendetta` object it uses and returns its exports). Written for
// Fushicho's tests; not taken from any published plugin.
(function (exports, metro, patcher, storage, ui, plugin) {
  "use strict";
  var target = metro.findByProps("vdGreet");
  var lazy = metro.findByPropsLazy("vdLazyValue");
  var unpatches = [];
  function Settings() {
    var s = vendetta.storage.useProxy(storage);
    var Forms = ui.components.Forms;
    return React.createElement(Forms.FormSection, { title: "Counter" },
      React.createElement(Forms.FormText, null, "Started " + s.count + " times"),
      React.createElement(Forms.FormSwitchRow, { label: "Shout", value: !!s.shout, onValueChange: function (v) { s.shout = v; } }));
  }
  exports.default = {
    onLoad: function () {
      storage.count = (storage.count || 0) + 1;
      globalThis.__vdSample = { lazyValue: lazy.vdLazyValue, id: plugin.id, name: plugin.manifest.name };
      unpatches.push(patcher.after("vdGreet", target, function (args, ret) { return storage.shout ? ret.toUpperCase() : ret + "!"; }));
      unpatches.push(patcher.before("vdGreet", target, function (args) { if (args[0] === "swap") return ["swapped"]; }));
    },
    onUnload: function () {
      unpatches.forEach(function (u) { u(); });
      globalThis.__vdSample.unloaded = true;
    },
    settings: Settings,
  };
  Object.defineProperty(exports, "__esModule", { value: true });
  return exports;
})({}, vendetta.metro, vendetta.patcher, vendetta.plugin.storage, vendetta.ui, vendetta.plugin);
