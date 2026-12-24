// A small stand-in for Discord's colour table: what each name draws from, by
// theme, and the raw colours' values.

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
const grey = (n) => "#" + hex2(255 * (1 - n / 100)).repeat(3);

/** Names and what they draw from, as in Discord's "darker" and "light". */
export const TOKENS = {
  CHANNEL_BACKGROUND_DEFAULT: ["NEUTRAL_86", "NEUTRAL_2"], BACKGROUND_BASE_LOWER: ["NEUTRAL_86", "NEUTRAL_2"],
  BACKGROUND_BASE_LOW: ["NEUTRAL_82", "NEUTRAL_2"], BACKGROUND_BASE_LOWEST: ["NEUTRAL_92", "NEUTRAL_4"],
  BACKGROUND_SURFACE_HIGH: ["NEUTRAL_79", "NEUTRAL_1"], CARD_BACKGROUND_DEFAULT: ["NEUTRAL_79", "NEUTRAL_1"],
  MOBILE_CHATINPUT_BACKGROUND_DEFAULT: ["NEUTRAL_79", "NEUTRAL_5"], CUSTOM_STATUS_BUBBLE_BG: ["NEUTRAL_73", "NEUTRAL_1"],
  SPINE_DEFAULT: ["NEUTRAL_55", "NEUTRAL_16"], BORDER_SUBTLE: ["OPACITY_12@0.121569", "OPACITY_28@0.278431"],
  TEXT_DEFAULT: ["NEUTRAL_5", "NEUTRAL_72"], TEXT_STRONG: ["NEUTRAL_2", "NEUTRAL_76"], TEXT_MUTED: ["NEUTRAL_29", "NEUTRAL_41"],
  TEXT_LINK: ["BLUE_NEW_37", "BLUE_NEW_53"], CHANNELS_DEFAULT: ["NEUTRAL_35", "NEUTRAL_43"],
  CONTROL_PRIMARY_BACKGROUND_DEFAULT: ["BLURPLE_50", "BLURPLE_50"], CONTROL_PRIMARY_TEXT_DEFAULT: ["NEUTRAL_1", "NEUTRAL_1"],
  MENTION_BACKGROUND: ["OPACITY_BLURPLE_24@0.239216", "OPACITY_BLURPLE_24@0.239216"], MENTION_FOREGROUND: ["BLURPLE_19", "BLURPLE_71"],
  STATUS_DANGER: ["RED_400", "RED_430"], TEXT_DEFAULT_LEGACY: ["PRIMARY_230", "PRIMARY_600"],
};

export function discordRaw() {
  const raw = { BLUE_NEW_37: "#4d96ee", BLUE_NEW_53: "#006dd4", RED_400: "#f23f43", RED_430: "#da373c", PRIMARY_230: "#dbdee1", PRIMARY_600: "#313338", WHITE_500: "#ffffff", BRAND_500: "#5865f2" };
  for (let n = 1; n <= 100; n++) {
    raw["NEUTRAL_" + n] = grey(n);
    const t = n <= 50 ? (50 - n) / 50 : (n - 50) / 50;
    raw["BLURPLE_" + n] = "#" + [0x58, 0x65, 0xf2].map((c) => hex2(n <= 50 ? c + (255 - c) * t : c * (1 - t))).join("");
  }
  for (const n of [12, 24, 28]) { raw["OPACITY_" + n] = "#97979f" + hex2(255 * n / 100); raw["OPACITY_BLURPLE_" + n] = "#5865f2" + hex2(255 * n / 100); }
  return raw;
}

const def = (s) => { const [raw, opacity] = s.split("@"); return { raw, opacity: opacity === undefined ? 1 : Number(opacity) }; };
export const definitions = () => Object.fromEntries(Object.entries(TOKENS).map(([k, [dark, light]]) => [k, { dark: def(dark), darker: def(dark), midnight: def(dark), light: def(light) }]));
