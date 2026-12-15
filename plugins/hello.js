/*
 * Sample plugin: proves the plugin system works.
 * Shows an Android toast once Discord's React Native module is available.
 *
 * Copy this file into Discord's data folder at files/fushicho/plugins/ (the
 * loader loads every .js file there, in name order).
 */
fushicho.plugins.register({
  id: "hello",
  name: "Hello",
  description: "Shows a toast when Fushicho starts, to prove plugins run.",

  start: function (api) {
    api.log.info("starting; Discord modules seen so far:", api.metro.moduleCount);

    // React Native's own index module exposes ToastAndroid and NativeModules.
    api.metro.waitFor(api.metro.filters.byProps("ToastAndroid", "NativeModules"), function (RN) {
      RN.ToastAndroid.show("Fushicho is running (" + api.plugins.count + " plugin)", RN.ToastAndroid.SHORT);
    });
  },

  stop: function () {
    // Nothing to undo by hand: patches and waits made through `api` are undone automatically.
  },
});
