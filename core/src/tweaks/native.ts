import type { TweakDef } from "./index";

/**
 * Native tweaks live in the Android loader and are applied when Discord's
 * process starts. They are listed here so they show in Settings: the switch
 * writes config.tweaks[id], which the loader reads at the next start, and the
 * state comes from the loader's report in the native payload (`nativeTweaks`).
 * The ids and defaults must match the loader's (NativeTweaks.kt).
 */
export function createNativeTweaks(): TweakDef[] {
  const nothing = function () {
    /* applied by the loader at process start */
  };
  return [
    {
      id: "pinReactNative",
      name: "Keep Discord on React Native",
      description: "Discord's app can also start Phoenix, its new native app, which Fushicho can't run in. This keeps Discord starting its React Native app. Turn it off to let Discord start Phoenix. Takes effect after you restart Discord.",
      default: true,
      group: "stability",
      native: true,
      apply: nothing,
    },
    {
      id: "blockCrashReporting",
      name: "Block crash reporting",
      description: "Stops Discord's own crash reporting (Sentry). Takes effect after you restart Discord.",
      default: true,
      group: "privacy",
      native: true,
      apply: nothing,
    },
    {
      id: "blockAttribution",
      name: "Block install tracking",
      description: "Stops the AppsFlyer/Adjust install-attribution SDKs from starting. Takes effect after you restart Discord.",
      default: true,
      group: "privacy",
      native: true,
      apply: nothing,
    },
    {
      id: "fastCore",
      name: "Start Fushicho precompiled",
      description: "Fushicho's own code comes compiled for Discord's JavaScript engine, so Discord doesn't have to compile it at every start. When Discord's engine needs another version, or Fushicho didn't start from it twice, the plain code runs instead. Takes effect after you restart Discord.",
      default: true,
      group: "speed",
      native: true,
      apply: nothing,
    },
  ];
}
