import { later } from "../util";
import { TARGET_DEADLINE_MS, type TweakDef, type TweakOption } from "./index";
import { isDiscordHost, parseUrl, watchXhr } from "./xhr";

/**
 * quietStartup: GET requests for promotions, Quests, shop marketing and
 * "What's new" are answered on the phone as a network failure, the same as
 * when the phone is offline (Discord handles that for all of them). Never a
 * made-up success: an empty body could have the wrong shape and break a screen.
 *
 * The list is fixed and exact (full paths, GET only, Discord's hosts only), so
 * messages, sign-in, the gateway, voice and media are never touched. The
 * endpoints come from Discord 357.17's own debug log on the user's phone.
 */

interface Rule {
  key: string;
  label: string;
  /** Exact API paths after /api/v<N>. */
  api?: RegExp;
  /** CDN path prefix on cdn.discordapp.com. */
  cdn?: RegExp;
}

const API = /^\/api(?:\/v\d+)?(\/[^?#]*)$/;

export const QUIET_RULES: Rule[] = [
  { key: "promotions", label: "Promotions", api: /^\/promotions\/?$/ },
  { key: "quests", label: "Quests", api: /^\/quests\/(?:@me|decision)\/?$/ },
  { key: "collectibles", label: "Shop marketing", api: /^\/users\/@me\/collectibles-marketing\/?$/ },
  { key: "accountLinking", label: "Account-linking campaigns", api: /^\/oauth2\/account-linking-campaigns(?:\/detectable-apps)?\/?$/ },
  { key: "virtualCurrency", label: "Orbs balance", api: /^\/users\/@me\/virtual-currency\/balance\/?$/ },
  { key: "changelog", label: "What's new (changelog)", cdn: /^\/changelogs\/[^?#]*$/ },
];

const CDN_HOSTS = ["cdn.discordapp.com", "cdn.discord.com"];

/** The rule a request falls under, or null. Only GET requests to Discord's own hosts ever match. */
export function quietRuleFor(method: string, url: unknown): Rule | null {
  if (String(method).toUpperCase() !== "GET") return null;
  const u = parseUrl(url);
  if (!u) return null;
  const path = u.path;
  if (u.host !== null && CDN_HOSTS.indexOf(u.host) !== -1) {
    for (let i = 0; i < QUIET_RULES.length; i++) {
      const cdn = QUIET_RULES[i].cdn;
      if (cdn && cdn.test(path)) return QUIET_RULES[i];
    }
    return null;
  }
  if (u.host !== null && !isDiscordHost(u.host)) return null;
  if (u.host !== null && /^(?:cdn|media|images|gateway[^.]*|latency|router)\./.test(u.host)) return null;
  const m = API.exec(path);
  if (!m) return null;
  for (let i = 0; i < QUIET_RULES.length; i++) {
    const api = QUIET_RULES[i].api;
    if (api && api.test(m[1])) return QUIET_RULES[i];
  }
  return null;
}

export function createQuietStartup(): TweakDef {
  const counts: Record<string, number> = {};
  let total = 0;
  const options: TweakOption[] = QUIET_RULES.map(function (r) { return { key: r.key, label: r.label, default: true }; });
  function skippedText(): string {
    return QUIET_RULES.filter(function (r) { return counts[r.key]; })
      .map(function (r) { return r.key + (counts[r.key] > 1 ? " ×" + counts[r.key] : ""); }).join(", ");
  }
  return {
    id: "quietStartup",
    name: "Quiet start-up",
    description: "Doesn't load promotions, Quests, shop marketing and \"What's new\". Those sections may show as empty or unavailable. Never touches messages, sign-in, voice or media.",
    default: false,
    group: "speed",
    targets: [{ name: "xhr", required: true }],
    options: options,
    status: function () {
      return total ? "Skipped " + total + " request" + (total === 1 ? "" : "s") + " this session (" + skippedText() + ")" : "";
    },
    apply: function (ctx) {
      watchXhr(ctx, "quietStartup", function (method, url) {
        const rule = quietRuleFor(method, url);
        if (!rule || !ctx.option(rule.key)) return null;
        return { kind: "fail", label: rule.key };
      }, function (claim) {
        counts[claim.label] = (counts[claim.label] || 0) + 1;
        total++;
        if (total === 1) ctx.log.info("quietStartup: skipped the first request (" + claim.label + "); later ones are counted");
      });
      ctx.onReady(function () {
        ctx.onDispose(later(ctx.guard(function () {
          ctx.log.info("quietStartup: skipped " + total + " request" + (total === 1 ? "" : "s") + " this start" + (total ? " (" + skippedText() + ")" : ""));
        }), TARGET_DEADLINE_MS));
      });
    },
  };
}
