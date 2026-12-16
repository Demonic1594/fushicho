import { G } from "../env";
import type { Logger } from "../logger";
import { errorMessage, later } from "../util";
import type { TweakDef } from "./index";

/**
 * rejections: logs unhandled promise rejections (log only; changes nothing in Discord).
 *
 * Hermes runs promises itself and, in a release build like Discord's, drops a
 * rejection nobody handles without a word. React Native turns Hermes'
 * rejection tracker on only in development builds. This tweak turns it on
 * (`HermesInternal.enablePromiseRejectionTracker`) before Discord's bundle
 * runs, so an async error in a plugin, the core or Discord shows in core.log.
 *
 * - Each rejection is logged once, with its stack. When a frame of the stack
 *   is in a plugin file (`plugins/<file>.js`), the line names that plugin.
 * - The same rejection again (same source, same first line) is not logged in
 *   full again: a short line counts the repeats at 2, 10, 100, 1000...
 * - A source (a plugin, or "other code") with FLOOD_LIMIT rejections within
 *   FLOOD_WINDOW_MS is logged once as flooding; its later rejections are only
 *   counted (the Tweaks page shows the counts).
 * - Hermes may call back later when a reported rejection does get handled:
 *   that gets one short line too.
 *
 * Fails safe: without the hook (another engine, or a Promise that isn't
 * Hermes' own) the tweak reports the tracker as not found, in one line.
 * Only one tracker can be on at a time: when something later turns on its
 * own (Discord's Sentry would, unless the sentryOff tweak stopped it), this
 * tweak says so once and leaves it alone.
 *
 * Ideas from Revenge Next's and Valenced's promise rejection logging and
 * Unbound's rejection floods (GPL-3.0, behaviour only).
 */

export const FLOOD_LIMIT = 20;
export const FLOOD_WINDOW_MS = 10000;
/** After this long from ready, check once more whether another tracker took over. */
export const TAKEOVER_CHECK_MS = 30000;
const MAX_SIGNATURES = 200;
/** Ids kept to match a later "handled after all"; past this many the oldest are forgotten. */
const MAX_REPORTED = 1000;

export interface RejectionSource {
  /** The plugin's name for the log, or null when no frame is in a plugin file. */
  plugin: string | null;
  /** The plugin file (`hello.js`), or null. */
  file: string | null;
}

export interface RejectionLogDeps {
  log: Logger;
  now?(): number;
  /** Finds the plugin a stack points to (see pluginFromStack). */
  sourceOf(stack: string): RejectionSource;
}

export interface RejectionStats {
  logged: number;
  repeats: number;
  suppressed: number;
  handledLater: number;
  flooding: string[];
}

function textOf(value: unknown): { first: string; stack: string } {
  let stack = "";
  let first = "";
  try {
    if (value !== null && typeof value === "object" && typeof (value as any).stack === "string") stack = (value as any).stack;
  } catch (_) {
    stack = "";
  }
  try {
    const v: any = value;
    first = v !== null && typeof v === "object" && typeof v.message === "string"
      ? (typeof v.name === "string" && v.name ? v.name + ": " : "") + v.message
      : errorMessage(value);
  } catch (_) {
    first = "[unreadable]";
  }
  const nl = first.indexOf("\n");
  if (nl !== -1) first = first.slice(0, nl);
  if (first.length > 300) first = first.slice(0, 300) + "…";
  return { first: first, stack: stack };
}

function isRepeatShown(n: number): boolean {
  // 2, 10, 100, 1000, ...
  if (n === 2) return true;
  while (n >= 10 && n % 10 === 0) n = n / 10;
  return n === 1;
}

/**
 * The bookkeeping and the log lines, without the engine: `unhandled(id, value)`
 * and `handled(id)` are what Hermes' tracker calls.
 */
