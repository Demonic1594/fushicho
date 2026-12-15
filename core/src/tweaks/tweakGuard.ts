import { GUARD_ID, type TweakDef } from "./index";

/**
 * tweakGuard: when a tweak's hooks or callbacks throw 3 times within a minute,
 * that tweak is turned off for this start (its patches are undone, so Discord
 * runs as if it were off) and reported. The switch in config isn't changed:
 * the next start tries again. The counting itself lives in tweaks/index.ts;
 * this is its switch. Plugins' hook errors are counted and shown, never stopped.
 */
export function createTweakGuard(tripped: () => string[]): TweakDef {
  return {
    id: GUARD_ID,
    name: "Tweak guard",
    description: "If a tweak keeps causing errors, Fushicho turns it off until the next start and tells you. Protects Discord from Fushicho's own bugs.",
    default: true,
    group: "stability",
    status: function () {
      const list = tripped();
      return list.length ? "Turned off this start: " + list.join(", ") : "";
    },
    apply: function () {
      /* the guard reads its own switch */
    },
  };
}
