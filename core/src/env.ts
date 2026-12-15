/**
 * Access to the JS global object and the native payload written by the loader
 * (contract section 2). Everything here is defensive: the core must also run
 * when the payload is missing (for example in tests or a broken install).
 */

// The global object. Typed loosely on purpose: Discord's globals are not ours.
export const G: Record<string, any> = globalThis as any;

export interface NativePayload {
  loaderVersion: string | null;
  config: unknown;
  discord: { versionName: string | null; versionCode: number | null };
  paths: { home: string | null; plugins: string | null };
  safeModeReason: string | null;
  bridgeVersion: number | null;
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
    discord: { versionName: str(discord.versionName), versionCode: num(discord.versionCode) },
    paths: { home: str(paths.home), plugins: str(paths.plugins) },
    safeModeReason: str(n.safeModeReason),
    bridgeVersion: num(bridge.version),
  };
}
