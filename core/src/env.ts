/**
 * Access to the JS global object and the native payload written by the loader
 * (contract section 2). Everything here is defensive: the core must also run
 * when the payload is missing (for example in tests or a broken install).
 */

// The global object. Typed loosely on purpose: Discord's globals are not ours.
export const G: Record<string, any> = globalThis as any;

/** A native tweak's outcome as the loader reported it (contract section 2, `nativeTweaks`). */
export interface NativeTweakReport {
  state: "active" | "partial" | "notFound" | "off" | "error";
  found: string[];
  missing: string[];
  note: string | null;
}

export interface NativePayload {
  loaderVersion: string | null;
  config: unknown;
  /**
   * `bundleKey` identifies the JavaScript bundle Discord is loading (an OTA update changes it
   * without changing the version): the loader's `discord.bundle.key`, or null when unknown.
   */
  discord: { versionName: string | null; versionCode: number | null; bundleKey: string | null };
  paths: { home: string | null; plugins: string | null };
  safeModeReason: string | null;
  /** Android confirmed that the start before this one crashed before it was up. */
  lastStartCrashed: boolean;
  bridgeVersion: number | null;
  /**
   * Native tweak outcomes by tweak id, or null when the loader sent none.
   * Invalid entries are left out (their state is then unknown).
   */
  nativeTweaks: Record<string, NativeTweakReport> | null;
  /** What the loader made of the theme that is on, in words. */
  nativeTheme: string | null;
  /** The fonts the loader started with (CustomFonts.kt): the core's key for them, and how it went. */
  nativeFonts: { key: string; note: string } | null;
  /** Date.now() when the loader started in Discord's process, if it said. */
  startedAt: number | null;
  /** True when `globalThis.__fushicho_native` was present at all. */
  present: boolean;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && isFinite(v) ? v : null;
}

function obj(v: unknown): Record<string, unknown> {
  return v != null && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

const NATIVE_STATES: Record<string, NativeTweakReport["state"]> = {
  active: "active", partial: "partial", "not found": "notFound", notFound: "notFound", off: "off", error: "error",
};
const NAME_MAX = 120;
const LIST_MAX = 30;
const NOTE_MAX = 400;

function names(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (let i = 0; i < v.length && out.length < LIST_MAX; i++) {
    if (typeof v[i] === "string" && v[i]) out.push(v[i].length > NAME_MAX ? v[i].slice(0, NAME_MAX) + "…" : v[i]);
  }
  return out;
}

/** Checks the loader's `nativeTweaks` object; returns the valid entries only (null when absent or not an object). */
export function parseNativeTweaks(raw: unknown): Record<string, NativeTweakReport> | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, NativeTweakReport> = Object.create(null);
  let keys: string[];
  try {
    keys = Object.keys(raw as object);
  } catch (_) {
    return null;
  }
  for (let i = 0; i < keys.length; i++) {
    const id = keys[i];
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(id)) continue;
    let e: unknown;
    try {
      e = (raw as Record<string, unknown>)[id];
    } catch (_) {
      continue;
    }
    if (e === null || typeof e !== "object" || Array.isArray(e)) continue;
    const r = e as Record<string, unknown>;
    const state = typeof r.state === "string" && Object.prototype.hasOwnProperty.call(NATIVE_STATES, r.state) ? NATIVE_STATES[r.state] : null;
    const found = names(r.found);
    const missing = names(r.missing);
    if (!state || !found || !missing) continue;
    let note = typeof r.note === "string" && r.note ? r.note : typeof r.error === "string" && r.error ? r.error : null;
    if (note && note.length > NOTE_MAX) note = note.slice(0, NOTE_MAX) + "…";
    out[id] = { state: state, found: found, missing: missing, note: note };
  }
  return out;
}

/** `discord.bundle.key` when it is a short plain string, else null. */
function bundleKey(v: unknown): string | null {
  const key = obj(v).key;
  return typeof key === "string" && key.length > 0 && key.length <= 200 ? key : null;
}

/** Reads `globalThis.__fushicho_native` without trusting its shape. */
export function readNativePayload(): NativePayload {
  let raw: unknown;
  try {
    raw = G.__fushicho_native;
  } catch (_) {
    raw = undefined;
  }
  const n = obj(raw);
  const discord = obj(n.discord);
  const paths = obj(n.paths);
  const bridge = obj(n.bridge);
  return {
    present: raw != null && typeof raw === "object",
    loaderVersion: str(n.loaderVersion),
    config: n.config,
    discord: { versionName: str(discord.versionName), versionCode: num(discord.versionCode), bundleKey: bundleKey(discord.bundle) },
    paths: { home: str(paths.home), plugins: str(paths.plugins) },
    safeModeReason: str(n.safeModeReason),
    lastStartCrashed: n.lastStartCrashed === true,
    bridgeVersion: num(bridge.version),
    nativeTweaks: parseNativeTweaks(n.nativeTweaks),
    nativeTheme: str(n.nativeTheme),
    nativeFonts: n.nativeFonts == null ? null : { key: str(obj(n.nativeFonts).key) || "", note: str(obj(n.nativeFonts).note) || "" },
    startedAt: num(n.startedAt),
  };
}
