import type { Logger } from "../logger";
import { isCatchAll } from "../metro";
import { callableTarget, withFixed } from "./eager";

/**
 * Text styles and fonts that Vendetta-format plugins read when they load.
 *
 * Plugins written for older Discord builds read fixed entries such as
 * `findByProps("TextStyleSheet").TextStyleSheet["text-xs/semibold"].fontSize`
 * at load time. When a newer Discord renamed or dropped that variant, the
 * read throws and the whole plugin fails to start. The finders hand such a
 * plugin a view of the module whose missing variants resolve to the nearest
 * one Discord still has (same size, closest weight), or to a plain style made
 * from an existing entry. Discord's own module is never changed; every other
 * read and write goes straight to it.
 *
 * The same is done for `Fonts` (constants module): a missing font name
 * resolves to the closest one of the same family.
 */

const WEIGHTS = ["thin", "light", "normal", "medium", "semibold", "bold", "extrabold", "black"];

/** Font sizes Discord's text variants use (by size token), for a variant Discord no longer has at any weight. */
const SIZE_PX: Record<string, number> = { xxs: 10, xs: 12, sm: 14, md: 16, lg: 20, xl: 24, xxl: 32 };

function weightRank(w: string): number {
  const i = WEIGHTS.indexOf(w.toLowerCase());
  return i === -1 ? WEIGHTS.indexOf("normal") : i;
}

function safeKeys(o: any): string[] {
  try {
    return Object.keys(o);
  } catch (_) {
    return [];
  }
}

function safeGet(o: any, k: PropertyKey): any {
  try {
    return o == null ? undefined : o[k as any];
  } catch (_) {
    return undefined;
  }
}

function isObj(v: any): boolean {
  return v != null && typeof v === "object";
}

/** An object, or a function (a style sheet some builds make lazily); either can be indexed by variant. */
function isSheet(v: any): boolean {
  return v != null && (typeof v === "object" || typeof v === "function");
}

/** "text-xs/semibold" -> ["text-xs", "semibold"]; null if it doesn't look like a variant. */
function splitVariant(key: string): [string, string] | null {
  const i = key.lastIndexOf("/");
  if (i <= 0 || i === key.length - 1) return null;
  return [key.slice(0, i), key.slice(i + 1)];
}

/** The variant to use for a missing `wanted`: same size prefix with the closest weight (heavier on a tie). */
export function nearestVariant(keys: string[], wanted: string): string | null {
  const parts = splitVariant(wanted);
  if (!parts) return null;
  const want = weightRank(parts[1]);
  let best: string | null = null;
  let bestDist = Infinity;
  let bestRank = -1;
  for (let i = 0; i < keys.length; i++) {
    const p = splitVariant(keys[i]);
    if (!p || p[0] !== parts[0]) continue;
    const r = weightRank(p[1]);
    const d = Math.abs(r - want);
    if (d < bestDist || (d === bestDist && r > bestRank)) {
      best = keys[i];
      bestDist = d;
      bestRank = r;
    }
  }
  return best;
}

/** The size in px a variant name stands for ("text-xs/..." -> 12, "heading-lg/..." -> 20), or null. */
export function sizeOf(variant: string): number | null {
  const parts = splitVariant(variant);
  const prefix = parts ? parts[0] : variant;
  const m = /(?:^|[-/])(xxs|xs|sm|md|lg|xl|xxl)$/.exec(prefix);
  if (m) return SIZE_PX[m[1]];
  const n = /(\d{2})$/.exec(prefix); // "redesign/heading-18"
  return n ? parseInt(n[1], 10) : null;
}

/**
 * A plain style for a variant Discord doesn't have at any weight: its size,
 * and the font of an existing entry of the closest weight.
 */
export function defaultStyle(sheet: any, keys: string[], wanted: string): { fontSize: number; lineHeight: number; fontFamily?: string } {
  const size = sizeOf(wanted) || 14;
  const parts = splitVariant(wanted);
  const want = parts ? weightRank(parts[1]) : weightRank("normal");
  let fontFamily: string | undefined;
  let bestDist = Infinity;
  for (let i = 0; i < keys.length; i++) {
    const v = safeGet(sheet, keys[i]);
    const fam = isObj(v) ? safeGet(v, "fontFamily") : undefined;
    if (typeof fam !== "string") continue;
    const p = splitVariant(keys[i]);
    const d = Math.abs((p ? weightRank(p[1]) : weightRank("normal")) - want);
    if (d < bestDist) {
      bestDist = d;
      fontFamily = fam;
    }
  }
  const out: { fontSize: number; lineHeight: number; fontFamily?: string } = { fontSize: size, lineHeight: Math.round(size * 1.25) };
  if (fontFamily) out.fontFamily = fontFamily;
  return out;
}

/** "PRIMARY_SEMIBOLD" -> nearest "PRIMARY_*" by weight, else the first string value. */
export function nearestFont(fonts: any, keys: string[], wanted: string): string | null {
  const i = wanted.lastIndexOf("_");
  const family = i > 0 ? wanted.slice(0, i) : wanted;
  const want = weightRank(i > 0 ? wanted.slice(i + 1) : "normal");
  let best: string | null = null;
  let bestDist = Infinity;
  let first: string | null = null;
  for (let k = 0; k < keys.length; k++) {
    if (typeof safeGet(fonts, keys[k]) !== "string") continue;
    if (first === null) first = keys[k];
    const j = keys[k].lastIndexOf("_");
    if (j <= 0 || keys[k].slice(0, j) !== family) continue;
    const d = Math.abs(weightRank(keys[k].slice(j + 1)) - want);
    if (d < bestDist) {
      bestDist = d;
      best = keys[k];
    }
  }
  return best || first;
}

