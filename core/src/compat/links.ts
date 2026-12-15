import type { Logger } from "../logger";
import type { Metro } from "../metro";
import type { Eager } from "./eager";

/**
 * `vendetta.metro.common.url`: opening links the way Discord does.
 *
 * Discord's own link handler (the module with `openURL` and `openDeeplink`)
 * is looked up under several shapes, since newer Discord builds renamed it.
 * When none is found, Fushicho's own fallback opens Discord message and
 * channel links (discord.com, discordapp.com, ptb. and canary.
 * `/channels/<guild or @me>/<channel>[/<message>]`) inside Discord with its
 * navigation functions; only other links go to React Native's Linking, which
 * hands them to Android (a browser or another app).
 */

export interface ChannelLink {
  guildId: string; // a guild id, or "@me"
  channelId: string;
  messageId: string | null;
  path: string;
}

const CHANNEL_LINK = /^(?:https?:\/\/)?(?:(?:www|ptb|canary)\.)?discord(?:app)?\.com\/channels\/(@me|\d{1,25})\/(\d{1,25})(?:\/(\d{1,25}))?\/?(?:[?#].*)?$/i;

/** The parts of a Discord channel or message link, or null for any other link. */
export function parseChannelLink(url: unknown): ChannelLink | null {
  if (typeof url !== "string") return null;
  const m = CHANNEL_LINK.exec(url.trim());
  if (!m) return null;
  const guildId = m[1].toLowerCase() === "@me" ? "@me" : m[1];
  const messageId = m[3] || null;
  return {
    guildId: guildId,
    channelId: m[2],
    messageId: messageId,
    path: "/channels/" + guildId + "/" + m[2] + (messageId ? "/" + messageId : ""),
  };
}

/** Names Discord's link handler has used, or might use, for "open this link inside Discord". */
const DEEPLINK_NAMES = ["openDeeplink", "openDeepLink", "handleDeepLink", "handleDeeplink", "handleURL", "handleUrl", "handleSupportedURL", "openURLInApp"];
const URL_NAMES = ["openURL", "openUrl", "openURLExternally", "openExternalURL"];

function fn(m: any, name: string): ((...a: any[]) => any) | null {
  try {
    return m != null && typeof m[name] === "function" ? m[name] : null;
  } catch (_) {
    return null;
  }
}

function firstFn(m: any, names: string[]): string | null {
  for (let i = 0; i < names.length; i++) if (fn(m, names[i])) return names[i];
  return null;
}

function keysOf(m: any): string {
  try {
    return Object.keys(m).slice(0, 25).join(", ");
  } catch (_) {
    return "?";
  }
}

export interface LinksDeps {
  eager: Eager;
  metro: Metro;
  log: Logger;
  ReactNative(): any;
}

export function createLinks(deps: LinksDeps) {
  const eager = deps.eager;
  const f = eager.filters;
  const log = deps.log;
  let real: any = undefined; // Discord's handler once found
  let adapted: any = null;
  let fallback: any = null;
  let missingLogged = false;
  const navUsed: Record<string, true> = Object.create(null);

  /** Discord's link handler, by shape (first match wins); null if none. */
  function findReal(): any {
    const shapes: Array<[string, () => any]> = [
      ["props openURL+openDeeplink", function () { return eager.find(f.byProps("openURL", "openDeeplink")); }],
      ["props openDeeplink", function () { return eager.find(f.byProps("openDeeplink")); }],
      ["props openDeepLink", function () { return eager.find(f.byProps("openDeepLink")); }],
      ["props handleDeepLink", function () { return eager.find(f.byProps("handleDeepLink")); }],
      ["props handleDeeplink", function () { return eager.find(f.byProps("handleDeeplink")); }],
      ["props handleSupportedURL", function () { return eager.find(f.byProps("handleSupportedURL")); }],
    ];
    for (let i = 0; i < shapes.length; i++) {
      let m: any;
      try {
        m = shapes[i][1]();
      } catch (_) {
        m = undefined;
      }
      if (m != null && firstFn(m, DEEPLINK_NAMES)) {
        log.info("vendetta: common.url uses Discord's link handler (" + shapes[i][0] + "; " + keysOf(m) + ")");
        return m;
      }
    }
    // A module at a source path that names linking or deep links.
    let paths: string[] = [];
    try {
      paths = deps.metro.pathsMatching(function (p) { return /^modules\//.test(p) && /linking|deeplink|deep_link/i.test(p); });
    } catch (_) {
      paths = [];
    }
    const seen: string[] = [];
    for (let i = 0; i < paths.length; i++) {
      const m = deps.metro.findByPath(paths[i]);
      const cand = [m, m && m.default].filter(function (x) { return x != null && (typeof x === "object" || typeof x === "function"); });
      for (let j = 0; j < cand.length; j++) {
        if (firstFn(cand[j], DEEPLINK_NAMES)) {
          log.info("vendetta: common.url uses Discord's link handler at " + paths[i] + " (" + keysOf(cand[j]) + ")");
          return cand[j];
        }
      }
      seen.push(paths[i] + " {" + (m != null ? keysOf(m) : "no exports") + "}");
    }
    if (missingLogged) return null;
    missingLogged = true;
    log.warn("vendetta: Discord's link handler was not found (tried openURL/openDeeplink, handleDeepLink and similar" +
      (seen.length ? "; modules at linking paths: " + seen.slice(0, 8).join("; ") : "; no module path names linking") +
      "). Discord links from plugins open inside Discord through Fushicho's fallback; other links go to Android.");
    return null;
  }

  function Linking(): any {
    const RN = deps.ReactNative();
    const L = RN && RN.Linking;
    return L && typeof L.openURL === "function" ? L : null;
  }

  function external(u: string): any {
    const L = Linking();
    if (!L) {
      log.warn("vendetta: no way to open " + u + " (React Native's Linking wasn't found)");
      return Promise.resolve(false);
    }
    return L.openURL(u);
  }

  function used(what: string, link: ChannelLink): void {
    if (navUsed[what]) return;
    navUsed[what] = true;
    log.info("vendetta: opened a Discord link inside Discord with " + what + " (" + link.path + ")");
  }

  /** Opens a channel or message inside Discord; false if no navigation function worked. */
  function navigate(link: ChannelLink): boolean {
    const guild = link.guildId;
    const router = eager.find(f.byProps("transitionToGuild"));
    const routerWithPath = eager.find(f.byProps("transitionTo", "transitionToGuild")) || router;
    const tries: Array<[string, () => boolean]> = [];
    const viaGuild: [string, () => boolean] = ["transitionToGuild(guild, channel, message)", function () {
      const t = fn(router, "transitionToGuild");
      if (!t) return false;
      t.call(router, guild, link.channelId, link.messageId || undefined);
      return true;
    }];
    const viaPath: [string, () => boolean] = ["transitionTo(path)", function () {
      const t = fn(routerWithPath, "transitionTo");
      if (!t) return false;
      t.call(routerWithPath, link.path);
      return true;
    }];
    // A guild link: transitionToGuild(guild, channel) is the call plugins use on mobile.
    if (guild === "@me") tries.push(viaPath, viaGuild);
    else tries.push(viaGuild, viaPath);
    if (link.messageId) {
      tries.push(["jumpToMessage({ channelId, messageId })", function () {
        const m = eager.find(f.byProps("jumpToMessage"));
        const t = fn(m, "jumpToMessage");
        if (!t) return false;
        t.call(m, { channelId: link.channelId, messageId: link.messageId, flash: true });
        return true;
      }]);
    }
    for (let i = 0; i < tries.length; i++) {
      try {
        if (tries[i][1]()) {
          used(tries[i][0], link);
          return true;
        }
      } catch (e) {
        log.warn("vendetta: " + tries[i][0] + " failed for " + link.path + ":", e);
      }
    }
    log.warn("vendetta: no navigation function found to open " + link.path + " inside Discord (looked for transitionToGuild, transitionTo, jumpToMessage)");
    return false;
  }

  function open(u: unknown): any {
    const s = typeof u === "string" ? u : String(u);
    const link = parseChannelLink(s);
    if (link && navigate(link)) return Promise.resolve(true);
    return external(s);
  }

  function makeFallback(): any {
    if (fallback) return fallback;
    fallback = Object.freeze({
      openURL: open,
      openDeeplink: open,
      openDeepLink: open,
      handleSupportedURL: open,
      fushichoFallback: true,
    });
    return fallback;
  }

  /** Discord's handler (with openURL and openDeeplink where it named them otherwise), else the fallback. */
  function url(): any {
    if (real === undefined || real === null) {
      // Not found yet: Discord's handler may load later, so look again next time.
      real = findReal();
      if (!real) return makeFallback();
    }
    if (fn(real, "openURL") && fn(real, "openDeeplink")) return real;
    if (adapted) return adapted;
    const target = real;
    const deeplink = firstFn(target, DEEPLINK_NAMES)!;
    const urlName = firstFn(target, URL_NAMES);
    const openDeeplink = function (u: unknown) {
      try {
        return target[deeplink].apply(target, arguments);
      } catch (e) {
        log.warn("vendetta: Discord's " + deeplink + " failed; using Fushicho's fallback:", e);
        return open(u);
      }
    };
    const openURL = urlName ? function () { return target[urlName].apply(target, arguments); } : open;
    adapted = new Proxy(target, {
      get: function (t, p) {
        if (p === "openDeeplink") return openDeeplink;
        if (p === "openURL") return openURL;
        return Reflect.get(t, p);
      },
    });
    return adapted;
  }

  return { url: url, parseChannelLink: parseChannelLink, navigate: navigate };
}