export function createRejectionLog(deps: RejectionLogDeps) {
  const log = deps.log;
  const now = deps.now || function () { return Date.now(); };
  let reported: Record<string, true> = {};
  let reportedCount = 0;
  const signatures: Record<string, number> = {};
  let signatureCount = 0;
  const times: Record<string, number[]> = {};
  const flooding: Record<string, number> = {};
  const stats: RejectionStats = { logged: 0, repeats: 0, suppressed: 0, handledLater: 0, flooding: [] };

  function label(src: RejectionSource): string {
    if (!src.plugin) return "";
    return " in plugin " + src.plugin + (src.file && src.file !== src.plugin ? " (" + src.file + ")" : "");
  }

  function unhandled(id: unknown, value: unknown): void {
    const key = String(id);
    if (reported[key]) return; // once each
    if (reportedCount >= MAX_REPORTED) {
      // A long flood would otherwise keep every id for the whole session.
      reported = {};
      reportedCount = 0;
    }
    reported[key] = true;
    reportedCount++;
    const t = textOf(value);
    let src: RejectionSource;
    try {
      src = deps.sourceOf(t.stack);
    } catch (_) {
      src = { plugin: null, file: null };
    }
    const who = src.plugin || "";
    const at = now();

    if (flooding[who] !== undefined) {
      flooding[who]++;
      stats.suppressed++;
      return;
    }
    const recent = (times[who] || []).filter(function (x) { return at - x < FLOOD_WINDOW_MS; });
    recent.push(at);
    times[who] = recent;
    if (recent.length >= FLOOD_LIMIT) {
      flooding[who] = 0;
      delete times[who];
      stats.flooding.push(who || "other code");
      stats.suppressed++;
      log.warn((src.plugin ? "plugin " + src.plugin + (src.file && src.file !== src.plugin ? " (" + src.file + ")" : "") : "code outside plugins") +
        " is flooding unhandled promise rejections (" + FLOOD_LIMIT + " within " + FLOOD_WINDOW_MS / 1000 +
        " s); its further rejections are only counted. Latest: " + t.first);
      return;
    }

    const sig = who + "\u0000" + t.first;
    const seen = signatures[sig];
    if (seen !== undefined) {
      signatures[sig] = seen + 1;
      stats.repeats++;
      if (isRepeatShown(seen + 1)) log.warn("unhandled promise rejection" + label(src) + " again (" + (seen + 1) + " times so far): " + t.first);
      return;
    }
    if (signatureCount < MAX_SIGNATURES) {
      signatures[sig] = 1;
      signatureCount++;
    }
    stats.logged++;
    // An error is logged by its own text (its stack starts with its first line), also one from another realm.
    const shown: unknown = t.stack ? (t.stack.indexOf(t.first) !== -1 ? t.stack : t.first + "\n" + t.stack) : value === undefined ? "undefined" : value;
    log.warn("unhandled promise rejection" + label(src) + ":", shown);
  }

  function handled(id: unknown): void {
    const key = String(id);
    if (!reported[key]) return;
    stats.handledLater++;
    log.info("promise rejection " + key + " was handled after all");
  }

  return {
    unhandled: unhandled,
    handled: handled,
    stats: function (): RejectionStats {
      return { logged: stats.logged, repeats: stats.repeats, suppressed: stats.suppressed, handledLater: stats.handledLater, flooding: stats.flooding.slice() };
    },
  };
}

const FRAME_FILE_RE = /[\/\\]plugins[\/\\]([A-Za-z0-9._-]+\.js)(?=[:)\s]|$)/;

/**
 * The plugin file a stack points to: the first frame whose file is in a
 * `plugins/` folder (the loader runs each plugin file by its path, so Hermes
 * names it in the frame), named through `nameOf(file)`. Discord's own frames
 * are in its bundle, the core's in fushicho.js.
 */
export function pluginFromStack(stack: string, nameOf: (file: string) => string | null): RejectionSource {
  if (typeof stack !== "string" || !stack) return { plugin: null, file: null };
  const lines = stack.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = FRAME_FILE_RE.exec(lines[i]);
    if (!m) continue;
    const file = m[1];
    let name: string | null = null;
    try {
      name = nameOf(file);
    } catch (_) {
      name = null;
    }
    return { plugin: name || file, file: file };
  }
  return { plugin: null, file: null };
}

/** Plugin ids a file name may stand for: `hello.js` -> hello; `vd-<slug>.js` -> vd.<slug> (compat/install.ts). */
export function idsForFile(file: string): string[] {
  const base = file.replace(/\.js$/, "");
  const out = [base];
  if (base.indexOf("vd-") === 0) out.unshift("vd." + base.slice(3));
  return out;
}

export interface RejectionsDeps {
  /** The registered plugins, to name a plugin file. */
  plugins(): Array<{ id: string; name: string }>;
}

interface Tracker {
  enable(options: any): void;
}

function hermesTracker(): { tracker: Tracker | null; why: string } {
  let h: any;
  try {
    h = (G as any).HermesInternal;
  } catch (_) {
    h = undefined;
  }
  if (h == null || typeof h !== "object") return { tracker: null, why: "this engine has no HermesInternal" };
  let enable: unknown;
  let hasPromise: unknown;
  try {
    enable = h.enablePromiseRejectionTracker;
    hasPromise = h.hasPromise;
  } catch (_) {
    return { tracker: null, why: "HermesInternal can't be read" };
  }
  if (typeof enable !== "function") return { tracker: null, why: "HermesInternal.enablePromiseRejectionTracker is missing" };
  let own = true;
  try {
    own = typeof hasPromise !== "function" || hasPromise.call(h) === true;
  } catch (_) {
    own = true;
  }
  if (!own) return { tracker: null, why: "promises don't come from Hermes here, so its tracker would see none" };
  return { tracker: { enable: function (options) { (enable as Function).call(h, options); } }, why: "" };
}

