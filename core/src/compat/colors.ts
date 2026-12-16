import type { Logger } from "../logger";

/**
 * `vendetta.ui.semanticColors` and `rawColors`.
 *
 * Discord's colour tokens (`colors` and `unsafe_rawColors` of its tokens
 * module, or `ThemeColorMap` / `Colors` of its constants on older builds).
 * Discord renamed many semantic tokens in its redesign (TEXT_NORMAL became
 * TEXT_DEFAULT, and so on), while plugins still read the old names; a name
 * this build doesn't have reads as the closest token it does have, from the
 * list below (Fushicho's own, from the names the settings kit already looks
 * for). A name Discord still has is always Discord's own token. Each alias
 * used is logged once.
 *
 * UNVERIFIED ON A DEVICE: which old names Discord 357 still has; an alias is
 * a close colour, not necessarily the one the redesign picked.
 */
const ALIASES: Record<string, string[]> = {
  TEXT_NORMAL: ["TEXT_DEFAULT", "TEXT_STRONG"],
  TEXT_DEFAULT: ["TEXT_NORMAL"],
  HEADER_PRIMARY: ["TEXT_STRONG", "TEXT_DEFAULT", "TEXT_NORMAL"],
  HEADER_SECONDARY: ["TEXT_SUBTLE", "TEXT_MUTED"],
  MOBILE_TEXT_HEADING_PRIMARY: ["TEXT_STRONG", "HEADER_PRIMARY", "TEXT_DEFAULT"],
  TEXT_MUTED: ["TEXT_SUBTLE"],
  TEXT_SUBTLE: ["TEXT_MUTED"],
  TEXT_STRONG: ["HEADER_PRIMARY", "TEXT_DEFAULT"],
  TEXT_DANGER: ["TEXT_FEEDBACK_CRITICAL", "STATUS_DANGER"],
  TEXT_POSITIVE: ["TEXT_FEEDBACK_POSITIVE", "STATUS_POSITIVE"],
  TEXT_WARNING: ["TEXT_FEEDBACK_WARNING", "STATUS_WARNING"],
  TEXT_FEEDBACK_WARNING: ["TEXT_WARNING", "STATUS_WARNING"],
  TEXT_BRAND: ["TEXT_LINK"],
  TEXT_LINK: ["TEXT_BRAND"],
  INTERACTIVE_NORMAL: ["INTERACTIVE_ICON_DEFAULT", "INTERACTIVE_TEXT_DEFAULT", "ICON_DEFAULT"],
  INTERACTIVE_ACTIVE: ["INTERACTIVE_ICON_ACTIVE", "INTERACTIVE_TEXT_ACTIVE", "ICON_STRONG"],
  INTERACTIVE_MUTED: ["INTERACTIVE_ICON_MUTED", "ICON_MUTED"],
  ICON_MUTED: ["INTERACTIVE_ICON_MUTED", "INTERACTIVE_MUTED"],
  BACKGROUND_PRIMARY: ["BACKGROUND_BASE_LOWER", "BG_BASE_PRIMARY"],
  BACKGROUND_SECONDARY: ["BACKGROUND_BASE_LOW", "BG_BASE_SECONDARY", "CARD_BACKGROUND_DEFAULT"],
  BACKGROUND_SECONDARY_ALT: ["BACKGROUND_BASE_LOW", "BG_BASE_SECONDARY", "BACKGROUND_SECONDARY"],
  BACKGROUND_TERTIARY: ["BACKGROUND_BASE_LOWEST", "BG_BASE_TERTIARY"],
  BACKGROUND_FLOATING: ["BACKGROUND_SURFACE_HIGH", "BG_SURFACE_OVERLAY"],
  BACKGROUND_MOBILE_PRIMARY: ["BACKGROUND_PRIMARY", "BACKGROUND_BASE_LOWER", "BG_BASE_PRIMARY"],
  BACKGROUND_MOBILE_SECONDARY: ["BACKGROUND_SECONDARY", "BACKGROUND_BASE_LOW", "BG_BASE_SECONDARY"],
  BACKGROUND_BASE_LOW: ["BACKGROUND_SECONDARY", "BG_BASE_SECONDARY"],
  BG_BASE_SECONDARY: ["BACKGROUND_BASE_LOW", "BACKGROUND_SECONDARY"],
  BACKGROUND_ACCENT: ["BACKGROUND_BRAND", "BG_BRAND"],
  BACKGROUND_MODIFIER_ACCENT: ["BORDER_SUBTLE", "BORDER_FAINT"],
  BORDER_MUTED: ["BORDER_SUBTLE", "BORDER_FAINT"],
  CARD_PRIMARY_BG: ["CARD_BACKGROUND_DEFAULT", "BACKGROUND_SECONDARY"],
  CARD_SECONDARY_BG: ["CARD_BACKGROUND_DEFAULT", "BACKGROUND_SECONDARY_ALT"],
  ANDROID_RIPPLE: ["BACKGROUND_MOD_SUBTLE", "BG_MOD_SUBTLE"],
  BG_MOD_FAINT: ["BACKGROUND_MOD_FAINT"],
  BG_MOD_SUBTLE: ["BACKGROUND_MOD_SUBTLE"],
  BG_MOD_STRONG: ["BACKGROUND_MOD_STRONG"],
  BACKGROUND_MOD_FAINT: ["BG_MOD_FAINT"],
  BACKGROUND_MOD_SUBTLE: ["BG_MOD_SUBTLE"],
  BACKGROUND_MOD_STRONG: ["BG_MOD_STRONG"],
  BACKGROUND_MOD_MUTED: ["BG_MOD_FAINT", "BACKGROUND_MOD_FAINT"],
  INPUT_PLACEHOLDER_TEXT: ["TEXT_PLACEHOLDER", "TEXT_MUTED"],
  MODAL_BACKGROUND: ["BACKGROUND_SURFACE_HIGH", "BACKGROUND_PRIMARY", "BACKGROUND_BASE_LOWER"],
  STATUS_DANGER: ["TEXT_FEEDBACK_CRITICAL", "TEXT_DANGER"],
  STATUS_POSITIVE: ["TEXT_FEEDBACK_POSITIVE", "TEXT_POSITIVE"],
  STATUS_WARNING: ["TEXT_FEEDBACK_WARNING", "TEXT_WARNING"],
};

