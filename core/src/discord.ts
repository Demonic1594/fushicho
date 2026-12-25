import { createCommands } from "./compat/commands";
import { utf8Length } from "./compat/sha256";
import { G } from "./env";
import type { Logger } from "./logger";
import { clock, type Metro } from "./metro";
import type { Patcher, Unpatch } from "./patcher";
import type { Scope } from "./scope";
import type { Kit } from "./ui/kit";
import { type Cancel, errorMessage, later } from "./util";

/**
 * `api.discord`: what most plugins need from Discord, in one place, so a
 * plugin is a few lines and a change in Discord is fixed once, here.
 *
 *   onSend(fn)          before a message is sent; may change or hold it
 *   onEdit(fn)          before an edit is sent
 *   onReply(fn)         before the reply bar opens
 *   onUpload(fn)        before a file is uploaded
 *   onTap(what, fn)     when a link, picture, code or reply in the chat is tapped
 *   onRow(fn)           after Discord built a message's chat row
 *   beforeRow(fn)       before it does
 *   addMessageAction()  a row in a message's long-press menu
 *   addCommand()        a slash command
 *   on(type, fn)        a Flux event
 *   intercept(types,fn) before a Flux event is handled; false drops it
 *   dropMessages(test)  messages Discord shouldn't get to see
 *   redraw()            draws a message's row again
 *   later(), every()    timers that end with the plugin
 *   hold(), replace()   any other Discord function, by names, store or file
 *
 * plus lookups (stores, users, channels) and actions (send, copy, confirm…).
 *
 * Everything goes through the plugin's scope: it waits for the Discord module
 * when that isn't loaded yet, and is undone when the plugin stops. The object
 * is only made when a plugin reads `api.discord`, and a Discord part is only
 * looked for when the plugin uses it.
 *
 * A hook that fails never costs the user a message: the message goes out as
 * it was. Where each Discord part was seen is in docs/plugin-library.md. NOT
 * YET VERIFIED ON A DEVICE by this project.
 */

export interface DiscordDeps {
  metro: Metro;
  /** For patches all plugins share; never undone. */
  scope: Scope;
  log: Logger;
  /** True until the plugins that are on were started: no chat is on screen before that. */
  isStarting(): boolean;
  toast(text: string): void;
  getKit(): Kit | null;
}

type Fn = (...args: any[]) => any;
type Verdict = undefined | false | "taken" | string[];
/**
 * A message on its way through the onSend hooks: its text before any of them
 * changed it. `part`: one of several sent in place of one; when it isn't sent,
 * `back` is the text to return, and whether nothing of it went out.
 */
interface Outgoing { typed: string; part: boolean; back: { text: string; whole: boolean } | null }

const MESSAGE_ROW = 1;
const REPLY = 19; // a message's type
// What Discord's chat does with a row it drew before (ChatManager.determineChangeType).
const ROW_UNCHANGED = 0;
const ROW_UPDATED = 2;
const REDRAWS_REMEMBERED = 2000;
const CHAT_REDRAW_DELAY_MS = 150;
/** The least time between two redraws of the whole chat for changes a plugin may be making by itself. */
const CHAT_REDRAW_REST_MS = 2000;
const RELOAD_LIMIT = 50; // messages, as many as Discord loads for a channel
const SPOILER_FLAG = 8; // in an attachment's flags
const SHEET_KEY = "MessageLongPressActionSheet";
// Android opens the message menu itself, without openLazy (seen on Discord 350).
const SHEET_PATH = "modules/messages/native/long_press/LongPressMessageActionSheet.tsx";
// The chat's list, and what it calls when something in it is tapped.
const CHAT_PATH = "modules/messages/native/MessagesRenderer.tsx";
const TAPS: Record<string, string> = { link: "onTapLink", image: "onTapImage", code: "onTapInlineCode", reply: "onTapMessageReply" };
const MAX_CHAT_DEPTH = 6;
const GROUP_KEY = "fushicho-actions";
const MAX_SHEET_DEPTH = 12;
const MAX_TREE_NODES = 4000;
const FETCH_LIMIT = 512 * 1024;
const FETCH_TIMEOUT_MS = 15000;
// Discord sends a message that starts with this without a notification.
const SILENT = "@silent ";
const DISCORD_EPOCH = 1420070400000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const OPTION_TYPES: Record<string, number> = { text: 3, number: 4, switch: 5, user: 6, channel: 7, role: 8 };

function isElement(v: any): boolean {
  return v !== null && typeof v === "object" && v.type !== undefined && v.props !== undefined;
}

function nameOfType(t: any): string {
  if (typeof t === "function") return t.displayName || t.name || "";
  return t !== null && typeof t === "object" ? nameOfType(t.type || t.render) : typeof t === "string" ? t : "";
}

