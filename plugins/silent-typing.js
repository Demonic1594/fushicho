/*
 * Silent typing — others no longer see "… is typing" while you write.
 *
 * How: Discord's typing module has startTyping(channelId) and
 * stopTyping(channelId). Replacing startTyping with a no-op means the
 * client never tells the server you started typing. Messages still send
 * normally.
 *
 * Target module: the export with both `startTyping` and `stopTyping`.
 * Public plugins that patch the same module on Discord's React Native app:
 *   - SilentTyping (Unbound, iOS) by scrumblecat — instead-patches
 *     startTyping on findByProps("startTyping", "stopTyping").
 *     https://github.com/scrumblecat/SilentTyping
 * Desktop mods have the same feature (Vencord's silentTyping plugin), but
 * they patch the web bundle, not this module.
 *
 * UNVERIFIED ON THE CURRENT DISCORD BUILD: property names change between
 * Discord versions. If the module never appears, this plugin does nothing.
 */
(function () {
  "use strict";

  if (typeof fushicho === "undefined" || !fushicho.plugins) return;

  fushicho.plugins.register({
    id: "silent-typing",
    name: "Silent typing",
    description: "Stops sending the typing indicator to others.",
    version: "0.1.0",
    authors: ["Fushicho"],

    start: function (api) {
      var filter = api.metro.filters.byProps("startTyping", "stopTyping");

      api.metro.waitFor(filter, function (typing) {
        if (typeof typing.startTyping !== "function") {
          api.log.warn("startTyping is not a function on this Discord version; nothing patched");
          return;
        }
        // Never call the original: no typing event leaves the phone.
        api.patcher.instead(typing, "startTyping", function () {
          return undefined;
        });
        api.log.info("typing indicator disabled");
      });
    },

    stop: function () {
      // The patch and the pending wait are undone by the core.
    },
  });
})();
