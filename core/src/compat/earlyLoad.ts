import type { Logger } from "../logger";
import { hinted, type Metro } from "../metro";
import type { Patcher } from "../patcher";

/**
 * Vendetta-format plugins' finders load modules Discord hasn't needed yet
 * (eager.ts). A few libraries in Discord's bundle change something for
 * everyone while they load, which Discord alone never notices as it loads
 * only what it uses:
 *
 *  - moment: each language file calls `moment.defineLocale`, which also makes
 *    it the language of all times. The one loaded last would win, so Discord's
 *    times turn up in another language. While a finder loads modules, the
 *    language stays what it was.
 *  - React Native's registry of native views throws when a name is registered
 *    twice, and several libraries bring the same view. The second module would
 *    fail, also when it is the one a Discord screen needs later. A name that
 *    is taken now keeps its first entry instead.
 *
 * (The third, a second copy of React's renderer, is never loaded: eager.ts.)
 *
 * That these matter is known from Kettu and Revenge (ideas only); how the
 * libraries behave is from their own source. Set up when the first Vendetta
 * plugin starts, so Discord alone pays nothing for it.
 */
export function guardEarlyLoads(deps: { metro: Metro; patcher: Patcher; log: Logger; loading(): boolean }): void {
  const f = deps.metro.filters;
  deps.metro.waitFor(hinted({ only: "function", needs: "isMoment" }, function (m) { return typeof m.isMoment === "function" && typeof m.defineLocale === "function" && typeof m.locale === "function"; }), function (moment) {
    deps.patcher.instead(moment, "defineLocale", function (args, original) {
      if (!deps.loading()) return original(args);
      const before = moment.locale();
      const locale = original(args);
      if (moment.locale() !== before) moment.locale(before);
      return locale;
    });
  });
  deps.metro.waitFor(f.byProps("customBubblingEventTypes", "customDirectEventTypes", "register", "get"), function (registry) {
    const taken = new Set<unknown>();
    deps.patcher.instead(registry, "register", function (args, original) {
      try {
        return original(args);
      } catch (e) {
        if (typeof args[0] !== "string" || typeof args[1] !== "function") throw e; // not a second one: a mistake
        if (!taken.has(args[0])) deps.log.info("vendetta: the native view " + args[0] + " is registered twice by modules in this Discord; the first one stays");
        taken.add(args[0]);
        return args[0];
      }
    });
  });
}
