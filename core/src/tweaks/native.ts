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
  ];
}
