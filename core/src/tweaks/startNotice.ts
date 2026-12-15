import type { TweakDef } from "./index";

/**
 * startNotice: a short "Fushicho loaded" notice once Discord has started,
 * so it is easy to see on the phone that Fushicho loaded.
 */
export function createStartNotice(version: string, toast: (text: string) => void): TweakDef {
  return {
    id: "startNotice",
    name: "Start notice",
    description: "Shows \"Fushicho loaded\" when Discord starts.",
    default: true,
    apply: function (ctx) {
      ctx.onReady(function () {
        toast("Fushicho " + version + " loaded.");
      });
    },
  };
}
