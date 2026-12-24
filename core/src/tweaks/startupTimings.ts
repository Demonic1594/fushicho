import { hinted, type MetroStats } from "../metro";
import { later } from "../util";
import { TARGET_DEADLINE_MS, type TweakDef } from "./index";

/**
 * startupTimings: one log line per start with how long Discord took to start,
 * and how much of that was Fushicho's own work (its callback after each of
 * Discord's module inits: filters and module callbacks). Log only.
 *
 * Phases: the loader's start in Discord's process (when the loader says),
 * the core running, the bundle's first module definition, its main module
 * having run, Discord ready, and the first CONNECTION_OPEN dispatch (through
 * Discord's Flux dispatcher, when found). Startup varies by hundreds of ms
 * between runs: compare several starts, never one.
 */

export interface TimingSources {
  loaderStartedAt: number | null;
  coreStartedAt: number;
  readyAt(): number | null;
  stats(): MetroStats;
}

function isDispatcher(e: any): boolean {
  return e != null && typeof e === "object" && typeof e.dispatch === "function" && typeof e.subscribe === "function" &&
    typeof e.unsubscribe === "function" && (typeof e.register === "function" || "_actionHandlers" in e || "_subscriptions" in e);
}

export function formatTimings(src: TimingSources, connectionOpenAt: number | null): string {
  const base = src.loaderStartedAt !== null ? src.loaderStartedAt : src.coreStartedAt;
  const s = src.stats();
  const parts: string[] = [];
  const at = function (label: string, t: number | null) {
    if (t !== null) parts.push(label + " +" + Math.max(0, Math.round(t - base)) + " ms");
  };
  at("loader", src.loaderStartedAt);
  at("core", src.coreStartedAt);
  at("bundle", s.firstDefineAt);
  at("main ran", s.firstRequireDoneAt);
  at("ready", src.readyAt());
  if (connectionOpenAt !== null) at("CONNECTION_OPEN", connectionOpenAt);
  else parts.push("CONNECTION_OPEN not seen");
  return "startupTimings: " + parts.join(", ") + "; Fushicho module work " + s.ms + " ms over " + s.modules + " modules (" + s.filterCalls + " filter calls)";
}

export function createStartupTimings(src: TimingSources): TweakDef {
  let line = "";
  let logged = false;
  let connectionOpenAt: number | null = null;
  return {
    id: "startupTimings",
    name: "Log start-up timings",
    description: "Writes how long Discord took to start, and how much of that was Fushicho, to the log. Compare a few starts: single runs vary a lot.",
    default: true,
    group: "speed",
    targets: [{ name: "moduleTimings", required: true }, { name: "dispatcher" }, { name: "AppStartPerformance", optional: true }],
    status: function () {
      const s = src.stats();
      const ready = src.readyAt();
      const base = src.loaderStartedAt !== null ? src.loaderStartedAt : src.coreStartedAt;
      if (ready === null) return "";
      return "Ready " + Math.round(ready - base) + " ms after " + (src.loaderStartedAt !== null ? "the loader started" : "the core ran") +
        (connectionOpenAt !== null ? ", connected after " + Math.round(connectionOpenAt - base) + " ms" : "") +
        " · Fushicho's own work " + s.ms + " ms";
    },
    apply: function (ctx) {
      function report(): void {
        if (logged) return;
        logged = true;
        line = formatTimings(src, connectionOpenAt);
        ctx.log.info(line);
      }

      ctx.found("moduleTimings", "Fushicho's module wrapper");

      ctx.waitForTarget("dispatcher", [{ how: "Flux dispatcher (dispatch, subscribe)", filter: hinted({ only: "object", needs: "dispatch" }, isDispatcher) }], function (d: any) {
        if (connectionOpenAt !== null) return;
        const onOpen = ctx.guard(function () {
          if (connectionOpenAt === null) connectionOpenAt = Date.now();
          stop();
          report();
        });
        let subscribed = true;
        const stop = function () {
          if (!subscribed) return;
          subscribed = false;
          try {
            d.unsubscribe("CONNECTION_OPEN", onOpen);
          } catch (_) {
            /* already gone */
          }
        };
        d.subscribe("CONNECTION_OPEN", onOpen);
        ctx.onDispose(stop);
      });

      ctx.waitForTarget("AppStartPerformance", [{
        how: "props mark, markAndLog",
        filter: hinted({ only: "object", needs: "markAndLog" }, function (e) { return typeof e.mark === "function" && typeof e.markAndLog === "function"; }),
      }], function (m: any) {
        // A mark in Discord's own timing log (its debug log export), to show where Fushicho sits.
        // mark(emoji, log): Discord's start-up report reads every mark's text and throws on one without.
        try {
          m.mark("🔥", "Fushicho core loaded");
        } catch (e) {
          ctx.log.info("startupTimings: Discord's AppStartPerformance.mark failed:", e);
        }
      });

      // Without CONNECTION_OPEN (offline start, or no dispatcher) the line still comes, later.
      ctx.onReady(function () {
        ctx.onDispose(later(ctx.guard(report), TARGET_DEADLINE_MS));
      });
    },
  };
}

