import { hinted } from "../metro";
import { G } from "../env";
import type { TweakDef } from "./index";
import { isDiscordHost, parseUrl, watchXhr } from "./xhr";

/**
 * noTrack: drops Discord's analytics, metrics and telemetry on the phone.
 *
 * - Requests: analytics batches go to `/api/v<N>/science`, client metrics to
 *   `/api/v<N>/metrics` (and `/metrics/v2`), `/api/v<N>/track` is an older
 *   route and `/api/v<N>/beaker` a newer one. They are answered locally with an
 *   empty "204 No Content" (see xhr.ts). Answering (rather than failing)
 *   matters: some Discord code waits for a tracking call to finish, and a
 *   failure could make it retry.
 * - Discord's Flux handler for TRACK actions (AnalyticsActionHandlers.handleTrack)
 *   drops events before they are queued. A TRACK action may carry a `resolve`
 *   callback that Discord code awaits, so it is called (idea: Vencord's NoTrack).
 * - Discord's metrics collector (`increment`/`distribution` with a batch and a
 *   flush timer): no-op'd and its timer stopped (ideas: Vencord, Kettu). The
 *   timer stays stopped until Discord restarts, also if noTrack is switched off.
 * - `trackNetworkAction` (network_action_* events): no-op'd (idea: Valenced).
 */

const ANALYTICS_PATH = /^\/api(?:\/v\d+)?\/(?:science|metrics|track|beaker)(?:\/|$)/i;

/** True for Discord analytics endpoints, false for everything else. */
export function isAnalyticsUrl(url: unknown): boolean {
  const u = parseUrl(url);
  if (!u) return false;
  if (u.host !== null && !isDiscordHost(u.host)) return false;
  return ANALYTICS_PATH.test(u.path);
}

function isMetricsCollector(e: any): boolean {
  if (e == null || typeof e !== "object") return false;
  if (typeof e.increment !== "function" || typeof e.distribution !== "function") return false;
  return Array.isArray(e._metrics) || "_intervalId" in e;
}

export function createNoTrack(): TweakDef {
  let blockedCount = 0;
  let droppedEvents = 0;
  return {
    id: "noTrack",
    name: "Block tracking",
    description: "Drops Discord's analytics, metrics and telemetry on your phone (science, metrics, track, beaker).",
    default: true,
    group: "privacy",
    targets: [
      { name: "xhr", required: true },
      { name: "analyticsHandler" },
      { name: "metrics" },
      { name: "networkActions", optional: true },
    ],
    status: function () {
      const parts: string[] = [];
      if (droppedEvents) parts.push("dropped " + droppedEvents + " analytics event" + (droppedEvents === 1 ? "" : "s"));
      if (blockedCount) parts.push("blocked " + blockedCount + " request" + (blockedCount === 1 ? "" : "s"));
      if (!parts.length) return "";
      const text = parts.join(", ") + " this session";
      return text.charAt(0).toUpperCase() + text.slice(1);
    },
    apply: function (ctx) {
      watchXhr(ctx, "noTrack", function (_method, url) {
        return isAnalyticsUrl(url) ? { kind: "empty", label: "analytics" } : null;
      }, function (_claim, url) {
        blockedCount++;
        if (blockedCount === 1) ctx.log.info("noTrack: blocked the first analytics request; later ones are counted in Settings");
        ctx.log.debug("noTrack: blocked", url);
      });

      // Discord's own analytics: its Flux handler that turns TRACK actions into
      // queued events. Dropping them there stops most events before any request.
      ctx.waitForTarget("analyticsHandler", [{
        how: "AnalyticsActionHandlers.handleTrack",
        filter: hinted({ only: "object", needs: "AnalyticsActionHandlers" }, function (e) {
          return e.AnalyticsActionHandlers != null && typeof e.AnalyticsActionHandlers === "object" &&
            typeof e.AnalyticsActionHandlers.handleTrack === "function";
        }),
      }], function (mod: any) {
        ctx.patcher.instead(mod.AnalyticsActionHandlers, "handleTrack", function (args: any[]) {
          droppedEvents++;
          if (droppedEvents === 1) ctx.log.info("noTrack: dropping Discord's analytics events");
          // Code that awaits this event's resolve would otherwise wait forever.
          const action = args[0];
          if (action != null && typeof action === "object" && typeof action.resolve === "function") {
            try {
              action.resolve();
            } catch (e) {
              ctx.log.warn("noTrack: a TRACK action's resolve failed:", e);
            }
          }
          return undefined;
        });
        ctx.log.info("noTrack: Discord's analytics handler patched");
      });

      // The metrics collector at the source: no bookkeeping, no flush timer.
      ctx.waitForTarget("metrics", [{ how: "increment/distribution with a batch", filter: hinted({ only: "object", needs: "distribution" }, isMetricsCollector) }], function (m: any) {
        ctx.patcher.instead(m, "increment", function () { return undefined; });
        ctx.patcher.instead(m, "distribution", function () { return undefined; });
        const timer = m._intervalId;
        if (timer != null && typeof G.clearInterval === "function") {
          try {
            G.clearInterval(timer);
            m._intervalId = null;
            ctx.log.info("noTrack: stopped Discord's metrics timer");
          } catch (e) {
            ctx.log.warn("noTrack: could not stop Discord's metrics timer:", e);
          }
        }
      });

      ctx.waitForTarget("networkActions", [{
        how: "trackNetworkAction",
        filter: hinted({ only: "object", needs: "trackNetworkAction" }, function (e) { return typeof e.trackNetworkAction === "function"; }),
      }], function (m: any) {
        ctx.patcher.instead(m, "trackNetworkAction", function () { return undefined; });
      });
    },
  };
}
