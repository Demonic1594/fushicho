/*
 * Hello — sample plugin that proves the plugin system works.
 *
 * On start it shows a toast and logs how many Discord modules the core has
 * seen. It patches nothing, so stopping it has nothing to undo.
 *
 * Install: copy this file into Discord's data folder at
 * files/fushicho/plugins/ (the loader runs every .js file there, in name
 * order). See plugins/README.md.
 */
(function () {
  "use strict";

  // The core is missing (safe mode, or it failed to load): do nothing.
  if (typeof fushicho === "undefined" || !fushicho.plugins) return;

  fushicho.plugins.register({
    id: "hello",
    name: "Hello",
    description: "Shows a toast when Fushicho starts, to prove plugins run.",
    version: "1.0.0",
    authors: ["Fushicho"],

    start: function (api) {
      // The contract lists `moduleCount` without saying whether it is a
      // number or a function; accept both.
      var count = typeof api.metro.moduleCount === "function"
        ? api.metro.moduleCount()
        : api.metro.moduleCount;
      api.log.info("hello from a plugin; Discord modules seen so far:", count);
      api.ui.toast("Fushicho is running");
    },

    stop: function () {
      // Nothing to undo: this plugin made no patches.
    },
  });
})();
