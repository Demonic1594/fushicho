/*
 * Plugin template — copy this file, rename it and fill in the blanks.
 *
 * Rules (see docs/plugins.md):
 *   - Use only the `api` object passed to start(). Patches and waits made
 *     through it are undone automatically when the plugin stops.
 *   - Never let an error escape into Discord: check that what you patch
 *     exists, and keep hooks small.
 *   - stop() must leave Discord exactly as it was.
 *   - Plain JavaScript (ES2016), no build step, no imports.
 */
(function () {
  "use strict";

  // The core is missing (safe mode, or it failed to load): do nothing.
  if (typeof fushicho === "undefined" || !fushicho.plugins) return;

  fushicho.plugins.register({
    id: "my-plugin",                 // unique, lower-case, stable: settings are stored under it
    name: "My plugin",
    description: "One sentence about what it changes.",
    version: "0.1.0",
    authors: ["you"],

    // Optional settings page, shown in Settings > Fushicho > Plugins > My plugin.
    // Values are saved in config.json under plugins.settings["my-plugin"].
    // Item types: section, switch, text, number, select, button, info, link,
    // page (a sub page, nest as deep as you like) and custom. See
    // docs/plugins.md, "Settings pages".
    settings: {
      items: [
        { type: "section", title: "General" },
        { type: "switch", key: "logCalls", title: "Log calls", description: "Write a line for every call", default: true },
        { type: "text", key: "greeting", title: "Greeting", default: "Hello" },
        {
          type: "page", id: "advanced", title: "Advanced",
          items: [
            { type: "number", key: "limit", title: "Limit", min: 1, max: 10, default: 3 },
            { type: "select", key: "mode", title: "Mode", options: ["fast", "careful"], default: "fast" },
          ],
        },
      ],
    },

    start: function (api) {
      api.log.info("starting");

      // api.settings.get() returns the saved value or the default above.
      // Read it when you need it, so changes apply without a restart.

      // Discord loads many modules lazily. waitFor() calls back once the
      // module is there (straight away if it already is) and is cancelled
      // automatically if the plugin stops first.
      api.metro.waitFor(api.metro.filters.byProps("exampleMethod", "otherMethod"), function (mod) {
        // Property names change between Discord versions: check before patching.
        if (typeof mod.exampleMethod !== "function") {
          api.log.warn("exampleMethod not found; this Discord version is not supported");
          return;
        }

        // before: look at or replace the arguments (return a new array to replace them).
        api.patcher.before(mod, "exampleMethod", function (args) {
          if (api.settings.get("logCalls")) {
            api.log.debug(api.settings.get("greeting"), "exampleMethod called with", args.length, "arguments");
          }
        });

        // after: look at or replace the result (return a value to replace it).
        // api.patcher.after(mod, "exampleMethod", function (args, result) { return result; });

        // instead: decide whether the original runs at all. `original` takes
        // the arguments as one array.
        // api.patcher.instead(mod, "exampleMethod", function (args, original) { return original(args); });
      });
    },

    stop: function () {
      // Reset any state you keep in this file. Patches and waits made
      // through `api` are undone for you after stop() returns.
    },
  });
})();
