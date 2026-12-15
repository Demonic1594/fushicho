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
 */

function fn(e: any, k: string): boolean {
  return e != null && (typeof e === "object" || typeof e === "function") && typeof e[k] === "function";
}

function isSentryUtils(e: any): boolean {
  return fn(e, "profiledRootComponent") && fn(e, "addBreadcrumb");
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
        { how: "props initSentry", filter: function (e: any) { return fn(e, "initSentry"); } },
        { how: "path modules/errors/native/SentryInitUtils.tsx", path: "modules/errors/native/SentryInitUtils.tsx", check: function (e: any) { return fn(e, "initSentry"); } },
      ], function (m: any) {
        ctx.patcher.instead(m, "initSentry", function () {
          ctx.log.info("sentryOff: Discord's initSentry skipped");
          return undefined;
        });
      });

      ctx.waitForTarget("sentryUtils", [
        { how: "props profiledRootComponent, addBreadcrumb", filter: isSentryUtils },
        { how: "path utils/SentryUtils.native.tsx", path: "utils/SentryUtils.native.tsx", check: isSentryUtils },
      ], function (m: any) {
        ctx.patcher.instead(m, "profiledRootComponent", function (args: any[], original: (a: any[]) => any) {
          const c = args[0];
          // Never hand Discord something it can't render.
          if (typeof c === "function" || (c != null && typeof c === "object")) return c;
          return original(args);
        });
        ctx.patcher.instead(m, "addBreadcrumb", function () {
          breadcrumbs++;
          return undefined;
        });
        ["setTags", "setUser"].forEach(function (k) {
          if (fn(m, k)) ctx.patcher.instead(m, k, function () { return undefined; });
        });
      });

      const quiet = new WeakSet<object>();
      function quietIntegration(integration: any): void {
        if (!fn(integration, "registerNavigationContainer") || quiet.has(integration)) return;
        quiet.add(integration);
        ctx.patcher.instead(integration, "registerNavigationContainer", function () { return undefined; });
      }
      ctx.waitForTarget("navigation", [
        { how: "props getReactNavigationIntegration", filter: isNavigationModule },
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
        { how: "props submitLiveCrashReport", filter: function (e: any) { return fn(e, "submitLiveCrashReport"); } },
      ], function (m: any) {
        ctx.patcher.instead(m, "submitLiveCrashReport", function () { return undefined; });
      });
    },
  };
}