export interface TypographyGuard {
  /** The module as a plugin should see it: wrapped when it has TextStyleSheet or Fonts, else unchanged. */
  guard<T>(value: T): T;
}

interface Kind {
  prop: string;
  /** What to return for a missing key of the inner object (undefined: nothing). */
  fill(inner: any, keys: string[], key: string, log: (msg: string) => void): any;
}

export function createTypographyGuard(log: Logger): TypographyGuard {
  const moduleViews = new WeakMap<object, any>();
  const innerViews = new WeakMap<object, any>();

  const kinds: Kind[] = [
    {
      prop: "TextStyleSheet",
      fill: function (sheet, keys, key, say) {
        if (!splitVariant(key)) return undefined;
        const near = nearestVariant(keys, key);
        if (near) {
          const v = safeGet(sheet, near);
          if (v != null) {
            say("vendetta: TextStyleSheet has no \"" + key + "\"; using \"" + near + "\"");
            return v;
          }
        }
        const style = defaultStyle(sheet, keys, key);
        say("vendetta: TextStyleSheet has no \"" + key + "\" at any weight; using " + JSON.stringify(style));
        return style;
      },
    },
    {
      prop: "Fonts",
      fill: function (fonts, keys, key, say) {
        if (!/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(key)) return undefined;
        const near = nearestFont(fonts, keys, key);
        if (!near) return undefined;
        say("vendetta: Fonts has no \"" + key + "\"; using \"" + near + "\"");
        return safeGet(fonts, near);
      },
    },
  ];

  function wrapInner(kind: Kind, inner: any): any {
    const known = innerViews.get(inner);
    if (known) return known;
    const said: Record<string, true> = Object.create(null);
    let keysLogged = false;
    const fills: Record<string, any> = Object.create(null);
    const callable = typeof inner === "function" ? callableTarget() : { target: {}, fixed: [] };
    const fixed: PropertyKey[] = callable.fixed;
    const view = new Proxy(callable.target, {
      apply: function (_t, self, args) { return Reflect.apply(inner, self, args); },
      get: function (_t, p) {
        const real = safeGet(inner, p);
        if (real !== undefined || typeof p !== "string") return real;
        if (p in fills) return fills[p];
        const keys = safeKeys(inner);
        const value = kind.fill(inner, keys, p, function (msg) {
          if (!keysLogged) {
            keysLogged = true;
            log.info("vendetta: " + kind.prop + " in this Discord is " + (typeof inner === "function" ? "a function" : "an object") + " with " + keys.length + " entries: " + keys.slice(0, 40).join(", ") + (keys.length > 40 ? ", …" : ""));
          }
          if (!said[p]) {
            said[p] = true;
            log.warn(msg);
          }
        });
        if (value !== undefined) fills[p] = value;
        return value;
      },
      has: function (_t, p) { return Reflect.has(inner, p) || fixed.indexOf(p) !== -1; },
      ownKeys: function () { return withFixed(Reflect.ownKeys(inner), fixed); },
      getOwnPropertyDescriptor: function (t, p) {
        if (fixed.indexOf(p) !== -1) return Reflect.getOwnPropertyDescriptor(t, p);
        const d = Reflect.getOwnPropertyDescriptor(inner, p);
        if (d) d.configurable = true;
        return d;
      },
      set: function (_t, p, v) { return Reflect.set(inner, p, v); },
      defineProperty: function (_t, p, d) { return Reflect.defineProperty(inner, p, d); },
      deleteProperty: function (_t, p) { return Reflect.deleteProperty(inner, p); },
      getPrototypeOf: function () { return Reflect.getPrototypeOf(inner); },
    });
    innerViews.set(inner, view);
    return view;
  }

  function kindOf(m: any): Kind | null {
    for (let i = 0; i < kinds.length; i++) if (isSheet(safeGet(m, kinds[i].prop))) return kinds[i];
    return null;
  }

  function guard<T>(value: T): T {
    const m: any = value;
    if (typeof Proxy !== "function") return value;
    // Discord's style and constants modules are plain objects; functions are left alone.
    if (m == null || typeof m !== "object") return value;
    if (isCatchAll(m)) return value;
    const known = moduleViews.get(m);
    if (known) return known;
    const kind = kindOf(m);
    if (!kind) return value;
    const prop = kind.prop;
    const view = new Proxy({}, {
      get: function (_t, p) {
        if (p === prop) {
          const inner = safeGet(m, prop);
          return isSheet(inner) ? wrapInner(kind, inner) : inner;
        }
        return Reflect.get(m, p);
      },
      has: function (_t, p) { return Reflect.has(m, p); },
      ownKeys: function () { return Reflect.ownKeys(m); },
      getOwnPropertyDescriptor: function (_t, p) {
        const d = Reflect.getOwnPropertyDescriptor(m, p);
        if (d) d.configurable = true;
        return d;
      },
      set: function (_t, p, v) { return Reflect.set(m, p, v); },
      defineProperty: function (_t, p, d) { return Reflect.defineProperty(m, p, d); },
      deleteProperty: function (_t, p) { return Reflect.deleteProperty(m, p); },
      getPrototypeOf: function () { return Reflect.getPrototypeOf(m); },
    });
    moduleViews.set(m, view);
    return view as T;
  }

  return { guard: guard };
}
