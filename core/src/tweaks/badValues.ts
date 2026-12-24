import { hinted } from "../metro";
import type { Unpatch } from "../patcher";
import type { TweakContext, TweakDef } from "./index";

/**
 * badValues: Discord's native views crash the whole app on a few values that
 * JavaScript lets through, and plugins that change images and chat rows are
 * where those come from. While a plugin runs:
 *
 *  - an image source whose `uri` is a number gets it as text (FastImage);
 *  - NaN, infinite numbers and impossible colours are left out of a finished
 *    chat row (RowManager.generate, after every plugin's own patches), so
 *    Discord uses its default for them;
 *  - a message sent without options gets empty ones: Discord 357.17 reads
 *    options.nonce at once, and older plugins call sendMessage(channel,
 *    message), so what they send never left the phone.
 *
 * Ideas: Unbound's image-source and row-value guards (GPL-3.0); no code
 * copied. This one only removes what can't be right in any format, and does
 * nothing at all while no plugin runs, so Discord alone pays nothing for it.
 */

export interface BadValuesDeps {
  /** True while at least one plugin runs. */
  pluginsRun(): boolean;
  /** An after-hook that runs after everyone else's (patcher.ts). */
  afterLast(object: any, name: string, fn: (this: any, args: any[], result: any) => any): Unpatch;
}

/** Deep enough for a message's embeds and their fields; a row's text sits deeper and has no such values. */
const MAX_DEPTH = 5;
/** Objects looked at per row: a row that refers to itself, or a huge one, can't hold up the chat. */
const MAX_OBJECTS = 2000;
/** Different places logged per session. */
const MAX_LOGGED = 20;

const COLOR_KEY = /colou?r$/i;
const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;

function isBad(key: string, value: any): boolean {
  if (typeof value === "number") {
    // Most numbers end here: an int32 is fine as a size and as a colour.
    if ((value | 0) === value) return false;
    if (value - value !== 0) return true; // NaN, Infinity, -Infinity
    // Android's colours are 32-bit integers, written signed or unsigned.
    return (value % 1 !== 0 || value < -0x80000000 || value > 0xffffffff) && COLOR_KEY.test(key);
  }
  return typeof value === "string" && value.charAt(0) === "#" && COLOR_KEY.test(key) && !HEX.test(value);
}

/** Takes the bad values out of a chat row, in place; returns where they were ("message.embeds.*.width (NaN)"). */
export function cleanRow(row: any): string[] {
  const removed: string[] = [];
  const trail: string[] = []; // the keys that lead to the object being looked at
  let left = MAX_OBJECTS;
  const visit = function (o: any, depth: number): void {
    const list = Array.isArray(o);
    if (!list) {
      const p = Object.getPrototypeOf(o);
      if (p !== Object.prototype && p !== null) return; // a Record or another class of Discord's
    }
    if (left-- <= 0) return;
    const keys = Object.keys(o);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const value = o[key];
      if (value !== null && typeof value === "object") {
        if (depth >= MAX_DEPTH) continue;
        trail[depth] = list ? "*" : key;
        visit(value, depth + 1);
      } else if (isBad(key, value)) {
        // Not for a frozen object: these return false instead of throwing.
        const done = list ? Reflect.set(o, key, null) : Reflect.deleteProperty(o, key);
        if (done) removed.push(trail.slice(0, depth).concat(list ? "*" : key).join(".") + " (" + String(value) + ")");
      }
    }
  };
  if (row !== null && typeof row === "object") visit(row, 0);
  return removed;
}

function fixOne(source: any): any {
  if (source === null || typeof source !== "object" || typeof source.uri !== "number") return source;
  const copy = Object.assign({}, source);
  copy.uri = String(source.uri);
  return copy;
}

/** The same source when its uris are fine, otherwise a fixed copy. */
export function fixImageSource(source: any): any {
  if (!Array.isArray(source)) return fixOne(source);
  const fixed = source.map(fixOne);
  return fixed.some(function (s, i) { return s !== source[i]; }) ? fixed : source;
}

/** Where a React component's own function sits: in `type` (memo), in `render` (forwardRef), or in memo's forwardRef. */
function renderHolder(exports: any): { object: any; key: string } | null {
  const c = exports && exports.default != null ? exports.default : exports;
  if (c == null || (typeof c !== "object" && typeof c !== "function")) return null;
  if (typeof c.type === "function") return { object: c, key: "type" };
  if (typeof c.render === "function") return { object: c, key: "render" };
  if (c.type && typeof c.type.render === "function") return { object: c.type, key: "render" };
  return null;
}

export function createBadValues(deps: BadValuesDeps): TweakDef {
  let fixed = 0;
  const logged: Record<string, true> = Object.create(null);
  let loggedCount = 0;

  function note(ctx: TweakContext, where: string[]): void {
    fixed += where.length;
    const fresh = where.filter(function (w) {
      if (logged[w] || loggedCount >= MAX_LOGGED) return false;
      logged[w] = true;
      loggedCount++;
      return true;
    });
    if (fresh.length) ctx.log.warn("badValues: a plugin gave Discord a value it can't draw; fixed " + fresh.join(", "));
  }

  return {
    id: "badValues",
    name: "Catch bad values from plugins",
    description: "Some plugins give Discord a broken picture address, size or colour, and that can close the whole app. Fushicho fixes or leaves out those values first. Does nothing while no plugin runs.",
    default: true,
    group: "stability",
    targets: [{ name: "fastImage" }, { name: "rowManager" }, { name: "sendMessage" }],
    status: function () {
      return fixed ? "Fixed " + fixed + " value" + (fixed === 1 ? "" : "s") + " this session" : "";
    },
    apply: function (ctx) {
      ctx.waitForTarget("fastImage", [{
        how: "path components_native/common/FastImage.tsx",
        path: "components_native/common/FastImage.tsx",
        check: function (e) { return renderHolder(e) !== null; },
        pick: renderHolder,
      }], function (h) {
        ctx.patcher.before(h.object, h.key, function (args) {
          const props = args[0];
          if (!props || props.source === null || typeof props.source !== "object" || !deps.pluginsRun()) return;
          const source = fixImageSource(props.source);
          if (source === props.source) return;
          note(ctx, ["an image's uri (a number)"]);
          return [Object.assign({}, props, { source: source })].concat(args.slice(1));
        });
      });
      ctx.waitForTarget("sendMessage", [{
        how: "props sendMessage, receiveMessage",
        filter: hinted({ only: "object", needs: "receiveMessage" }, function (e) { return typeof e.sendMessage === "function" && typeof e.receiveMessage === "function"; }),
      }], function (m) {
        const complete = function (args: any[]): any[] {
          if (args[3] != null || !deps.pluginsRun()) return args;
          const out = args.slice();
          while (out.length < 3) out.push(undefined);
          out[3] = {};
          return out;
        };
        // Before the plugins' own hooks, which read the options too, and after them: one of those may
        // pass on a message without any.
        ctx.patcher.before(m, "sendMessage", complete);
        ctx.patcher.instead(m, "sendMessage", function (args, original) { return original(complete(args)); });
      });
      ctx.waitForTarget("rowManager", [{
        how: "RowManager.prototype.generate",
        filter: hinted({ only: "function" }, function (e) { return e.name === "RowManager" && !!e.prototype && typeof e.prototype.generate === "function"; }),
      }], function (RowManager) {
        ctx.onDispose(deps.afterLast(RowManager.prototype, "generate", function (_args, row) {
          if (!deps.pluginsRun()) return;
          const removed = cleanRow(row);
          if (removed.length) note(ctx, removed);
        }));
      });
    },
  };
}