export interface ColorDeps {
  log: Logger;
  tokens(): any;
  constants(): any;
}

function has(o: any, k: string): boolean {
  try {
    return o != null && o[k] !== undefined;
  } catch (_) {
    return false;
  }
}

export function createColors(deps: ColorDeps) {
  const aliasLogged: Record<string, true> = Object.create(null);

  function realSemantic(): any {
    const t = deps.tokens();
    const c = t && (t.colors || (t.default && t.default.colors));
    if (c) return c;
    const k = deps.constants();
    return k && k.ThemeColorMap ? k.ThemeColorMap : null;
  }
  function realRaw(): any {
    const t = deps.tokens();
    const c = t && (t.unsafe_rawColors || (t.default && t.default.unsafe_rawColors));
    if (c) return c;
    const k = deps.constants();
    return k && k.Colors ? k.Colors : null;
  }

  function alias(real: any, name: string): any {
    const list = ALIASES[name];
    if (!list) return undefined;
    for (let i = 0; i < list.length; i++) {
      if (has(real, list[i])) {
        if (!aliasLogged[name]) {
          aliasLogged[name] = true;
          deps.log.info("vendetta: semanticColors." + name + " isn't in this Discord; using " + list[i]);
        }
        return real[list[i]];
      }
    }
    return undefined;
  }

  function view(real: () => any, aliased: boolean): any {
    return new Proxy({}, {
      get: function (_t, p) {
        const r = real();
        if (r == null) return undefined;
        const v = Reflect.get(r, p);
        if (v !== undefined || !aliased || typeof p !== "string") return v;
        return alias(r, p);
      },
      has: function (_t, p) {
        const r = real();
        return r != null && (Reflect.has(r, p) || (aliased && typeof p === "string" && alias(r, p) !== undefined));
      },
      ownKeys: function () {
        const r = real();
        return r == null ? [] : Reflect.ownKeys(r).filter(function (k) {
          const d = Reflect.getOwnPropertyDescriptor(r, k);
          return !!d && d.configurable !== false;
        });
      },
      getOwnPropertyDescriptor: function (_t, p) {
        const r = real();
        if (r == null) return undefined;
        const d = Reflect.getOwnPropertyDescriptor(r, p);
        if (!d || d.configurable === false) return undefined;
        return { value: Reflect.get(r, p), writable: false, enumerable: d.enumerable !== false, configurable: true };
      },
      // Writes reach Discord's object, as they did when plugins were given it directly.
      set: function (_t, p, v) {
        const r = real();
        try {
          if (r != null) r[p as any] = v;
        } catch (_) {
          /* a frozen table: nothing to change */
        }
        return true;
      },
      deleteProperty: function () { return true; },
    });
  }

  return {
    semanticColors: view(realSemantic, true),
    rawColors: view(realRaw, false),
  };
}