function pad(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

/** The menu's list of row groups: the array that holds an ActionSheetRowGroup. */
function findGroups(root: any): any[] | null {
  const queue: any[] = [root];
  for (let i = 0; i < queue.length && i < MAX_TREE_NODES; i++) {
    const n = queue[i];
    if (n === null || typeof n !== "object") continue;
    if (Array.isArray(n)) {
      if (n.some(function (c) { return isElement(c) && nameOfType(c.type) === "ActionSheetRowGroup"; })) return n;
      for (let j = 0; j < n.length; j++) queue.push(n[j]);
    } else if (isElement(n) && n.props) {
      // A single group isn't in an array: make it one, so ours can go next to it.
      const only = n.props.children;
      if (isElement(only) && nameOfType(only.type) === "ActionSheetRowGroup") {
        try {
          n.props.children = [only];
        } catch (_) {
          return null; // frozen props: leave the menu as it is
        }
        if (Array.isArray(n.props.children)) return n.props.children;
        return null;
      }
      queue.push(only);
    }
  }
  return null;
}

/** Changes the text in a row's content, also inside bold, quotes and links; code and mentions stay as they are. */
export function editText(content: any, fn: (text: string) => string): any {
  if (typeof content === "string") return fn(content);
  if (Array.isArray(content)) return content.map(function (n) { return editNode(n, fn, 0); });
  return content;
}

function editNode(node: any, fn: (text: string) => string, depth: number): any {
  if (node === null || typeof node !== "object" || depth > 50) return node;
  if (node.type === "text" && typeof node.content === "string") {
    const next = fn(node.content);
    return next === node.content ? node : Object.assign({}, node, { content: next });
  }
  if (!Array.isArray(node.content)) return node;
  return Object.assign({}, node, { content: node.content.map(function (n: any) { return editNode(n, fn, depth + 1); }) });
}

/** `date` (a Date, a moment, milliseconds or text) with a moment-like pattern: YYYY MM D dddd HH:mm:ss h A [text]. */
export function formatDate(date: any, pattern: string): string {
  const d = new Date(typeof date === "object" && date !== null ? +date : date);
  if (isNaN(+d)) return "";
  return pattern.replace(DATE_PARTS, function (token, literal) { return literal !== undefined ? literal : datePart(d, token); });
}

const DATE_PARTS = /\[([^\][]*)\]|YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|mm|m|SSS|ss|s|A|a/g;

/** Only what a pattern asks for: some plugins write a date on every row. */
function datePart(d: Date, token: string): string {
  switch (token) {
    case "YYYY": return String(d.getFullYear());
    case "YY": return pad(d.getFullYear() % 100);
    case "MMMM": return MONTHS[d.getMonth()];
    case "MMM": return MONTHS[d.getMonth()].slice(0, 3);
    case "MM": return pad(d.getMonth() + 1);
    case "M": return String(d.getMonth() + 1);
    case "dddd": return DAYS[d.getDay()];
    case "ddd": return DAYS[d.getDay()].slice(0, 3);
    case "DD": return pad(d.getDate());
    case "D": return String(d.getDate());
    case "HH": return pad(d.getHours());
    case "H": return String(d.getHours());
    case "hh": return pad(d.getHours() % 12 || 12);
    case "h": return String(d.getHours() % 12 || 12);
    case "mm": return pad(d.getMinutes());
    case "m": return String(d.getMinutes());
    case "ss": return pad(d.getSeconds());
    case "s": return String(d.getSeconds());
    case "SSS": return (d.getMilliseconds() < 100 ? "0" : "") + pad(d.getMilliseconds());
    case "A": return d.getHours() < 12 ? "AM" : "PM";
    default: return d.getHours() < 12 ? "am" : "pm";
  }
}

/** The ids in a settings field: "123, 456" as ["123", "456"]. */
export function ids(text: unknown): string[] {
  return String(text || "").split(/[\s,]+/).filter(Boolean);
}

/**
 * Changes a message's text with `fn`, leaving `code` and ```code blocks``` as
 * they are, or giving each to `code(whole, inner, ticks)`. A code span ends at
 * the next run of as many backticks as it starts with. Read run by run: one
 * pattern for a whole span takes seconds on a message made of backticks.
 */
export function outsideCode(text: string, fn: (text: string) => string, code?: (whole: string, inner: string, ticks: string) => string): string {
  const parts = text.split(/(`+)/); // text, backticks, text, backticks, …
  let out = "";
  let plain = parts[0];
  let i = 1;
  while (i < parts.length) {
    let end = i + 2;
    while (end < parts.length && parts[end] !== parts[i]) end += 2;
    if (end >= parts.length) { // never closed: ordinary text
      plain += parts[i] + parts[i + 1];
      i += 2;
      continue;
    }
    const inner = parts.slice(i + 1, end).join("");
    const whole = parts[i] + inner + parts[end];
    out += fn(plain) + (code ? code(whole, inner, parts[i]) : whole);
    plain = parts[end + 1];
    i = end + 2;
  }
  return out + fn(plain);
}

export function createDiscordHelpers(deps: DiscordDeps) {
  const metro = deps.metro;
  const f = metro.filters;
  // More than 0 while a plugin's own send() or dispatch() runs: the onSend and intercept hooks leave that alone.
  let direct = 0;
  function directly<T>(fn: () => T): T {
    direct++;
    try {
      return fn();
    } finally {
      direct--;
    }
  }

  // onSend hooks with an order, first to last. Discord's sendMessage is reached through one patch
  // below all other hooks (put there before the first of them), which runs these.
  interface OrderedSend { order: number; run: (args: any[], original: Fn) => any }
  let orderedSends: OrderedSend[] = [];
  let sendHooks = 0;
  let undoOrdered: (() => unknown) | null = null;
  function runOrdered(args: any[], original: Fn): any {
    const hooks = orderedSends;
    const from = function (i: number, a: any[]): any {
      return i < hooks.length ? hooks[i].run(a, function (next: any[]) { return from(i + 1, next); }) : original(a);
    };
    return from(0, args);
  }

  // Shared by all plugins: one may hold back what another has changed already.
  const outgoing = new WeakMap<object, Outgoing>();

  const messagesFilter = f.byProps("sendMessage", "receiveMessage");
  const fluxFilter = f.byProps("_interceptors", "dispatch", "subscribe");
  const sheetsFilter = f.byProps("openLazy", "hideActionSheet");
  const found: Record<string, any> = Object.create(null);

  /** A module by name, kept once found. */
  function known(key: string, find: () => any): any {
    const v = found[key];
    if (v !== undefined) return v;
    const hit = find();
    if (hit !== undefined && hit !== null) found[key] = hit;
    return hit === null ? undefined : hit;
  }
  function props(...names: string[]): any {
    return known(names.join(","), function () { return metro.find(f.byProps.apply(null, names)); });
  }
  function store(name: string): any {
    return known("store:" + name, function () { return metro.findByStoreName(name); });
  }
  function fromStore(name: string, method: string, args: any[]): any {
    const s = store(name);
    if (!s || typeof s[method] !== "function") return undefined;
    const v = s[method].apply(s, args);
    return v === null ? undefined : v;
  }
  function messages(): any {
    return props("sendMessage", "receiveMessage");
  }

  const lookups = {
    /** One of Discord's stores by name ("ReadStateStore"), or undefined. */
    store: store,
    /** A Discord module by the names it exports, or undefined. */
    props: props,
    me: function () { return fromStore("UserStore", "getCurrentUser", []); },
    user: function (id: string) { return fromStore("UserStore", "getUser", [id]); },
    channel: function (id: string) { return fromStore("ChannelStore", "getChannel", [id]); },
    guild: function (id: string) { return fromStore("GuildStore", "getGuild", [id]); },
    /** A server's roles by id, @everyone (the server's own id) included. */
    roles: function (guildId: string): Record<string, any> {
      const g = lookups.guild(guildId);
      return fromStore("GuildRoleStore", "getRolesSnapshot", [guildId]) || (g && g.roles) || {};
    },
    member: function (guildId: string, userId: string) { return fromStore("GuildMemberStore", "getMember", [guildId, userId]); },
    message: function (channelId: string, id: string) { return fromStore("MessageStore", "getMessage", [channelId, id]); },
    /** The messages of a channel that this phone has loaded, oldest first. */
    loaded: function (channelId: string): any[] {
      const list = fromStore("MessageStore", "getMessages", [channelId]);
      return (list && list._array) || [];
    },
    /** Whether the user has a permission, given as its number (8192: manage messages), in a channel or server. */
    can: function (permission: number, place: any): boolean {
      return !!place && fromStore("PermissionStore", "can", [G.BigInt(permission), place]) === true;
    },
    /** The open channel's id. */
    channelId: function () { return fromStore("SelectedChannelStore", "getChannelId", []); },
    guildId: function () { return fromStore("SelectedGuildStore", "getGuildId", []); },
    /** What Discord shows for a user outside a server. */
    nameOf: function (user: any): string { return (user && (user.globalName || user.global_name || user.username)) || "Unknown"; },
    /** When something with this id was made, in milliseconds. */
    idTime: function (id: unknown): number { return Math.floor(Number(id) / 4194304) + DISCORD_EPOCH; },
    /** "#rrggbb" or "#rrggbbaa" as the number chat rows take. */
    color: function (hex: string): number {
      const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
      if (!m) throw new TypeError("color needs #rrggbb or #rrggbbaa, got " + String(hex));
      return parseInt((m[2] || "ff") + m[1], 16) | 0;
    },
    editText: editText,
    formatDate: formatDate,
    ids: ids,
    outsideCode: outsideCode,
  };

  function copy(text: string, done?: string): boolean {
    const clipboard = props("setString", "getString");
    if (!clipboard || typeof clipboard.setString !== "function") {
      deps.toast("Can't copy: Discord's clipboard was not found");
      return false;
    }
    clipboard.setString(String(text));
    if (done !== "") deps.toast(done || "Copied");
    return true;
  }

  function reactNative(): any {
    const k = deps.getKit();
    return k ? k.RN : undefined;
  }

  function openUrl(url: string): void {
    if (typeof url !== "string" || !/^https?:\/\/[^\s]+$/i.test(url)) throw new TypeError("openUrl needs an https:// link");
    const k = deps.getKit();
    const linking = k && k.Linking;
    if (!linking || typeof linking.openURL !== "function") {
      deps.toast("Can't open links: React Native's Linking was not found");
      return;
    }
    Promise.resolve(linking.openURL(url)).then(undefined, function (e: unknown) { deps.toast("Can't open the link: " + errorMessage(e)); });
  }

  function confirm(o: { title: string; body?: string; confirm?: string; cancel?: string; danger?: boolean }): Promise<boolean> {
    return new Promise(function (resolve) {
      const k = deps.getKit();
      // Nothing to ask with: don't do what the user would have been asked about.
      if (!k || !k.Alert || typeof k.Alert.alert !== "function") return resolve(false);
      k.Alert.alert(o.title, o.body || "", [
        { text: o.cancel || "Cancel", style: "cancel", onPress: function () { resolve(false); } },
        { text: o.confirm || "OK", style: o.danger ? "destructive" : "default", onPress: function () { resolve(true); } },
      ], { cancelable: true, onDismiss: function () { resolve(false); } });
    });
  }

  function share(text: string, title?: string): void {
    const rn = reactNative();
    const Share = rn && rn.Share;
    if (!Share || typeof Share.share !== "function") {
      copy(text);
      return;
    }
    Promise.resolve(Share.share({ message: text, title: title })).then(undefined, function (e: unknown) { deps.toast("Can't share: " + errorMessage(e)); });
  }

  /** `work`, or an error when `host` took longer than 15 s. */
  function inTime<T>(host: string, work: Promise<T>): Promise<T> {
    return new Promise(function (resolve, reject) {
      const stopTimer = later(function () { reject(new Error(host + " took too long to answer")); }, FETCH_TIMEOUT_MS);
      work.then(function (v) { stopTimer(); resolve(v); }, function (e) { stopTimer(); reject(e); });
    });
  }

  /** Where a link leads after its redirects. The link's site is asked, without loading the page. */
  function finalUrl(url: string): Promise<string> {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return Promise.reject(new TypeError("finalUrl needs an https:// link"));
    if (typeof G.fetch !== "function") return Promise.reject(new Error("This Discord has no fetch."));
    return inTime(url.split("/")[2], G.fetch(url, { method: "HEAD" }).then(function (res: any) {
      if (!res.url) throw new Error("This Discord doesn't tell where a link leads.");
      return res.url;
    }));
  }

  /** Opens a channel; false when it is gone or Discord's function wasn't found. */
  function openChannel(channelId: string): boolean {
    const router = props("transitionToChannel");
    if (!router || !lookups.channel(channelId)) return false;
    router.transitionToChannel(channelId);
    return true;
  }

  /** The text at an https address. Rejects on a status outside 200-299, more than `limit` bytes, or after 15 s. */
  function fetchText(url: string, o?: { method?: string; headers?: Record<string, string>; body?: string; limit?: number }): Promise<string> {
    const opts = o || {};
    const limit = opts.limit || FETCH_LIMIT;
    if (typeof url !== "string" || !/^https:\/\//i.test(url)) return Promise.reject(new TypeError("fetchText needs an https:// address"));
    if (typeof G.fetch !== "function") return Promise.reject(new Error("This Discord has no fetch."));
    const host = url.split("/")[2];
    return inTime(host, G.fetch(url, { method: opts.method || "GET", headers: opts.headers || {}, body: opts.body }).then(function (res: any) {
      if (!(res.status >= 200 && res.status < 300)) throw new Error(host + " answered with status " + res.status);
      return res.text();
    }).then(function (text: string) {
      if (utf8Length(text) > limit) throw new Error("The answer from " + host + " is larger than " + Math.round(limit / 1024) + " KiB");
      return text;
    }));
  }

  function insertText(channelId: string, text: string): void {
    const inputs = props("getBestActiveInputForChannelId");
    const input = inputs && typeof inputs.getBestActiveInputForChannelId === "function" ? inputs.getBestActiveInputForChannelId(channelId) : null;
    if (text && input && typeof input.insertText === "function") input.insertText(text);
  }

  // ------------------------------------------------------------ chat rows
  /** A small label next to the author's name, after the one Discord puts there (APP). */
  function addTag(row: any, text: string, background?: string, color?: string): void {
    if (row.tagText) {
      row.tagText = row.tagText + " · " + text;
      return;
    }
    row.tagText = text;
    row.tagBackgroundColor = lookups.color(background || "#5865f2");
    row.tagTextColor = lookups.color(color || "#ffffff");
  }
  /** Colours the whole row, with a bar at its edge. `row` is the third argument of onRow's function. */
  function highlight(row: any, background: string, gutter: string): void {
    row.backgroundHighlight = Object.assign({}, row.backgroundHighlight, { backgroundColor: lookups.color(background), gutterColor: lookups.color(gutter) });
  }
  /** Colours the author's name. */
  function colorName(row: any, hex: string): void {
    const c = lookups.color(hex);
    row.roleColor = row.usernameColor = row.colorString = c;
    row.roleColors = null;
  }
  /** A row's own media and that of the messages forwarded in it. */
  function eachMedia(row: any, fn: (holder: any) => void): void {
    fn(row);
    const forwarded = row.messageSnapshots || row.message_snapshots;
    if (Array.isArray(forwarded)) forwarded.forEach(function (s) { if (s && s.message) fn(s.message); });
  }
  /** Covers a row's pictures, videos and files like spoilers. */
  function spoilerMedia(row: any): void {
    eachMedia(row, function (m) {
      if (Array.isArray(m.attachments)) m.attachments = m.attachments.map(function (a: any) { return a.spoiler ? a : Object.assign({}, a, { isSpoiler: true, spoiler: "SPOILER" }); });
      if (Array.isArray(m.embeds)) m.embeds = m.embeds.map(function (e: any) { return e.spoiler || !(e.image || e.images || e.thumbnail || e.video) ? e : Object.assign({}, e, { spoiler: "SPOILER" }); });
    });
  }
  function revealNodes(nodes: any[], depth: number): any[] {
    const out: any[] = [];
    nodes.forEach(function (n) {
      const inner = n && depth < 50 && Array.isArray(n.content) ? revealNodes(n.content, depth + 1) : null;
      if (inner && n.type === "spoiler") out.push.apply(out, inner);
      else out.push(inner ? Object.assign({}, n, { content: inner }) : n);
    });
    return out;
  }
  /** Uncovers the spoilers in a row's text, pictures and files. */
  function revealSpoilers(row: any): void {
    eachMedia(row, function (m) {
      if (Array.isArray(m.content)) m.content = revealNodes(m.content, 0);
      const open = function (x: any): any {
        if (!x.spoiler && !x.isSpoiler && !(x.flags & SPOILER_FLAG)) return x;
        const shown = Object.assign({}, x, { isSpoiler: false, spoiler: undefined });
        if (x.flags) shown.flags = x.flags & ~SPOILER_FLAG;
        return shown;
      };
      if (Array.isArray(m.attachments)) m.attachments = m.attachments.map(open);
      if (Array.isArray(m.embeds)) m.embeds = m.embeds.map(open);
    });
  }
  function addText(row: any, text: string, first?: boolean): void {
    const node = [{ type: "text", content: text }];
    row.content = first ? node.concat(contentOf(row)) : contentOf(row).concat(node);
  }
  function contentOf(row: any): any[] {
    return Array.isArray(row.content) ? row.content : typeof row.content === "string" && row.content ? [{ type: "text", content: row.content }] : [];
  }
  /** Small, muted lines above a row's text (`last`: below it), like Discord's own "-# small text". */
  function addSmallText(row: any, text: string, last?: boolean): void {
    const lines: any[] = text.split("\n").map(function (line) { return { type: "subtext", content: [{ type: "text", content: line }] }; });
    row.content = last ? contentOf(row).concat(lines) : lines.concat(contentOf(row));
  }
  /**
   * A word after a row's text, small and muted in brackets like "(edited)",
   * and next to that if it's there. The phone draws it at the end of the
   * text, and nothing for a message without any: that one gets an empty line.
   */
  function addLabel(row: any, text: string): void {
    row.edited = row.edited ? row.edited + ", " + text : text;
    if (!contentOf(row).length) row.content = [{ type: "text", content: "\u200b" }];
  }

  // ----------------------------------------------------- taps in the chat
  // A chat keeps the functions it got when it was opened. Ours go in front of them from the first plugin
  // on, so that one turned on later also works in the chat already on screen.
  const taps: Record<string, { first: Fn[]; last: Fn[] }> = {};
  function tapHooks(what: string): Fn[] { return taps[what] ? taps[what].first.concat(taps[what].last) : []; }
  const fronts = new WeakSet<Fn>();
  let tapsWatched = false;
  let reported: any = null; // what the chat drawn last calls on taps
  function front(what: string, original: Fn): Fn {
    const ours = function (event: any): void {
      const asked = tapHooks(what);
      const native = event && event.nativeEvent;
      if (!asked.length || !native) return original(event);
      let passed = event;
      const ask = function (i: number): void {
        if (i >= asked.length) return original(passed);
        const verdict = asked[i](native);
        if (verdict === false) return;
        if (!verdict || typeof verdict.then !== "function") return ask(i + 1);
        passed = { nativeEvent: native }; // React empties the event it gave once this returns
        verdict.then(function (v: any) { if (v !== false) ask(i + 1); }).then(undefined, function (e: unknown) { deps.log.error("handling a tap failed:", e); });
      };
      ask(0);
    };
    fronts.add(ours);
    return ours;
  }
  function putInFront(tree: any, depth: number): boolean {
    if (Array.isArray(tree)) return tree.some(function (t) { return putInFront(t, depth + 1); });
    if (!isElement(tree) || depth > MAX_CHAT_DEPTH) return false;
    const p = tree.props;
    if (typeof p[TAPS.link] !== "function") return putInFront(p.children, depth + 1);
    Object.keys(TAPS).forEach(function (what) {
      const now = p[TAPS[what]];
      if (typeof now === "function" && !fronts.has(now)) p[TAPS[what]] = front(what, now);
    });
    reported = p;
    return true;
  }
  function watchTaps(): void {
    if (tapsWatched) return;
    tapsWatched = true;
    deps.scope.waitForPath(CHAT_PATH, function (m) {
      const holder = m && m.default && typeof m.default === "object" ? m.default : m;
      const key = holder === m ? "default" : typeof holder.render === "function" ? "render" : "type";
      if (!holder || typeof holder[key] !== "function") return deps.log.warn("Discord's chat changed: plugins don't see taps in it");
      deps.scope.patcher.after(holder, key, function (_args, tree) {
        putInFront(tree, 0);
        Object.keys(TAPS).forEach(function (what) { if (tapHooks(what).length) missingTap(what); });
      });
    });
  }
  const tapLogs = new Set<string>();
  function missingTap(what: string): void {
    if (!reported || typeof reported[TAPS[what]] === "function" || tapLogs.has(what)) return;
    tapLogs.add(what);
    deps.log.warn("Discord's " + TAPS[what] + " was not found: plugins don't see those taps");
  }

  // ------------------------------------------------- drawing rows again
  // An open chat keeps the rows it drew, and only those whose message differs from the one drawn go to
  // the phone's list. What a plugin does to a row is no part of the message, so Discord would only show
  // it once the channel is opened again. Rows to draw again are therefore counted here: each chat on
  // screen draws those asked for since it last drew.
  let asked = 0;
  let askedAll = 0; // the last time every row was asked for
  const askedFor = new Map<string, number>(); // message id -> the last time its row was
  const drawn = new WeakMap<object, number>(); // a chat -> how far it is
  let drawnTo = 0; // how far the chat drawn last is
  let chatWatched = false;
  function watchChat(): void {
    if (chatWatched) return;
    chatWatched = true;
    deps.scope.waitFor(f.byName("ChatManager"), function (C) {
      const proto = C.prototype;
      if (!proto || typeof proto.determineChangeType !== "function" || typeof proto.createChangeset !== "function") {
        return deps.log.warn("Discord's chat list changed: what plugins change in a message shows once the channel is opened again");
      }
      deps.scope.patcher.after(proto, "determineChangeType", function (this: any, args, type) {
        const m = args[0] && args[0].message;
        if (type !== ROW_UNCHANGED || !m || !this._messages) return undefined; // without _messages: nothing is on screen yet
        const since = drawn.get(this) || 0;
        return askedAll > since || (askedFor.get(m.id) || 0) > since ? ROW_UPDATED : undefined;
      });
      deps.scope.patcher.after(proto, "createChangeset", function (this: any) {
        drawn.set(this, asked);
        drawnTo = asked;
      });
    });
  }

  let waiting: Map<string, Map<string, any>> | null = null; // channel -> message -> changes
  /** Runs in a timer, where an error nobody catches closes Discord: a part that changed costs the redraw only. */
  function drawWaiting(): void {
    const work = waiting!;
    waiting = null;
    try {
      drawByCache(work);
    } catch (e) {
      deps.log.warn("drawing messages again failed:", e);
    }
  }
  /** Gives each message a new object, else Discord wouldn't look at the chat, and tells the chat once. */
  function drawByCache(work: Map<string, Map<string, any>>): void {
    const cache = props("getOrCreate", "commit");
    const messageStore = store("MessageStore");
    if (!cache || typeof cache.get !== "function" || !messageStore || typeof messageStore.emitChange !== "function") return drawByEvent(work);
    let any = false;
    work.forEach(function (ids, channelId) {
      let list = cache.get(channelId);
      if (!list) return;
      const before = list;
      ids.forEach(function (changes, id) {
        if (list.has(id)) list = list.update(id, function (old: any) { return Object.assign(Object.create(Object.getPrototypeOf(old)), old, changes); });
      });
      if (list === before) return;
      cache.commit(list);
      any = true;
    });
    if (any) messageStore.emitChange();
  }
  /** The way without the cache: Discord takes it for a message the server changed, and saves it on the phone. */
  function drawByEvent(work: Map<string, Map<string, any>>): void {
    if (!known("said:cache", function () { return undefined; })) {
      found["said:cache"] = true;
      deps.log.warn("Discord's message cache was not found: rows are drawn again through MESSAGE_UPDATE");
    }
    const flux = known("flux", function () { return metro.find(fluxFilter); });
    if (!flux) return;
    work.forEach(function (ids, channelId) {
      ids.forEach(function (changes, id) {
        const m = lookups.message(channelId, id);
        if (m) byEvent(function () { return flux.dispatch({ type: "MESSAGE_UPDATE", message: Object.assign({ id: id, channel_id: channelId, content: m.content, author: m.author }, changes) }); });
      });
    });
  }
  /** The next time a chat looks at its rows, it draws this one. */
  function ask(messageId: string): void {
    watchChat();
    asked++;
    askedFor.delete(messageId); // the newest go last
    askedFor.set(messageId, asked);
    if (askedFor.size > REDRAWS_REMEMBERED) askedFor.delete(askedFor.keys().next().value!);
  }
  function drawAgain(channelId: string, messageId: string, changes?: any): void {
    ask(messageId);
    if (!waiting) {
      waiting = new Map();
      later(drawWaiting, 0); // not while Discord handles an event; and many at once are one update
    }
    let ids = waiting.get(channelId);
    if (!ids) waiting.set(channelId, (ids = new Map()));
    ids.set(messageId, Object.assign({}, ids.get(messageId), changes));
  }

  // Plugins that change rows, by id. When one starts late, stops or gets another setting, every row may look different.
  const rowPlugins = new Set<string>();
  let buildingRow = 0; // > 0 while a plugin's row function runs
  function buildRow<T>(fn: () => T): T {
    buildingRow++;
    try {
      return fn();
    } finally {
      buildingRow--;
    }
  }
  let chatTimer: Cancel | null = null;
  let chatTimerSince = 0;
  let chatTimerRests = false;
  let chatRedrawnAt = -Infinity;
  /** `rest`: not soon after the last one, and also while the changes that ask for it go on. */
  function redrawChat(rest?: boolean): void {
    const now = clock();
    let wait = CHAT_REDRAW_DELAY_MS;
    if (rest) {
      // One the user is waiting for isn't put off either.
      if (chatTimer && (!chatTimerRests || now - chatTimerSince > CHAT_REDRAW_REST_MS)) return;
      wait = Math.max(wait, chatRedrawnAt + CHAT_REDRAW_REST_MS - now);
    }
    if (chatTimer) chatTimer(); // while someone types a setting: once, after the last letter
    else chatTimerSince = now;
    chatTimerRests = !!rest;
    chatTimer = later(function () {
      chatTimer = null;
      try {
        const channelId = lookups.channelId();
        const list = channelId ? lookups.loaded(channelId) : [];
        if (!list.length) return;
        chatRedrawnAt = clock();
        drawAgain(channelId, list[list.length - 1].id);
        askedAll = asked;
      } catch (e) {
        deps.log.warn("drawing the chat again failed:", e);
      }
    }, wait);
  }

  // Plugins that patch what draws rows themselves, Vendetta's among them: how many such patches are in place.
  const rowPatches = new Map<string, number>();
  function drawsRows(object: any, name: PropertyKey): boolean {
    try {
      if (name === "updateRows") return true; // the phone's list, given the rows as JSON
      if (name === "generate") return !!object.constructor && object.constructor.name === "RowManager";
      return !!object[name] && object[name].name === "createMessageContent";
    } catch (_) {
      return false;
    }
  }
  /** A plugin's patcher that has the open chat drawn again when a patch on its rows comes or goes. */
  function watchPatches(id: string, base: Patcher, scope: Scope): Patcher {
    let watched = false;
    const watching = function (kind: "before" | "after" | "instead") {
      return function (object: any, name: PropertyKey, fn: any): Unpatch {
        const mine = drawsRows(object, name); // before the patch, which takes the place of what is looked at
        const undo = base[kind](object, name, !mine || typeof fn !== "function" ? fn : function (this: any) {
          const self = this;
          const args = arguments;
          return buildRow(function () { return fn.apply(self, args); });
        });
        if (!mine || scope.disposed) return undo;
        rowPatches.set(id, (rowPatches.get(id) || 0) + 1);
        // The first one is the plugin starting. Later ones may come and go with every row it draws.
        // Those of a row being built are for that row: a redraw would only make them come and go again.
        if (!deps.isStarting() && !(watched && buildingRow)) redrawChat(watched);
        if (!watched) {
          watched = true;
          watchUpdates();
          scope.onDispose(function () {
            rowPatches.delete(id);
            redrawChat();
          });
        }
        return function () {
          const undone = undo();
          const left = rowPatches.get(id);
          if (undone && left) {
            rowPatches.set(id, left - 1);
            if (!buildingRow) redrawChat(true);
          }
          return undone;
        };
      };
    };
    return { before: watching("before"), after: watching("after"), instead: watching("instead") };
  }

  // Message loggers turn a delete into an update of the same message, and show it on the row. The message
  // stays equal, so Discord would leave the row as it is: while a plugin patches rows, a message that gets
  // an update is drawn again.
  let updatesWatched = false;
  let sending = 0; // > 0 while drawByEvent sends its own
  function byEvent(fn: () => void): void {
    sending++;
    try {
      directly(fn);
    } finally {
      sending--;
    }
  }
  function watchUpdates(): void {
    if (updatesWatched) return;
    updatesWatched = true;
    // "instead": it gets what the plugins' own hooks made of the event.
    deps.scope.waitFor(fluxFilter, function (flux) {
      deps.scope.patcher.instead(flux, "dispatch", function (args, original) {
        const seen = isUpdate(args[0]);
        const out = original(args);
        if (!seen) isUpdate(args[0]); // a hook that runs after this one made it an update
        return out;
      });
    });
  }
  function isUpdate(e: any): boolean {
    if (!e || e.type !== "MESSAGE_UPDATE" || sending) return false;
    const m = e.message;
    if (m && m.id && rowsPatched()) updated(m.channel_id || e.channelId, m.id);
    return true;
  }
  function rowsPatched(): boolean {
    let any = rowPlugins.size > 0;
    rowPatches.forEach(function (n) { if (n) any = true; });
    return any;
  }
  let updates: Map<string, { channelId: string; at: number }> | null = null; // messages of the open channel, and when their row was asked for
  function updated(channelId: string, messageId: string): void {
    ask(messageId);
    if (channelId !== lookups.channelId()) return;
    if (!updates) {
      updates = new Map();
      // Discord mostly looks at the chat by itself now; when it saw no reason to, it is told.
      later(function () {
        const list = updates!;
        updates = null;
        list.forEach(function (u, id) { if (drawnTo < u.at) drawAgain(u.channelId, id); });
      }, CHAT_REDRAW_DELAY_MS);
    }
    updates.set(messageId, { channelId: channelId, at: asked });
  }

  // What plugins want to know of changed settings, by plugin id.
  const settingHooks = new Map<string, Set<() => void>>();
  const settingTimers = new Map<string, Cancel>();
  /**
   * A setting of a plugin changed (index.ts): what it does to rows may look different now. Not when
   * its row function changed it (a counter): drawing all rows for that would change it again, for ever.
   * `rest`: it may be something the plugin wrote down by itself (a Vendetta plugin's storage).
   */
  function settingChanged(id: string, rest?: boolean): void {
    if (buildingRow) return;
    if (rowPlugins.has(id) || rowPatches.get(id)) redrawChat(rest);
    if (!settingHooks.has(id)) return;
    const running = settingTimers.get(id);
    if (running) running(); // once, after the last letter
    settingTimers.set(id, later(function () {
      settingTimers.delete(id);
      const fns = settingHooks.get(id);
      if (fns) Array.from(fns).forEach(function (fn) { fn(); });
    }, CHAT_REDRAW_DELAY_MS));
  }

  /** Not while Discord handles an event. In a timer an error nobody catches closes Discord: it costs a line in the log only. */
  function soon(fn: () => void): void {
    later(function () {
      try {
        fn();
      } catch (e) {
        deps.log.warn("telling Discord about a change failed:", e);
      }
    }, 0);
  }

  /** Has Discord load a channel's messages again. */
  function reloadChannel(channelId: string): void {
    const m = messages();
    if (!m || typeof m.fetchMessages !== "function") return;
    const loading = m.fetchMessages({ channelId: channelId, limit: RELOAD_LIMIT });
    if (loading && typeof loading.then === "function") loading.then(undefined, function (e: unknown) { deps.log.warn("the channel could not be loaded again:", errorMessage(e)); });
  }

  /** The helper for one plugin run. */
  function forPlugin(id: string, scope: Scope, log: Logger): any {
    watchTaps();
    function fail(what: string, e: unknown): void {
      log.error(what + " failed:", e);
      deps.toast(what + " failed: " + errorMessage(e));
    }

    // -------------------------------------------------------------- timers
    let timers: Set<() => void> | null = null;
    /** Runs `fn` once after `ms` milliseconds, unless the plugin stops first. Returns a function that cancels it. */
    function runLater(ms: number, fn: () => void): () => void {
      if (scope.disposed) return function () {}; // set by a slow answer after the plugin stopped
      if (!timers) {
        timers = new Set();
        scope.onDispose(function () { timers!.forEach(function (cancel) { cancel(); }); });
      }
      const running = timers;
      const cancel = later(function () {
        running.delete(cancel);
        try {
          fn();
        } catch (e) {
          log.error("a timer's function failed:", e);
        }
      }, ms);
      running.add(cancel);
      return function () { running.delete(cancel); cancel(); };
    }
    /** Runs `fn` every `ms` milliseconds until the plugin stops. */
    function every(ms: number, fn: () => void): void {
      runLater(ms, function () { every(ms, fn); fn(); });
    }

    // ------------------------------------------------------------ messages
    /** A message that isn't sent: its text goes back into the input, or to the sendParts() it is a part of. */
    function giveBack(channelId: string, message: any, origin: Outgoing, text: string, whole: boolean): void {
      // A plugin may have made it silent for this one time: it stays that.
      if (String(message.content).indexOf(SILENT) === 0 && text.indexOf(SILENT) !== 0) text = SILENT + text;
      if (origin.part) origin.back = { text: text, whole: whole };
      else insertText(channelId, text);
    }
    /**
     * Sends several messages in place of one, each after the one before; the
     * first keeps the reply. All are silent if the first is. When one isn't
     * sent, it and the rest go back.
     */
    function sendParts(parts: string[], args: any[], origin: Outgoing, sendOne: (args: any[]) => any): Promise<any> {
      let silent = false;
      const sendFrom = function (i: number, last: any): any {
        if (i >= parts.length) return last;
        const content = silent && parts[i].indexOf(SILENT) !== 0 ? SILENT + parts[i] : parts[i];
        const message = Object.assign({}, args[1], { content: content });
        const own: Outgoing = { typed: content, part: true, back: null };
        outgoing.set(message, own);
        const stop = function (back: { text: string; whole: boolean }): void {
          const whole = i === 0 && back.whole; // nothing went out: what the user typed
          giveBack(args[0], message, origin, whole ? origin.typed : [back.text].concat(parts.slice(i + 1)).join("\n"), whole);
        };
        return Promise.resolve().then(function () {
          return sendOne([args[0], message, args[2], i === 0 ? args[3] : {}]);
        }).then(function (r: any) {
          if (own.back) return stop(own.back);
          // Also when another plugin's hook made it silent on its way out.
          if (i === 0) silent = String(message.content).indexOf(SILENT) === 0;
          return sendFrom(i + 1, r);
        }, function (e: unknown) {
          log.warn("only " + i + " of " + parts.length + " messages were sent:", errorMessage(e));
          stop({ text: content, whole: true });
        });
      };
      return Promise.resolve(sendFrom(0, undefined));
    }
    /**
     * Before a message is sent. `fn` may change `message.content`, or return
     * false (not sent, the text goes back into the input as it was typed), a list of texts
     * (sent instead, in order), "taken" (the plugin deals with it), or a
     * promise of one of these.
     *
     * Hooks run in no fixed order. One that needs the text as it goes out gives
     * an `order`: those run after all others, the lowest first. 1 is for
     * cutting the text into parts, 2 for what waits with each part.
     */
    function onSend(fn: (message: any, channelId: string, options: any) => any, order?: number): void {
      scope.waitFor(messagesFilter, function (m) {
        if (!sendHooks++) undoOrdered = deps.scope.patcher.instead(m, "sendMessage", runOrdered);
        scope.onDispose(function () {
          if (--sendHooks) return;
          undoOrdered!();
          undoOrdered = null;
        });
        const run = function (args: any[], original: Fn): any {
          const message = args[1];
          if (direct || !message || typeof message.content !== "string") return original(args);
          let origin = outgoing.get(message)!;
          const first = !origin;
          if (first) outgoing.set(message, origin = { typed: message.content, part: false, back: null });
          const before = message.content;
          const settle = function (v: Verdict): any {
            if (Array.isArray(v)) return sendParts(v, args, origin, original);
            if (v !== false && v !== "taken") return original(args);
            if (v === false) giveBack(args[0], message, origin, origin.typed, true);
            return Promise.resolve();
          };
          const broken = function (e: unknown): any {
            log.error("changing a message before it is sent failed; it goes out as it is:", e);
            message.content = before;
            return original(args);
          };
          const ask = function (): any {
            let verdict: any;
            try {
              verdict = fn(message, args[0], args[3]);
            } catch (e) {
              return broken(e);
            }
            return verdict && typeof verdict.then === "function" ? verdict.then(settle, broken) : settle(verdict);
          };
          if (!first) return ask();
          const forget = function (): void { outgoing.delete(message); };
          let result: any;
          try {
            result = ask();
          } catch (e) {
            forget();
            throw e;
          }
          if (result && typeof result.then === "function") result.then(forget, forget);
          else forget();
          return result;
        };
        if (!order) return void scope.patcher.instead(m, "sendMessage", run);
        const own: OrderedSend = { order: order, run: run };
        orderedSends = orderedSends.concat(own).sort(function (a, b) { return a.order - b.order; });
        scope.onDispose(function () { orderedSends = orderedSends.filter(function (o) { return o !== own; }); });
      });
    }

    function onEdit(fn: (message: any, channelId: string, messageId: string) => void): void {
      scope.waitFor(messagesFilter, function (m) {
        scope.patcher.before(m, "editMessage", function (args) {
          if (args[2] && typeof args[2].content === "string") fn(args[2], args[0], args[1]);
        });
      });
    }

    /**
     * Waits for a Discord part: exported names (["call", "ring"]), a store
     * ("store:UserStore") or a source file ("path:modules/…/X.tsx").
     */
    function whenLoaded(target: string[] | string, method: string, fn: (m: any) => void): void {
      const ready = function (m: any): void {
        if (m && typeof m[method] === "function") fn(m);
        else {
          log.warn("Discord's " + method + " was not found; this part of the plugin does nothing");
          scope.noteMissing(method);
        }
      };
      if (Array.isArray(target)) scope.waitFor(f.byProps.apply(null, target), ready);
      else if (target.indexOf("store:") === 0) scope.waitFor(f.byStoreName(target.slice(6)), ready);
      else if (target.indexOf("path:") === 0) scope.waitForPath(target.slice(5), ready);
      else throw new TypeError("a Discord part is a list of names, \"store:Name\" or \"path:file\"");
    }
    /** Runs `fn(args, original)` in place of one of Discord's functions. */
    function replace(target: string[] | string, method: string, fn: (args: any[], original: Fn) => any): void {
      whenLoaded(target, method, function (m) {
        scope.patcher.instead(m, method, fn as any);
        if (typeof target === "string" && target.indexOf("store:") === 0) tellReaders(m);
      });
    }
    const told = new Set<any>();
    /** What reads a store asks it again when it says it changed: also when a plugin's answer in its place starts, stops or changes. */
    function tellReaders(s: any): void {
      if (told.has(s) || typeof s.emitChange !== "function") return;
      told.add(s);
      const tell = function (): void { soon(function () { s.emitChange(); }); };
      if (!deps.isStarting()) tell();
      onSettings(tell);
      scope.onDispose(tell);
    }
    /** Runs `fn` after settings of this plugin were changed, once when several change at a time. */
    function onSettings(fn: () => void): void {
      if (typeof fn !== "function") throw new TypeError("onSettings needs a function");
      const safe = function (): void {
        try {
          fn();
        } catch (e) {
          log.error("handling a changed setting failed:", e);
        }
      };
      let fns = settingHooks.get(id);
      if (!fns) settingHooks.set(id, (fns = new Set()));
      const own = fns;
      own.add(safe);
      scope.onDispose(function () {
        own.delete(safe);
        if (!own.size && settingHooks.get(id) === own) settingHooks.delete(id);
      });
    }
    /**
     * Before a request to Discord's API goes out: `fn(request, verb)` sees it
     * and may change it. Discord's own code uses a second set of the same
     * functions, `HTTP`; both are watched.
     */
    function onRequest(verbs: string[], fn: (request: any, verb: string) => void): void {
      scope.waitFor(f.byProps("getAPIBaseURL", "get", "post"), function (m) {
        [m, m.HTTP].forEach(function (holder) {
          if (holder) verbs.forEach(function (verb) {
            if (typeof holder[verb] !== "function") return;
            scope.patcher.before(holder, verb, function (args) { fn(typeof args[0] === "string" ? { url: args[0] } : args[0] || {}, verb); });
          });
        });
      });
    }
    /** Asks `fn(args)` before one of Discord's functions runs: false, or a promise of false, stops it. A failing `fn` lets it run. */
    function hold(target: string[] | string, method: string, fn: (args: any[]) => any): void {
      replace(target, method, function (args, original) {
        const go = function (verdict: any): any { return verdict === false ? undefined : original(args); };
        const broken = function (e: unknown): any {
          log.error("asking before " + method + " failed; Discord goes on:", e);
          return original(args);
        };
        let verdict: any;
        try {
          verdict = fn(args);
        } catch (e) {
          return broken(e);
        }
        return verdict && typeof verdict.then === "function" ? verdict.then(go, broken) : go(verdict);
      });
    }

    /** Before the reply bar opens; false (or a promise of it) keeps it closed. */
    function onReply(fn: (reply: any) => any): void {
      hold(["createPendingReply"], "createPendingReply", function (args) { return args[0] ? fn(args[0]) : undefined; });
    }

    function onUpload(fn: (upload: any) => void): void {
      scope.waitFor(f.byProps("CloudUpload"), function (m) {
        const proto = m.CloudUpload && m.CloudUpload.prototype;
        const method = proto && ["upload", "reactNativeCompressAndExtractData"].filter(function (n) { return typeof proto[n] === "function"; })[0];
        if (!method) {
          scope.noteMissing("CloudUpload.upload");
          return log.warn("Discord's upload function was not found: uploads are not changed");
        }
        scope.patcher.before(proto, method, function (this: any) { fn(this); });
      });
    }

    /**
     * When something in the chat is tapped, before Discord acts on it: a
     * "link", "image", "code" (between backticks) or "reply" (the bar above an
     * answer). `fn(event)` gets what the phone reports; false, or a promise of
     * false, keeps the tap from Discord and from those asked later. `last`:
     * asked after the others, for a plugin that takes every tap of a kind.
     */
    function onTap(what: string, fn: (event: any) => any, last?: boolean): void {
      if (!Object.prototype.hasOwnProperty.call(TAPS, what) || typeof fn !== "function") throw new TypeError("onTap needs one of " + Object.keys(TAPS).join(", ") + " and a function");
      const broken = function (e: unknown): void { log.error("looking at a tapped " + what + " failed:", e); };
      const own = function (event: any): any {
        try {
          const verdict = fn(event);
          return verdict && typeof verdict.then === "function" ? verdict.then(undefined, broken) : verdict;
        } catch (e) {
          return broken(e);
        }
      };
      const order = taps[what] = taps[what] || { first: [], last: [] };
      const list = last ? "last" : "first";
      order[list] = order[list].concat(own);
      missingTap(what);
      scope.onDispose(function () { order[list] = order[list].filter(function (t) { return t !== own; }); });
    }

    // ---------------------------------------------------------------- rows
    /** For a plugin whose replaced functions change how the chat looks: it is drawn again when the plugin starts late, stops or gets another setting. */
    function changesChat(): void {
      if (rowPlugins.has(id)) return;
      rowPlugins.add(id);
      watchUpdates();
      scope.onDispose(function () {
        rowPlugins.delete(id);
        redrawChat();
      });
      if (!deps.isStarting()) redrawChat(); // turned on while a chat may be open
    }
    function rowManager(fn: (proto: any) => void): void {
      changesChat();
      scope.waitFor(f.byName("RowManager"), function (R) {
        if (!R.prototype || typeof R.prototype.generate !== "function") {
          scope.noteMissing("RowManager.generate");
          return log.warn("Discord's chat rows changed: this plugin can't change them");
        }
        fn(R.prototype);
      });
    }
    /**
     * After Discord built a message's row. `first`: before the functions of
     * all plugins that don't ask for it, for one that replaces what the others
     * add to, such as the time. Otherwise the order is that of starting.
     */
    function onRow(fn: (rowMessage: any, message: any, row: any, data: any) => void, first?: boolean): void {
      const change = function (args: any[], row: any): void {
        const data = args[0];
        if (data && data.rowType === MESSAGE_ROW && data.message && row && row.message) buildRow(function () { fn(row.message, data.message, row, data); });
      };
      rowManager(function (proto) {
        if (!first) return void scope.patcher.after(proto, "generate", change);
        scope.patcher.instead(proto, "generate", function (args, original) {
          const row = original(args);
          change(args, row);
          return row;
        });
      });
    }
    function beforeRow(fn: (data: any) => void): void {
      rowManager(function (proto) {
        scope.patcher.before(proto, "generate", function (args) {
          const data = args[0];
          if (data && data.rowType === MESSAGE_ROW && data.message) buildRow(function () { fn(data); });
        });
      });
    }

    // ---------------------------------------------------------------- menu
    interface Action { label: any; icon?: string; danger?: boolean; show?: (m: any) => any; run: (m: any) => any }
    let actions: Action[] | null = null;
    let open: { message: any; key: string } | null = null;
    const inner = new WeakMap<object, Fn>();
    const ours = new WeakSet<object>();
    const hooked = new WeakSet<object>();

    function runAction(a: Action, label: string, message: any): void {
      try {
        Promise.resolve(a.run(message)).then(undefined, function (e) { fail(label, e); });
      } catch (e) {
        fail(label, e);
      }
    }

    function addRows(groups: any[], message: any, key: string): void {
      const k = deps.getKit();
      const design = props("ActionSheetRow");
      const Row = design && design.ActionSheetRow;
      const Group = Row && (Row.Group || design.ActionSheetRowGroup);
      if (!k || !Row || !Group) return;
      const h = k.React.createElement;
      const rows: any[] = [];
      actions!.forEach(function (a, i) {
        if (a.show && !a.show(message)) return;
        const label = typeof a.label === "function" ? a.label(message) : a.label;
        const icon = a.icon ? k.icon(a.icon, a.danger ? "danger" : undefined) : null;
        rows.push(h(Row, {
          key: "fushicho:" + id + ":" + i, label: label, icon: icon || undefined, variant: a.danger ? "danger" : "default",
          onPress: function () {
            const sheets = props("openLazy", "hideActionSheet");
            if (sheets) sheets.hideActionSheet(key);
            runAction(a, label, message);
          },
        }));
      });
      const groupKey = GROUP_KEY + ":" + id;
      if (!rows.length || groups.some(function (g) { return isElement(g) && g.key === groupKey; })) return;
      const at = groups.reduce(function (last, g, i) { return isElement(g) && nameOfType(g.type) === "ActionSheetRowGroup" ? i : last; }, 0);
      groups.splice(at + 1, 0, h(Group, { key: groupKey, hasIcons: true }, rows));
    }

    // The groups can sit a few components below the menu: follow its outermost element down to them.
    function visit(tree: any, depth: number): any {
      if (!actions || !open || scope.disposed) return tree;
      const groups = findGroups(tree);
      if (groups) {
        addRows(groups, open.message, open.key);
        return tree;
      }
      if (depth >= MAX_SHEET_DEPTH || !isElement(tree)) return tree;
      const type = tree.type;
      const render: Fn | null = typeof type === "function" ? type : type && typeof type.type === "function" ? type.type : type && typeof type.render === "function" ? type.render : null;
      if (!render || ours.has(render) || (render.prototype && render.prototype.isReactComponent)) return tree;
      let wrapped = inner.get(type);
      if (!wrapped) {
        wrapped = function (this: any) { return visit(render.apply(this, arguments as any), depth + 1); };
        (wrapped as any).displayName = nameOfType(type);
        ours.add(wrapped);
        inner.set(type, wrapped);
      }
      return deps.getKit()!.React.createElement(wrapped, Object.assign({ key: tree.key }, tree.props));
    }

    function hookSheet(module: any): void {
      if (!module || scope.disposed) return;
      let holder = module;
      let key = "default";
      for (let i = 0; i < 4 && holder[key] && typeof holder[key] === "object"; i++) {
        holder = holder[key];
        key = typeof holder.render === "function" ? "render" : "type";
      }
      if (typeof holder[key] !== "function" || hooked.has(holder)) return;
      hooked.add(holder);
      scope.patcher.after(holder, key, function (args, tree) {
        const message = args[0] && args[0].message;
        if (message) open = { message: message, key: (open && open.key) || SHEET_KEY };
        return visit(tree, 0);
      });
    }

    function addMessageAction(action: Action): void {
      if (!action || typeof action.run !== "function") throw new TypeError("addMessageAction needs { label, run }");
      if (actions) {
        actions.push(action);
        return;
      }
      actions = [action];
      scope.onDispose(function () { actions = null; open = null; });
      scope.waitForPath(SHEET_PATH, hookSheet);
      scope.waitFor(sheetsFilter, function (sheets) {
        scope.patcher.before(sheets, "openLazy", function (args) {
          const key = args[1];
          const message = args[2] && args[2].message;
          if (typeof key !== "string" || key.slice(-SHEET_KEY.length) !== SHEET_KEY || !message || !args[0] || typeof args[0].then !== "function") return;
          open = { message: message, key: key };
          args[0].then(hookSheet, function () { /* Discord shows its own error */ });
        });
      });
    }

    // ------------------------------------------------------------ commands
    /** Sends a command's text: as the answer to the message the reply bar is open for, if it is. */
    function answer(channelId: string, content: string): any {
      const m = messages();
      const reply = fromStore("PendingReplyStore", "getPendingReply", [channelId]);
      if (!reply || !m || typeof m.getSendMessageOptionsForReply !== "function") return { content: content };
      const sent = m.sendMessage(channelId, { content: content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] }, undefined, m.getSendMessageOptionsForReply(reply) || {});
      dispatch({ type: "DELETE_PENDING_REPLY", channelId: channelId });
      return Promise.resolve(sent).then(function () { return undefined; });
    }
    /** Returns a function that takes the command away again. */
    function addCommand(c: { name: string; description: string; options?: any[]; run: (args: any, ctx: any) => any }): () => void {
      if (!c || typeof c.name !== "string" || typeof c.run !== "function") throw new TypeError("addCommand needs { name, description, run }");
      let undo: (() => unknown) | null = null;
      let removed = false;
      scope.waitFor(f.byProps("getBuiltInCommands"), function () {
        if (removed) return;
        undo = createCommands({ find: metro.find, filters: f } as any, scope.patcher, log, deps.toast, "").registerCommand({
          name: c.name, description: c.description,
          options: (c.options || []).map(function (o) {
            const option: any = { name: o.name, description: o.description || o.name, type: OPTION_TYPES[o.type || "text"] || 3, required: !!o.required };
            if (o.choices) option.choices = o.choices.map(function (v: string) { return { name: v, displayName: v, value: v }; });
            return option;
          }),
          execute: function (args: any, ctx: any) {
            const values: Record<string, any> = {};
            if (Array.isArray(args)) args.forEach(function (a) { if (a && typeof a.name === "string") values[a.name] = a.value; });
            const channel = ctx && ctx.channel;
            const at = { channelId: channel ? channel.id : lookups.channelId(), guildId: ctx && ctx.guild ? ctx.guild.id : undefined, channel: channel };
            return Promise.resolve(c.run(values, at)).then(function (out: any) {
              if (typeof out === "string") return out ? answer(at.channelId, out) : undefined;
              if (out && typeof out.local === "string") sayLocally(at.channelId, out.local, out.embeds);
              return undefined;
            });
          },
        });
      });
      return function () {
        removed = true;
        if (undo) undo();
        undo = null;
      };
    }

    // ---------------------------------------------------------------- flux
    function on(type: string, fn: (event: any) => void): void {
      if (typeof type !== "string" || typeof fn !== "function") throw new TypeError("on needs an event name and a function");
      const listener = function (event: any): void {
        try {
          fn(event);
        } catch (e) {
          log.error("handling " + type + " failed:", e);
        }
      };
      scope.waitFor(fluxFilter, function (flux) {
        flux.subscribe(type, listener);
        scope.onDispose(function () { flux.unsubscribe(type, listener); });
      });
    }
    function intercept(types: string[], fn: (event: any) => any): void {
      const wanted = new Set(types);
      scope.waitFor(fluxFilter, function (flux) {
        scope.patcher.instead(flux, "dispatch", function (this: any, args, original) {
          const event = args[0];
          if (event && !direct && wanted.has(event.type)) {
            let out: any;
            try {
              out = fn(event);
            } catch (e) {
              log.error("looking at " + event.type + " failed:", e);
            }
            if (out === false) return Promise.resolve();
          }
          return original.apply(this, args);
        });
      });
    }
    /**
     * Keeps messages away from Discord: new ones, those in history as it
     * loads, and those the open chat has already. `test(message)` is true for
     * each to drop. When the plugin stops or gets another setting, the open
     * channel is loaded again if something was dropped there. Returns a
     * function for when `test` would answer differently for another reason.
     */
    function dropMessages(test: (message: any) => boolean): () => void {
      const missing = new Map<string, any[]>(); // by channel: the last messages Discord didn't get
      /** One the plugin's test fails on stays: it says nothing about the others. */
      const unwanted = function (m: any): boolean {
        try {
          return !!test(m);
        } catch (e) {
          log.error("looking at a message failed:", e);
          return false;
        }
      };
      const drops = function (m: any): boolean {
        if (!m || !m.author || !unwanted(m)) return false;
        const list = missing.get(m.channel_id);
        if (!list) missing.set(m.channel_id, [m]);
        else if (list.push(m) > RELOAD_LIMIT) list.shift();
        return true;
      };
      intercept(["MESSAGE_CREATE", "LOAD_MESSAGES_SUCCESS"], function (event) {
        if (event.type === "MESSAGE_CREATE") return drops(event.message) ? false : undefined;
        if (!Array.isArray(event.messages)) return undefined;
        // What Discord gets now isn't missing any more, and what is dropped again is noted once.
        const came = new Set(event.messages.map(function (m: any) { return m && m.id; }));
        missing.forEach(function (list, channelId) {
          const left = list.filter(function (m) { return !came.has(m.id); });
          if (left.length) missing.set(channelId, left);
          else missing.delete(channelId);
        });
        event.messages = event.messages.filter(function (m: any) { return !drops(m); });
        return undefined;
      });
      const sweep = function (): void {
        const channelId = lookups.channelId();
        const cache = props("getOrCreate", "commit");
        const messageStore = store("MessageStore");
        const before = channelId && cache && typeof cache.get === "function" ? cache.get(channelId) : null;
        if (!before || typeof before.remove !== "function" || !messageStore) return;
        let list = before;
        lookups.loaded(channelId).slice().forEach(function (m) {
          // A stored message, with the message it answers where one that arrives has it.
          const ref = m && m.type === REPLY && m.messageReference;
          const asked = ref ? Object.create(m, { referenced_message: { value: lookups.message(ref.channel_id, ref.message_id) } }) : m;
          if (drops(asked)) list = list.remove(m.id);
        });
        if (list === before) return;
        cache.commit(list);
        messageStore.emitChange();
      };
      /** Loading takes somebody who scrolled up to the newest message: only when there is something to bring back. */
      const reload = function (stopped?: boolean): void {
        const channelId = lookups.channelId();
        const list = channelId && missing.get(channelId);
        if (!list || !(stopped || list.some(function (m: any) { return !unwanted(m); }))) return;
        missing.delete(channelId);
        reloadChannel(channelId);
      };
      const again = function (): void {
        soon(function () {
          if (scope.disposed) return;
          reload();
          sweep();
        });
      };
      if (!deps.isStarting()) again();
      onSettings(again);
      scope.onDispose(function () { soon(function () { reload(true); }); });
      return again;
    }
    /** Hands Discord an event; plugins' intercept hooks don't see it. */
    function dispatch(event: any): boolean {
      const flux = known("flux", function () { return metro.find(fluxFilter); });
      if (!flux) return false;
      directly(function () { return flux.dispatch(event); });
      return true;
    }
    /** Draws a message's row again, also when the chat is on screen; with `changes` to Discord's message (this phone only) if given. */
    function redraw(channelId: string, messageId: string, changes?: any): void {
      if (!scope.disposed) drawAgain(channelId, messageId, changes);
    }

    // ------------------------------------------------------------- actions
    /** Calls one of Discord's message functions; false (and a line in the log) when it isn't there. */
    function call(name: string, args: any[]): boolean {
      const m = messages();
      if (!m || typeof m[name] !== "function") {
        log.warn("Discord's " + name + " was not found");
        return false;
      }
      const r = m[name].apply(m, args);
      if (r && typeof r.then === "function") r.then(undefined, function (e: unknown) { log.warn(name + " failed:", errorMessage(e)); });
      return true;
    }
    /** Sends a message as the user; onSend hooks don't see it. Resolves to true once Discord sent it, else false. */
    function send(channelId: string, content: string, options?: any): Promise<boolean> {
      const m = messages();
      if (!m || typeof m.sendMessage !== "function") {
        log.warn("Discord's sendMessage was not found");
        return Promise.resolve(false);
      }
      return Promise.resolve().then(function () {
        return directly(function () { return m.sendMessage(channelId, { content: content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] }, undefined, options || {}); });
      }).then(function () { return true; }, function (e: unknown) {
        log.warn("sendMessage failed:", errorMessage(e));
        return false;
      });
    }
    /**
     * Shows a message only the user sees, like Discord's own command answers.
     * `embeds`: cards in its place, in the shape of Discord's API. The text is
     * for where cards can't be shown.
     */
    function sayLocally(channelId: string, content: string, embeds?: any[]): boolean {
      const made = Array.isArray(embeds) && embeds.length ? props("createBotMessage") : undefined;
      if (made) {
        try {
          return call("receiveMessage", [channelId, made.createBotMessage({ channelId: channelId, content: "", embeds: embeds })]);
        } catch (e) {
          log.warn("showing a card failed:", errorMessage(e));
        }
      }
      return call("sendBotMessage", [channelId, content]);
    }

    return Object.freeze(Object.assign({}, lookups, {
      onSend: onSend, onEdit: onEdit, onReply: onReply, onUpload: onUpload, onTap: onTap,
      hold: hold, replace: replace, onRequest: onRequest, onSettings: onSettings,
      onRow: onRow, beforeRow: beforeRow, changesChat: changesChat, redrawChat: redrawChat, addTag: addTag, highlight: highlight, addText: addText, addSmallText: addSmallText, addLabel: addLabel, colorName: colorName, spoilerMedia: spoilerMedia, revealSpoilers: revealSpoilers,
      addMessageAction: addMessageAction, addCommand: addCommand,
      on: on, intercept: intercept, dropMessages: dropMessages, dispatch: dispatch, redraw: redraw,
      send: send, sayLocally: sayLocally,
      edit: function (channelId: string, messageId: string, content: string) { return call("editMessage", [channelId, messageId, { content: content }]); },
      remove: function (channelId: string, messageId: string) { return call("deleteMessage", [channelId, messageId]); },
      jump: function (channelId: string, messageId: string) { return call("jumpToMessage", [{ channelId: channelId, messageId: messageId, flash: true, jumpType: "ANIMATED" }]); },
      later: runLater, every: every,
      openChannel: openChannel, finalUrl: finalUrl,
      insertText: insertText, copy: copy, openUrl: openUrl, confirm: confirm, share: share,
      fetchText: fetchText,
      fetchJson: function (url: string, o?: any) { return fetchText(url, o).then(function (t) { return JSON.parse(t); }); },
      /** Discord's own API: http().get({ url: "/users/@me" }), or undefined while it isn't loaded. */
      http: function () { return props("getAPIBaseURL", "get", "post"); },
    }));
  }

  return {
    forPlugin: forPlugin,
    watchPatches: watchPatches,
    settingChanged: settingChanged,
  };
}
