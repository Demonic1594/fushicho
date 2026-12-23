import { hinted } from "../metro";
import type { TweakDef } from "./index";

/**
 * sentryOff: turns off Sentry inside Discord's JavaScript.
 *
 * Targets (ideas: Valenced's no-track, Kettu's notrack; no code copied):
 * - `initSentry` (Discord's SentryInitUtils): no-op, so the JS SDK, and the
 *   native SDK it would start, never start. Matters only before Discord calls it.
 * - Discord's Sentry utils (`profiledRootComponent`, `addBreadcrumb`, `setTags`,
 *   `setUser`): the root component is returned unwrapped (no React Profiler
 *   around the app), the others do nothing (no breadcrumb per event).
 * - The React Navigation integration: its `registerNavigationContainer` does
 *   nothing (no navigation spans).
 * - `submitLiveCrashReport`, if there is one: no-op.
 *
 * When the module at `utils/SentryUtils.native.tsx` has another shape but
 * still exports Sentry helpers by their usual names (`addBreadcrumb`,
 * `captureException`, `setTag`, `setUser`, ...; directly or on its default
 * export), those helpers do nothing; its keys are logged either way. Without
 * any such helper, sentryUtils counts as missing.
 */

function fn(e: any, k: string): boolean {
  return e != null && (typeof e === "object" || typeof e === "function") && typeof e[k] === "function";
}

function isSentryUtils(e: any): boolean {
  return fn(e, "profiledRootComponent") && fn(e, "addBreadcrumb");
}

/** Sentry helpers that may be turned into no-ops wherever Discord's utils module has them. */
export const SENTRY_HELPERS = [
  "addBreadcrumb", "captureException", "captureMessage", "captureEvent",
  "setTag", "setTags", "setUser", "setExtra", "setExtras", "setContext",
];

/** The objects of a module (its exports, then an object or function default export) that have Sentry helpers. */
function helperHolders(e: any): any[] {
  const out: any[] = [];
  const has = function (o: any) { return SENTRY_HELPERS.some(function (k) { return fn(o, k); }) || fn(o, "profiledRootComponent"); };
  if (has(e)) out.push(e);
  let d: any;
  try {
    d = e != null ? e.default : undefined;
  } catch (_) {
    d = undefined;
  }
  if (d !== e && has(d)) out.push(d);
  return out;
}

function hasSentryHelpers(e: any): boolean {
  return helperHolders(e).length > 0;
}

function isNavigationModule(e: any): boolean {
  return fn(e, "getReactNavigationIntegration") && "reactNavigationIntegration" in e;
}

export function createSentryOff(): TweakDef {
  let breadcrumbs = 0;
  return {
    id: "sentryOff",
    name: "Turn off Sentry in Discord's JavaScript",
    description: "No breadcrumbs, no performance profiler around the app, no error uploads from Discord's JavaScript. Takes full effect after a restart.",
    default: true,
    group: "privacy",
    lastsUntilRestart: "Sentry stays off until Discord restarts",
    targets: [
      { name: "initSentry" },
      { name: "sentryUtils" },
      { name: "navigation" },
      { name: "liveCrashReport", optional: true },
    ],
    status: function () {
      return breadcrumbs ? "Skipped " + breadcrumbs + " breadcrumb" + (breadcrumbs === 1 ? "" : "s") + " this session" : "";
    },
    apply: function (ctx) {
      if (!ctx.atStart) ctx.partly("Switched on after Discord started, so Sentry had already started: restart Discord for the full effect");

      ctx.waitForTarget("initSentry", [
        { how: "props initSentry", filter: hinted({ needs: "initSentry" }, function (e) { return fn(e, "initSentry"); }) },
        { how: "path modules/errors/native/SentryInitUtils.tsx", path: "modules/errors/native/SentryInitUtils.tsx", check: function (e: any) { return fn(e, "initSentry"); } },
      ], function (m: any) {
        ctx.patcher.instead(m, "initSentry", function () {
          ctx.log.info("sentryOff: Discord's initSentry skipped");
          return undefined;
        });
      });

      function unwrapRoot(m: any): void {
        ctx.patcher.instead(m, "profiledRootComponent", function (args: any[], original: (a: any[]) => any) {
          const c = args[0];
          // Never hand Discord something it can't render.
          if (typeof c === "function" || (c != null && typeof c === "object")) return c;
          return original(args);
        });
      }
      function skipBreadcrumb(): undefined {
        breadcrumbs++;
        return undefined;
      }
      function quietUtils(m: any): void {
        unwrapRoot(m);
        ctx.patcher.instead(m, "addBreadcrumb", skipBreadcrumb);
      }

      ctx.waitForTarget("sentryUtils", [
        { how: "props profiledRootComponent, addBreadcrumb", filter: hinted({ needs: "profiledRootComponent" }, isSentryUtils) },
        { how: "path utils/SentryUtils.native.tsx", path: "utils/SentryUtils.native.tsx", check: isSentryUtils, otherShape: hasSentryHelpers },
      ], function (m: any) {
        if (isSentryUtils(m)) {
          quietUtils(m);
          ["setTags", "setUser"].forEach(function (k) {
            if (fn(m, k)) ctx.patcher.instead(m, k, function () { return undefined; });
          });
          return;
        }
        // Another shape: turn off each helper it has, one by one.
        const done: string[] = [];
        helperHolders(m).forEach(function (o) {
          const where = o === m ? "" : "default.";
          ["profiledRootComponent"].concat(SENTRY_HELPERS).forEach(function (k) {
            if (!fn(o, k)) return;
            try {
              if (k === "profiledRootComponent") unwrapRoot(o);
              else if (k === "addBreadcrumb") ctx.patcher.instead(o, k, skipBreadcrumb);
              else ctx.patcher.instead(o, k, function () { return undefined; });
              done.push(where + k);
            } catch (e) {
              ctx.log.warn("sentryOff: could not turn off " + where + k + ":", e);
            }
          });
        });
        if (!done.length) throw new Error("none of its Sentry helpers could be patched");
        ctx.log.info("sentryOff: Discord's Sentry utils have another shape; turned off " + done.join(", "));
      });

      const quiet = new WeakSet<object>();
      function quietIntegration(integration: any): void {
        if (!fn(integration, "registerNavigationContainer") || quiet.has(integration)) return;
        quiet.add(integration);
        ctx.patcher.instead(integration, "registerNavigationContainer", function () { return undefined; });
      }
      ctx.waitForTarget("navigation", [
        { how: "props getReactNavigationIntegration", filter: hinted({ needs: "getReactNavigationIntegration" }, isNavigationModule) },
      ], function (m: any) {
        ctx.patcher.after(m, "getReactNavigationIntegration", function (_args: any[], result: any) {
          quietIntegration(result);
        });
        try {
          quietIntegration(m.reactNavigationIntegration);
        } catch (_) {
          /* not an object */
        }
      });

      ctx.waitForTarget("liveCrashReport", [
        { how: "props submitLiveCrashReport", filter: hinted({ needs: "submitLiveCrashReport" }, function (e) { return fn(e, "submitLiveCrashReport"); }) },
      ], function (m: any) {
        ctx.patcher.instead(m, "submitLiveCrashReport", function () { return undefined; });
      });
    },
  };
}
