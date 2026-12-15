/*
 * Silent call — start or join a DM / group DM call without ringing the
 * other people. They can still see the call and join it.
 *
 * How: Discord's call module has call(), ring() and stopRinging(). The
 * plugins below show that starting a call joins the voice channel and then
 * calls ring() for the recipients, so replacing ring with a no-op joins the
 * call quietly. Incoming calls use other code and should not be affected.
 *
 * Target module: the export with `call`, `ring` and `stopRinging`.
 * Public plugins that patch the same module on Discord's React Native app:
 *   - better-calls (Revenge) by palmdevs — instead-patches `ring` on
 *     findByPropsLazy("call", "ring", "stopRinging").
 *     https://github.com/palmdevs/revenge-plugins
 *   - SilentCall (Vendetta) by fres621 — uses findByProps("call", "ring")
 *     and only calls ring() when the user did not choose a silent call.
 *     https://github.com/fres621/vendetta-plugins
 *
 * UNVERIFIED ON THE CURRENT DISCORD BUILD: property names change between
 * Discord versions. If the module never appears, this plugin does nothing.
 */
(function () {
  "use strict";

  if (typeof fushicho === "undefined" || !fushicho.plugins) return;

  fushicho.plugins.register({
    id: "silent-call",
    name: "Silent call",
    description: "Starts DM calls without ringing the other people.",
    version: "0.1.0",
    authors: ["Fushicho"],

    start: function (api) {
      var filter = api.metro.filters.byProps("call", "ring", "stopRinging");

      api.metro.waitFor(filter, function (calls) {
        if (typeof calls.ring !== "function") {
          api.log.warn("ring is not a function on this Discord version; nothing patched");
          return;
        }
        api.patcher.instead(calls, "ring", function () {
          api.log.debug("ring skipped");
          return undefined;
        });
        api.log.info("outgoing calls will not ring");
      });
    },

    stop: function () {
      // The patch and the pending wait are undone by the core.
    },
  });
})();