/** Promise's own function-valued properties (the tracker sets its hooks there; names depend on the Hermes build). */
function promiseHooks(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  try {
    const P: any = (G as any).Promise;
    if (typeof P !== "function") return out;
    const names = Object.getOwnPropertyNames(P);
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      if (n === "prototype" || n === "length" || n === "name" || n === "caller" || n === "arguments") continue;
      try {
        out[n] = P[n];
      } catch (_) {
        /* unreadable: skip */
      }
    }
  } catch (_) {
    /* no hooks known */
  }
  return out;
}

export function createRejections(deps: RejectionsDeps): TweakDef {
  let current: ReturnType<typeof createRejectionLog> | null = null;
  // The Promise properties Hermes' tracker set when this tweak first turned it on.
  let hookNames: string[] = [];

  function nameOf(file: string): string | null {
    const ids = idsForFile(file);
    let list: Array<{ id: string; name: string }> = [];
    try {
      list = deps.plugins();
    } catch (_) {
      list = [];
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = 0; j < list.length; j++) if (list[j].id === ids[i]) return list[j].name || list[j].id;
    }
    return null;
  }

  return {
    id: "rejections",
    name: "Log unhandled promise rejections",
    description: "Writes async errors nobody handled to Fushicho's log, with the plugin they came from when its file is in the error's stack. Log only: nothing in Discord changes.",
    default: true,
    group: "stability",
    targets: [{ name: "rejection tracker", required: true }],
    status: function () {
      if (!current) return "";
      const s = current.stats();
      const parts: string[] = [s.logged + " logged"];
      if (s.repeats) parts.push(s.repeats + " repeats");
      if (s.suppressed) parts.push(s.suppressed + " only counted");
      if (s.flooding.length) parts.push("flooding: " + s.flooding.join(", "));
      return parts.join(", ");
    },
    apply: function (ctx) {
      const found = hermesTracker();
      if (!found.tracker) {
        ctx.missing("rejection tracker", found.why + "; unhandled promise rejections are not logged");
        return;
      }
      // Turned on again (Settings) while another tracker holds the hooks (Discord's Sentry took
      // over earlier): turning Hermes' tracker on again would replace that one.
      const held = promiseHooks();
      if (hookNames.some(function (k) { return typeof held[k] === "function"; })) {
        ctx.missing("rejection tracker", "another promise rejection tracker is on (Discord's error reporting, unless the sentryOff tweak stops it), and Fushicho leaves it alone; unhandled promise rejections are not logged");
        return;
      }
      const rlog = createRejectionLog({
        log: ctx.log,
        sourceOf: function (stack) { return pluginFromStack(stack, nameOf); },
      });
      let on = true;
      const before = promiseHooks();
      try {
        found.tracker.enable({
          allRejections: true,
          onUnhandled: function (id: unknown, value: unknown) {
            if (!on) return;
            try {
              rlog.unhandled(id, value);
            } catch (_) {
              /* the tracker must never throw into Hermes' promise code */
            }
          },
          onHandled: function (id: unknown) {
            if (!on) return;
            try {
              rlog.handled(id);
            } catch (_) {
              /* as above */
            }
          },
        });
      } catch (e) {
        ctx.missing("rejection tracker", "turning it on failed: " + errorMessage(e));
        return;
      }
      current = rlog;
      // The hooks the tracker set on Promise: what changed by turning it on.
      const after = promiseHooks();
      const ours: Record<string, unknown> = {};
      let hookCount = 0;
      Object.keys(after).forEach(function (k) {
        if (after[k] !== before[k] && typeof after[k] === "function") {
          ours[k] = after[k];
          hookCount++;
        }
      });
      if (hookCount) hookNames = Object.keys(ours);
      ctx.found("rejection tracker", "Hermes' enablePromiseRejectionTracker" + (hookCount ? "" : ", hooks not visible"));

      let takeoverLogged = false;
      function replaced(): boolean {
        const now = promiseHooks();
        return Object.keys(ours).some(function (k) { return now[k] !== ours[k]; });
      }
      function checkTakeover(): void {
        if (!on || takeoverLogged || !hookCount || !replaced()) return;
        takeoverLogged = true;
        ctx.partly("Another promise rejection tracker replaced Fushicho's (Discord's error reporting, unless the sentryOff tweak stops it); rejections after that aren't logged");
      }
      ctx.onReady(function () {
        checkTakeover();
        const cancel = later(ctx.guard(checkTakeover), TAKEOVER_CHECK_MS);
        ctx.onDispose(cancel);
      });

      return function () {
        on = false;
        if (current === rlog) current = null;
        // Turn Hermes' tracking off again (its hooks back to what they were),
        // unless another tracker took over: that one stays.
        if (!hookCount || replaced()) return;
        try {
          const P: any = (G as any).Promise;
          Object.keys(ours).forEach(function (k) { P[k] = before[k] === undefined ? null : before[k]; });
        } catch (_) {
          /* the handlers above are off either way */
        }
      };
    },
  };
}
