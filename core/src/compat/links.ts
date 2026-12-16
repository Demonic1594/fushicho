import type { Logger } from "../logger";
import type { Metro } from "../metro";
import type { Eager } from "./eager";

/**
 * `vendetta.metro.common.url`: opening links the way Discord does.
 *
 * Discord's own link handler (the module with `openURL` and `openDeeplink`)
 * is looked up under several shapes, since newer Discord builds renamed it.
 * Whatever is found, Discord message and channel links (discord.com,
 * discordapp.com, ptb. and canary. `/channels/<guild or @me>/<channel>[/<message>]`)
 * open inside Discord first with its navigation functions (open the
 * channel, then jump to the message), then through Discord's content-link
 * handler, then Discord's own handler; other links go to Discord's handler,
 * or to React Native's Linking (a browser or another app) when there is none.
 * Every Discord link opened is logged with what was tried.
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

const CONTENT_LINKING_PATH = "modules/links/native/handleContentLinking.tsx";

function errorText(e: unknown): string {
  try {
    return e && typeof e === "object" && "message" in (e as any) ? String((e as any).message) : String(e);
  } catch (_) {
    return "?";
  }
}

/** A link for the log: no user name or password, query or fragment (they can carry tokens). */
function shorten(u: string): string {
  const cut = u.search(/[?#]/);
  const s = (cut === -1 ? u : u.slice(0, cut)).replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/@]*@/, "$1");
  return s.length > 120 ? s.slice(0, 117) + "..." : s;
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



  /**
   * A module with these props: first among the modules Discord already
   * loaded (no forced loading while the user waits on a tap), then through
   * the Vendetta finders.
   */
  function look(props: string[]): any {
    try {
      const m = deps.metro.find(deps.metro.filters.byProps.apply(null, props));
      if (m != null) return m;
    } catch (_) {
      /* try the finders */
    }
    try {
      return eager.find(f.byProps.apply(null, props));
    } catch (_) {
      return undefined;
    }
  }

  /** Discord's own "open this content link" function (modules/links/native/handleContentLinking.tsx), if it loaded. */
  function contentLinking(): ((...a: any[]) => any) | null {
    let m: any;
    try {
      m = deps.metro.findByPath(CONTENT_LINKING_PATH);
    } catch (_) {
      m = undefined;
    }
    if (typeof m === "function") return m;
    if (m != null && typeof m.default === "function") return m.default;
    return null;
  }

  /**
   * Opens a channel, then the message, inside Discord; false if no
   * navigation function was there. Every attempt is logged: a link that
   * "does nothing" on a phone is otherwise impossible to tell apart.
   */
  function navigate(link: ChannelLink): boolean {
    const guild = link.guildId;
    const tried: string[] = [];
    let opened = false;
    const router = look(["transitionToGuild"]);
    const pathRouter = look(["transitionTo", "transitionToGuild"]) || look(["transitionTo"]) || router;
    const viaGuild = function (): boolean {
      const t = fn(router, "transitionToGuild");
      if (!t) return false;
      t.call(router, guild, link.channelId);
      return true;
    };
    const viaPath = function (): boolean {
      const t = fn(pathRouter, "transitionTo");
      if (!t) return false;
      // The channel's path: the message is opened with jumpToMessage below when there is one.
      t.call(pathRouter, "/channels/" + guild + "/" + link.channelId);
      return true;
    };
    const order: Array<[string, () => boolean]> = guild === "@me"
      ? [["transitionTo(path)", viaPath], ["transitionToGuild(guild, channel)", viaGuild]]
      : [["transitionToGuild(guild, channel)", viaGuild], ["transitionTo(path)", viaPath]];
    for (let i = 0; i < order.length && !opened; i++) {
      try {
        if (order[i][1]()) {
          opened = true;
          tried.push(order[i][0] + " ok");
        } else {
          tried.push(order[i][0] + " not found");
        }
      } catch (e) {
        tried.push(order[i][0] + " threw " + errorText(e));
      }
    }
    if (link.messageId) {
      const jumper = look(["jumpToMessage"]);
      const t = fn(jumper, "jumpToMessage");
      if (!t) {
        tried.push("jumpToMessage not found");
      } else {
        try {
          t.call(jumper, { channelId: link.channelId, messageId: link.messageId, flash: true, jumpType: "ANIMATED" });
          opened = true;
          tried.push("jumpToMessage ok");
        } catch (e) {
          tried.push("jumpToMessage threw " + errorText(e));
        }
      }
    }
    log.info("vendetta: link " + link.path + ": " + tried.join(", "));
    return opened;
  }

  /** Discord's function `f` (or React Native's Linking when there is none), called with `args`; never throws. */
  function viaReal(name: string, f: ((...a: any[]) => any) | null, u: string, args: IArguments | any[]): any {
    if (f) {
      try {
        log.info("vendetta: link " + shorten(u) + ": handing to Discord's " + name);
        return f.apply(real, args as any);
      } catch (e) {
        log.warn("vendetta: Discord's " + name + " failed for " + shorten(u) + ":", e);
      }
    }
    return external(u);
  }

  /**
   * Discord channel and message links open inside Discord first: a patched
   * Discord can't claim discord.com links from Android (its signature no
   * longer matches the site's app-link record), so handing them to Android
   * opens the browser. Then Discord's content-link handler, then Discord's
   * own function `f` (named `name`), then Android.
   */
  function open(u: unknown, name: string, f: ((...a: any[]) => any) | null, args: IArguments | any[]): any {
    const s = typeof u === "string" ? u : String(u);
    const link = parseChannelLink(s);
    if (!link) return viaReal(name, f, s, args);
    if (navigate(link)) return Promise.resolve(true);
    const handle = contentLinking();
    if (handle) {
      try {
        handle(s);
        log.info("vendetta: link " + link.path + ": handed to Discord's content-link handler");
        return Promise.resolve(true);
      } catch (e) {
        log.warn("vendetta: Discord's content-link handler failed for " + link.path + ":", e);
      }
    }
    return viaReal(name, f, s, args);
  }

  function external(u: string): any {
    const L = Linking();
    if (!L) {
      log.warn("vendetta: no way to open " + shorten(u) + " (React Native's Linking wasn't found)");
      return Promise.resolve(false);
    }
    log.info("vendetta: link " + shorten(u) + ": handing to Android");
    return L.openURL(u);
  }

  /** Fushicho's own functions, for when Discord's handler isn't found. */
  function makeFallback(): any {
    const openDeeplink = function (u: unknown) { return open(u, "openDeeplink", null, arguments); };
    const openURL = function (u: unknown) { return open(u, "openURL", null, arguments); };
    return Object.freeze({
      openURL: openURL,
      openDeeplink: openDeeplink,
      openDeepLink: openDeeplink,
      handleSupportedURL: openURL,
      handleMessageLinking: openURL,
      fushichoFallback: true,
    });
  }

  /**
   * A view of Discord's handler whose openURL and openDeeplink (and the other
   * names plugins call) open Discord links inside Discord first.
   *
   * Reading one of those gives a router over the function Discord's module
   * holds there now (or over the function it named otherwise). A plugin that
   * patches it through the view writes Discord's module, so Discord's own
   * calls see the patch; the patch's original is that router, which calls
   * the function that was there before the patch, never the patch again.
   * Reading it back gives the patch itself, and writing a router back
   * (unpatch) puts Discord's function back. The view's target is an empty
   * object, so a frozen module breaks no Proxy rule.
   */
  function makeView(): any {
    const target = real;
    const deeplinkName = firstFn(target, DEEPLINK_NAMES);
    const urlName = firstFn(target, URL_NAMES);
    const routers = new WeakMap<object, any>(); // Discord's function -> its router
    const behind = new WeakMap<object, any>(); // router -> Discord's function
    const written = new WeakMap<object, true>(); // functions a plugin wrote through the view
    let noneRouter: any = null; // for a name with no function of Discord's: Android
    function routerFor(name: string, f: any): any {
      if (typeof f !== "function") {
        if (!noneRouter) noneRouter = function (u: unknown) { return open(u, name, null, arguments); };
        return noneRouter;
      }
      let r = routers.get(f);
      if (!r) {
        r = function (u: unknown) { return open(u, name, f, arguments); };
        routers.set(f, r);
        behind.set(r, f);
      }
      return r;
    }
    // The name of Discord's function a property of the view stands for; null for one it passes through.
    function standsFor(p: PropertyKey): string | null {
      if (p === "openDeeplink" || p === "openDeepLink") return fn(target, p) ? p : deeplinkName || p;
      // No openURL of Discord's: a router with no function behind it sends other links to Android.
      if (p === "openURL") return fn(target, p) ? p : urlName || p;
      if (p === "handleSupportedURL" || p === "handleMessageLinking") return fn(target, p) ? null : urlName || "openURL";
      return null;
    }
    function read(p: PropertyKey): any {
      const name = standsFor(p);
      if (name === null) return Reflect.get(target, p);
      let cur: any;
      try {
        cur = target[p as any];
      } catch (_) {
        cur = undefined;
      }
      if (typeof cur === "function" && (written.has(cur) || behind.has(cur))) return cur;
      const f = typeof cur === "function" ? cur : name !== p ? fn(target, name) : null;
      return routerFor(typeof cur === "function" ? String(p) : name, f);
    }
    function incoming(p: PropertyKey, v: any): any {
      if (typeof v !== "function" || standsFor(p) === null) return v;
      const f = behind.get(v);
      if (f) return f;
      if (v !== noneRouter) written.set(v, true);
      return v;
    }
    return new Proxy({}, {
      get: function (_t, p) { return read(p); },
      set: function (_t, p, v) { return Reflect.set(target, p, incoming(p, v)); },
      has: function (_t, p) { return Reflect.has(target, p) || standsFor(p) !== null; },
      // Names the view adds (openDeeplink over a handleDeepLink, say) aren't own keys: a patch
      // on one is written to Discord's module and its unpatch deletes it again.
      ownKeys: function () { return Reflect.ownKeys(target); },
      getOwnPropertyDescriptor: function (_t, p) {
        const d = Reflect.getOwnPropertyDescriptor(target, p);
        if (!d) return undefined;
        const isData = "value" in d;
        return {
          value: standsFor(p) !== null ? read(p) : isData ? d.value : Reflect.get(target, p),
          writable: isData ? !!d.writable : typeof d.set === "function",
          enumerable: !!d.enumerable,
          configurable: true,
        };
      },
      defineProperty: function (_t, p, d) {
        const copy: any = {};
        Object.keys(d).forEach(function (k) { copy[k] = (d as any)[k]; });
        if ("value" in copy) copy.value = incoming(p, copy.value);
        return Reflect.defineProperty(target, p, copy);
      },
      deleteProperty: function (_t, p) { return Reflect.deleteProperty(target, p); },
      getPrototypeOf: function () { return Reflect.getPrototypeOf(target); },
    });
  }

  /** Discord's handler, with openURL and openDeeplink opening Discord links inside Discord; a fallback when it isn't found. */
  function url(): any {
    if (real === undefined || real === null) {
      // Not found yet: Discord's handler may load later, so look again next time.
      real = findReal();
      if (!real) {
        if (!fallback) fallback = makeFallback();
        return fallback;
      }
    }
    if (!adapted) adapted = makeView();
    return adapted;
  }

  return { url: url, parseChannelLink: parseChannelLink, navigate: navigate };
}
