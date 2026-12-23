import { hinted } from "../metro";
import { G } from "../env";
import { later } from "../util";
import type { TweakContext } from "./index";

/**
 * Shared request blocking for noTrack and quietStartup.
 *
 * React Native's `fetch` (whatwg-fetch) and Discord's HTTP client both go
 * through React Native's XMLHttpRequest, so a tweak patches its prototype:
 * `open` asks the tweak's `decide(method, url)`, and `send` answers a request
 * the tweak claimed locally instead of sending it. Each tweak patches with its
 * own scope (the patcher stacks hooks), so each has its own switch.
 */

const DISCORD_HOSTS = ["discord.com", "discordapp.com"];
const URL_PARTS = /^(?:([a-z][a-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)/i;

export function isDiscordHost(host: string): boolean {
  for (let i = 0; i < DISCORD_HOSTS.length; i++) {
    const h = DISCORD_HOSTS[i];
    if (host === h) return true;
    if (host.length > h.length && host.slice(-(h.length + 1)) === "." + h) return true;
  }
  return false;
}

export interface ParsedUrl {
  /** Lower-case host without port or user info; null for a path-only URL (Discord's API base). */
  host: string | null;
  path: string;
}

/** Splits an http(s) URL or an absolute path; null for anything else ("data:", "file:", relative). */
export function parseUrl(url: unknown): ParsedUrl | null {
  if (typeof url !== "string") return null;
  const m = URL_PARTS.exec(url.trim());
  if (!m) return null;
  const scheme = m[1];
  const authority = m[2];
  const path = m[3] || "";
  if (authority !== undefined) {
    if (scheme && !/^https?$/i.test(scheme)) return null;
    let host = authority.replace(/^.*@/, "").replace(/:\d*$/, "").toLowerCase();
    if (host.slice(-1) === ".") host = host.slice(0, -1);
    return { host: host, path: path };
  }
  if (scheme || path.charAt(0) !== "/") return null;
  return { host: null, path: path };
}

export function looksLikeXhrClass(e: any): boolean {
  if (typeof e !== "function") return false;
  const p = e.prototype;
  return !!p && typeof p.open === "function" && typeof p.send === "function" &&
    typeof p.setRequestHeader === "function" && typeof p.getAllResponseHeaders === "function";
}

/**
 * [looksLikeXhrClass] as a search over the modules Discord loads. It is asked about every function
 * they export, and reading `prototype` makes Hermes create that object, so something cheap comes
 * first: React Native's class has the standard's constants and its name.
 */
const xhrClasses = hinted({ only: "function" }, function (e) {
  return (e.DONE === 4 || e.name === "XMLHttpRequest") && looksLikeXhrClass(e);
});

let fakeRequestId = -1;

/**
 * Completes a request we did not send: "empty" as an empty 204 response,
 * "fail" as a network failure (what Discord sees when the phone is offline).
 */
export function answerLocally(xhr: any, url: string, kind: "empty" | "fail", log: { warn: (...a: unknown[]) => void }): void {
  later(function () {
    try {
      if (xhr._aborted) return;
      const fail = kind === "fail";
      if (typeof xhr.__didReceiveResponse === "function" && typeof xhr.__didCompleteResponse === "function") {
        // React Native's own completion path (Libraries/Network/XMLHttpRequest):
        // it fires readystatechange, load (or error) and loadend like a real response.
        const id = fakeRequestId--;
        xhr._requestId = id;
        if (fail) {
          xhr.__didCompleteResponse(id, "Network request failed", false);
        } else {
          xhr.__didReceiveResponse(id, 204, {}, url);
          xhr.__didCompleteResponse(id, "", false);
        }
        return;
      }
      if (typeof xhr.setReadyState === "function") {
        xhr.status = fail ? 0 : 204;
        if (fail) xhr._hasError = true;
        xhr.setReadyState(4);
        return;
      }
      Object.defineProperty(xhr, "status", { value: fail ? 0 : 204, configurable: true });
      Object.defineProperty(xhr, "readyState", { value: 4, configurable: true });
      ["onreadystatechange", fail ? "onerror" : "onload", "onloadend"].forEach(function (k) {
        if (typeof xhr[k] === "function") xhr[k]({ type: k.slice(2), target: xhr });
      });
    } catch (e) {
      log.warn("could not complete a request answered on the phone:", e);
    }
  }, 0);
}

export interface XhrClaim {
  kind: "empty" | "fail";
  /** A short name for counting ("science", "promotions"). */
  label: string;
}

/**
 * Patches every XMLHttpRequest class Discord loads (and the global one at
 * ready) for this tweak. Reports the target "xhr" as found once a class is
 * patched. `onClaimed` runs for each request answered locally.
 */
export function watchXhr(
  ctx: TweakContext,
  tag: string,
  decide: (method: string, url: string) => XhrClaim | null,
  onClaimed: (claim: XhrClaim, url: string) => void,
): void {
  const pending = new WeakMap<object, { claim: XhrClaim; url: string }>();
  const patched: object[] = [];

  function patchClass(cls: any, how: string) {
    if (!looksLikeXhrClass(cls)) return;
    const proto = cls.prototype;
    if (patched.indexOf(proto) !== -1) return;
    patched.push(proto);
    ctx.patcher.after(proto, "open", function (this: any, args: any[]) {
      const url = args[1];
      const claim = typeof url === "string" ? decide(String(args[0] || "GET").toUpperCase(), url) : null;
      if (claim) pending.set(this, { claim: claim, url: url });
      else pending.delete(this);
    });
    ctx.patcher.instead(proto, "send", function (this: any, args: any[], original: (a: any[]) => any) {
      const p = pending.get(this);
      if (p === undefined) return original(args);
      pending.delete(this);
      onClaimed(p.claim, p.url);
      answerLocally(this, p.url, p.claim.kind, ctx.log);
      return undefined;
    });
    ctx.found("xhr", how);
    ctx.log.debug(tag + ": watching XMLHttpRequest");
  }

  // React Native's XMLHttpRequest module(s), as Discord loads them...
  ctx.onEach(xhrClasses, function (cls: any) { patchClass(cls, "React Native's XMLHttpRequest module"); });
  // ...and whatever ends up as the global (covers a bundle that ran before us).
  ctx.onReady(function () {
    let cls: unknown;
    try {
      cls = G.XMLHttpRequest;
    } catch (_) {
      cls = undefined;
    }
    patchClass(cls, "global XMLHttpRequest");
  });
}
