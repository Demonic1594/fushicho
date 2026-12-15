import type { TweakDef } from "./index";

/**
 * Native tweaks live in the Android loader and are applied when Discord's
 * process starts. They are listed here only so they show in Settings: the
 * switch writes config.tweaks[id], which the loader reads at the next start.
 * The ids and defaults must match the loader's (NativeTweaks.kt).
 */
export function createNativeTweaks(): TweakDef[] {
  return [
    {
      id: "blockCrashReporting",
      name: "Block crash reporting",
      description: "Stops Discord's own crash reporting (Sentry). Takes effect after you restart Discord.",
      default: true,
      apply: function () {
        /* applied by the loader at process start */
      },
    },
  ];
}
