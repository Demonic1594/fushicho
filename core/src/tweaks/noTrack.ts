import { G } from "../env";
import { later } from "../util";
import type { TweakDef } from "./index";

/**
 * noTrack: drops Discord's analytics requests on the device.
 *
 * Discord's clients send analytics batches to `/api/v<N>/science`, and client
 * metrics to `/api/v<N>/metrics` (and `/metrics/v2`); `/api/v<N>/track` is an
 * older tracking route. React Native's `fetch` (whatwg-fetch) and Discord's
 * HTTP client both go through React Native's XMLHttpRequest, so we patch its
 * prototype: `open` remembers whether the URL is an analytics URL, and `send`
 * answers such a request locally with an empty "204 No Content" instead of
 * sending it. Answering (rather than failing) matters: some Discord code
 * waits for a tracking call to finish, and a failure could make it retry.
 * Every other request is untouched.
 */

const DISCORD_HOSTS = ["discord.com", "discordapp.com"];
const ANALYTICS_PATH = /^\/api(?:\/v\d+)?\/(?:science|metrics|track)(?:\/|$)/i;
const URL_PARTS = /^(?:([a-z][a-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)/i;

function isDiscordHost(host: string): boolean {
  for (let i = 0; i < DISCORD_HOSTS.length; i++) {
    const h = DISCORD_HOSTS[i];
    if (host === h) return true;
    if (host.length > h.length && host.slice(-(h.length + 1)) === "." + h) return true;
  }
  return false;
}

/** True for Discord analytics endpoints, false for everything else. */
export function isAnalyticsUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  const m = URL_PARTS.exec(url.trim());
  if (!m) return false;
  const scheme = m[1];
  const authority = m[2];
  const path = m[3] || "";
  if (authority !== undefined) {
    if (scheme && !/^https?$/i.test(scheme)) return false;
    let host = authority.replace(/^.*@/, "").replace(/:\d*$/, "").toLowerCase();
    if (host.slice(-1) === ".") host = host.slice(0, -1);
    if (!isDiscordHost(host)) return false;
  } else if (scheme) {
    return false; // "data:", "blob:", "file:"... never analytics
  } else if (path.charAt(0) !== "/") {
    return false;
  }
  return ANALYTICS_PATH.test(path);
}

function looksLikeXhrClass(e: any): boolean {
  if (typeof e !== "function") return false;
  const p = e.prototype;
  return !!p && typeof p.open === "function" && typeof p.send === "function" &&
    typeof p.setRequestHeader === "function" && typeof p.getAllResponseHeaders === "function";
}

let fakeRequestId = -1;

// Completes a request we did not send, as an empty 204 response.
function answerLocally(xhr: any, url: string, log: { warn: (...a: unknown[]) => void }): void {
  later(function () {
    try {
      if (xhr._aborted) return;
      if (typeof xhr.__didReceiveResponse === "function" && typeof xhr.__didCompleteResponse === "function") {
        // React Native's own completion path (Libraries/Network/XMLHttpRequest):
        // it fires readystatechange, load and loadend like a real response.
        const id = fakeRequestId--;
        xhr._requestId = id;
        xhr.__didReceiveResponse(id, 204, {}, url);
        xhr.__didCompleteResponse(id, "", false);
        return;
      }
      if (typeof xhr.setReadyState === "function") {
        xhr.status = 204;
        xhr.setReadyState(4);
        return;
      }
      Object.defineProperty(xhr, "status", { value: 204, configurable: true });
      Object.defineProperty(xhr, "readyState", { value: 4, configurable: true });
      ["onreadystatechange", "onload", "onloadend"].forEach(function (k) {
        if (typeof xhr[k] === "function") xhr[k]({ type: k.slice(2), target: xhr });
      });
    } catch (e) {
      log.warn("noTrack: could not complete a blocked request:", e);
    }
  }, 0);
}

export function createNoTrack(): TweakDef {
  let blockedCount = 0;
  let droppedEvents = 0;
  return {
    id: "noTrack",
    name: "Block tracking",
    description: "Drops Discord's analytics requests (science, metrics, track) on your phone.",
    default: true,
    status: function () {
      const parts: string[] = [];
      if (droppedEvents) parts.push("dropped " + droppedEvents + " analytics event" + (droppedEvents === 1 ? "" : "s"));
      if (blockedCount) parts.push("blocked " + blockedCount + " request" + (blockedCount === 1 ? "" : "s"));
      if (!parts.length) return "";
      const text = parts.join(", ") + " this session";
      return text.charAt(0).toUpperCase() + text.slice(1);
    },
    apply: function (ctx) {
      const pending = new WeakMap<object, string>();
      const patched: object[] = [];

      function patchClass(cls: any) {
        if (!looksLikeXhrClass(cls)) return;
        const proto = cls.prototype;
        if (patched.indexOf(proto) !== -1) return;
        patched.push(proto);
        ctx.patcher.after(proto, "open", function (this: any, args: any[]) {
          if (isAnalyticsUrl(args[1])) pending.set(this, String(args[1]));
          else pending.delete(this);
        });
        ctx.patcher.instead(proto, "send", function (this: any, args: any[], original: (a: any[]) => any) {
          const url = pending.get(this);
          if (url === undefined) return original(args);
          pending.delete(this);
          blockedCount++;
          if (blockedCount === 1) ctx.log.info("noTrack: blocked the first analytics request; later ones are counted in Settings");
          ctx.log.debug("noTrack: blocked", url);
          answerLocally(this, url, ctx.log);
          return undefined;
        });
        ctx.log.debug("noTrack: watching XMLHttpRequest");
      }

      // Discord's own analytics: its Flux handler that turns TRACK actions into
      // queued events. Dropping them there stops most events before any request
      // is made (the same idea Kettu and Revenge's no-track plugins use).
      ctx.waitFor(function (e: any) {
        return e != null && typeof e === "object" && e.AnalyticsActionHandlers != null &&
          typeof e.AnalyticsActionHandlers === "object" && typeof e.AnalyticsActionHandlers.handleTrack === "function";
      }, function (mod: any) {
        ctx.patcher.instead(mod.AnalyticsActionHandlers, "handleTrack", function () {
          droppedEvents++;
          if (droppedEvents === 1) ctx.log.info("noTrack: dropping Discord's analytics events");
          return undefined;
        });
        ctx.log.info("noTrack: Discord's analytics handler patched");
      });

      // React Native's XMLHttpRequest module(s), as Discord loads them...
      ctx.onEach(looksLikeXhrClass, patchClass);
      // ...and whatever ends up as the global (covers a bundle that ran before us).
      let disposed = false;
      ctx.onDispose(function () { disposed = true; });
      ctx.onReady(function () {
        if (disposed) return;
        let cls: unknown;
        try {
          cls = G.XMLHttpRequest;
        } catch (_) {
          cls = undefined;
        }
        patchClass(cls);
      });
    },
  };
}
