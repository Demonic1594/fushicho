import type { ConfigStore } from "../config";
import type { Logger } from "../logger";
import type { Scope } from "../scope";
import { errorMessage } from "../util";

/**
 * JS tweaks (contract section 7). Each tweak has an id, a default, and an
 * `apply(ctx)` that sets itself up through `ctx` (a scope: patches and module
 * waits made through it are undone automatically) and may return an extra
 * undo function. The on/off state is kept in config.tweaks[id].
 */
export interface TweakContext extends Scope {
  log: Logger;
  /** Runs fn once Discord finished booting (now, if it already has). */
  onReady(fn: () => void): void;
}

export interface TweakDef {
  id: string;
  name: string;
  description: string;
  default: boolean;
  apply(ctx: TweakContext): (() => void) | void;
  /** Optional one-line status for the settings screen (e.g. a counter). */
  status?(): string;
}

export interface TweakInfo {
  id: string;
  name: string;
  description: string;
  default: boolean;
  enabled: boolean;
  active: boolean;
  status: string;
  error: string | null;
}

interface Entry {
  def: TweakDef;
  ctx: TweakContext | null;
  error: string | null;
}

export interface TweaksApi {
  list(): TweakInfo[];
  setEnabled(id: string, enabled: boolean): boolean;
}

export interface TweaksInternals {
  api: TweaksApi;
  register(def: TweakDef): void;
  applyEnabled(): void;
  undoAll(): void;
}

export function createTweaks(
  config: ConfigStore,
  log: Logger,
  makeContext: (id: string) => TweakContext,
  isSafeMode: () => boolean,
): TweaksInternals {
  const entries = new Map<string, Entry>();

  function activate(entry: Entry): void {
    if (entry.ctx) return;
    const id = entry.def.id;
    entry.error = null;
    let ctx: TweakContext;
    try {
      ctx = makeContext(id);
    } catch (e) {
      entry.error = errorMessage(e);
      log.error("tweak " + id + " could not start:", e);
      return;
    }
    entry.ctx = ctx;
    try {
      const undo = entry.def.apply(ctx);
      if (typeof undo === "function") ctx.onDispose(undo);
      log.info("tweak " + id + " on");
    } catch (e) {
      entry.error = errorMessage(e);
      log.error("tweak " + id + " failed to apply:", e);
      deactivate(entry);
    }
  }

  function deactivate(entry: Entry): void {
    const ctx = entry.ctx;
    if (!ctx) return;
    entry.ctx = null;
    ctx.dispose();
    log.info("tweak " + entry.def.id + " off");
  }

  function enabled(entry: Entry): boolean {
    return config.tweakEnabled(entry.def.id, entry.def.default);
  }

  return {
    register: function (def) {
      if (entries.has(def.id)) throw new Error("tweak " + def.id + " registered twice");
      entries.set(def.id, { def: def, ctx: null, error: null });
    },
    applyEnabled: function () {
      entries.forEach(function (entry) {
        if (enabled(entry)) activate(entry);
      });
    },
    undoAll: function () {
      entries.forEach(deactivate);
    },
    api: {
      list: function () {
        const out: TweakInfo[] = [];
        entries.forEach(function (entry) {
          let status = "";
          try {
            status = entry.def.status ? String(entry.def.status()) : "";
          } catch (_) {
            status = "";
          }
          out.push({
            id: entry.def.id,
            name: entry.def.name,
            description: entry.def.description,
            default: entry.def.default,
            enabled: enabled(entry),
            active: !!entry.ctx,
            status: status,
            error: entry.error,
          });
        });
        return out;
      },
      setEnabled: function (id, on) {
        const entry = entries.get(id);
        if (!entry) {
          log.warn("unknown tweak " + id);
          return false;
        }
        config.setTweak(id, !!on);
        if (isSafeMode()) return true; // applied when safe mode is turned off
        if (on) activate(entry);
        else deactivate(entry);
        return true;
      },
    },
  };
}
