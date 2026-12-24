import type { Logger } from "../logger";
import type { Storage } from "../storage";
import { errorMessage } from "../util";
import type { Kit } from "./kit";

/**
 * Plugin settings pages: a plugin describes its settings as data
 * (`settings: { title, items: [...] }` on its definition, or
 * `api.settings.define(page)` at run time) and Fushicho draws them with
 * Discord's components. `page` items open nested pages, to any depth.
 *
 * Definitions come from plugin files, so nothing here trusts them: a page is
 * checked once (cached per object), every problem becomes a line on the page
 * instead of an exception, and plugin callbacks run inside try/catch. The
 * page itself is rendered inside an error boundary by the screen.
 */

export const ITEM_TYPES = ["section", "switch", "text", "number", "select", "button", "info", "link", "page", "custom"];
const VALUE_TYPES = ["switch", "text", "number", "select"];
const KEY_RE = /^[^\s]{1,64}$/;
export const PAGE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const URL_RE = /^https?:\/\/[^\s]+$/i;
const MAX_ITEMS = 200;
const MAX_DEPTH = 16;

export interface Option {
  label: string;
  description: string;
  value: string | number | boolean;
}

export interface Item {
  type: string;
  index: number;
  key: string;
  id: string;
  title: string;
  description: string;
  defaultValue: any;
  placeholder: string;
  multiline: boolean;
  secure: boolean;
  maxLength: number | undefined;
  min: number;
  max: number;
  step: number;
  options: Option[];
  url: string;
  confirm: string;
  danger: boolean;
  icon: string;
  page: Page | null;
  onChange: ((value: any, ctx: any) => unknown) | null;
  onPress: ((ctx: any) => unknown) | null;
  render: ((React: any, RN: any, ctx: any) => any) | null;
  visible: ((get: (key: string) => any) => unknown) | null;
  disabled: boolean | ((get: (key: string) => any) => unknown);
}

export interface Page {
  /** "" for a plugin's first page that gives none (the plugin's name is above it already). */
  title: string;
  description: string;
  items: Item[];
  errors: string[];
}

const cache = new WeakMap<object, Page>();

/** A non-null, non-array object (any prototype: definitions may come from another realm or a class). */
function isPlainObject(v: unknown): v is Record<string, any> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function fn(v: unknown): any {
  return typeof v === "function" ? v : null;
}

function finite(v: unknown, fallback: number): number {
  return typeof v === "number" && isFinite(v) ? v : fallback;
}

/**
 * Checks a page definition. Never throws: problems are listed in `errors`
 * (of the root page, with the path of the item) and bad items are left out.
 */
export function normalizePage(raw: unknown): Page {
  if (raw !== null && typeof raw === "object") {
    const hit = cache.get(raw as object);
    if (hit) return hit;
  }
  const errors: string[] = [];
  const keys: Record<string, string> = {};
  const seen: object[] = [];
  let page: Page;
  try {
    page = readPage(raw, "", "", 0, errors, keys, seen);
  } catch (e) {
    // A getter in the definition threw: show that instead of the page.
    page = { title: "", description: "", items: [], errors: [] };
    errors.push("reading the settings page failed: " + errorMessage(e));
  }
  page.errors = errors;
  if (raw !== null && typeof raw === "object") cache.set(raw as object, page);
  return page;
}

function readPage(raw: unknown, fallbackTitle: string, where: string, depth: number, errors: string[], keys: Record<string, string>, seen: object[]): Page {
  const page: Page = { title: fallbackTitle, description: "", items: [], errors: [] };
  const at = where ? where + ": " : "";
  if (!isPlainObject(raw)) {
    errors.push(at + "the settings page must be an object like { title, items: [...] }");
    return page;
  }
  if (seen.indexOf(raw) !== -1) {
    errors.push(at + "this page contains itself");
    return page;
  }
  if (depth > MAX_DEPTH) {
    errors.push(at + "pages are nested more than " + MAX_DEPTH + " levels deep");
    return page;
  }
  seen.push(raw);
  if (typeof raw.title === "string" && raw.title) page.title = raw.title;
  page.description = str(raw.description);
  const items = raw.items;
  if (!Array.isArray(items)) {
    errors.push(at + "`items` must be an array");
    seen.pop();
    return page;
  }
  if (items.length > MAX_ITEMS) errors.push(at + "only the first " + MAX_ITEMS + " items are shown");
  const ids: Record<string, true> = Object.create(null);
  for (let i = 0; i < items.length && i < MAX_ITEMS; i++) {
    const item = readItem(items[i], i, where, depth, errors, keys, ids, seen);
    if (item) page.items.push(item);
  }
  seen.pop();
  return page;
}

function readItem(raw: unknown, index: number, where: string, depth: number, errors: string[], keys: Record<string, string>, ids: Record<string, true>, seen: object[]): Item | null {
  const label = (where ? where + " > " : "") + "item " + (index + 1);
  const bad = function (why: string): null {
    errors.push(label + ": " + why);
    return null;
  };
  if (!isPlainObject(raw)) return bad("must be an object");
  const type = raw.type;
  if (typeof type !== "string" || ITEM_TYPES.indexOf(type) === -1) {
    return bad("unknown type " + JSON.stringify(type === undefined ? null : type) + " (use one of " + ITEM_TYPES.join(", ") + ")");
  }
  const item: Item = {
    type: type,
    index: index,
    key: "",
    id: "",
    title: str(raw.title),
    description: str(raw.description),
    defaultValue: undefined,
    placeholder: str(raw.placeholder),
    multiline: raw.multiline === true,
    secure: raw.secure === true,
    maxLength: typeof raw.maxLength === "number" && raw.maxLength > 0 ? Math.floor(raw.maxLength) : undefined,
    min: -Infinity,
    max: Infinity,
    step: 1,
    options: [],
    url: "",
    confirm: str(raw.confirm),
    danger: raw.danger === true,
    icon: str(raw.icon),
    page: null,
    onChange: fn(raw.onChange),
    onPress: fn(raw.onPress),
    render: fn(raw.render),
    visible: fn(raw.visible),
    disabled: typeof raw.disabled === "function" ? raw.disabled : raw.disabled === true,
  };
  if (raw.onChange !== undefined && !item.onChange) return bad("onChange must be a function");
  if (raw.visible !== undefined && !item.visible) return bad("visible must be a function");
  const named = (item.title ? " (" + item.title + ")" : "");

  if (VALUE_TYPES.indexOf(type) !== -1) {
    if (typeof raw.key !== "string" || !KEY_RE.test(raw.key)) return bad(type + named + " needs a `key`: the storage key it is saved under (1-64 characters, no spaces)");
    if (Object.prototype.hasOwnProperty.call(keys, raw.key)) return bad("key \"" + raw.key + "\" is already used by " + keys[raw.key]);
    item.key = raw.key;
    if (!item.title) item.title = raw.key;
  } else if (type !== "info" && type !== "custom" && type !== "section" && !item.title) {
    return bad(type + " needs a `title`");
  }

  switch (type) {
    case "switch":
      if (raw.default !== undefined && typeof raw.default !== "boolean") return bad("switch \"" + item.key + "\": default must be true or false");
      item.defaultValue = raw.default === true;
      break;
    case "text":
      if (raw.default !== undefined && typeof raw.default !== "string") return bad("text \"" + item.key + "\": default must be a string");
      item.defaultValue = str(raw.default);
      break;
    case "number": {
      item.min = finite(raw.min, -Infinity);
      item.max = finite(raw.max, Infinity);
      item.step = finite(raw.step, 1) > 0 ? finite(raw.step, 1) : 1;
      if (item.min > item.max) return bad("number \"" + item.key + "\": min is larger than max");
      if (raw.default !== undefined && finite(raw.default, NaN) !== raw.default) return bad("number \"" + item.key + "\": default must be a number");
      const d = finite(raw.default, item.min > 0 ? item.min : item.max < 0 ? item.max : 0);
      item.defaultValue = Math.min(item.max, Math.max(item.min, d));
      break;
    }
    case "select": {
      if (!Array.isArray(raw.options) || !raw.options.length) return bad("select \"" + item.key + "\" needs `options`: a non-empty array");
      const values: unknown[] = [];
      for (let i = 0; i < raw.options.length; i++) {
        let o = raw.options[i];
        if (typeof o === "string") o = { label: o, value: o };
        const v = isPlainObject(o) ? o.value : undefined;
        if (!isPlainObject(o) || (typeof v !== "string" && typeof v !== "boolean" && finite(v, NaN) !== v)) {
          return bad("select \"" + item.key + "\": option " + (i + 1) + " must be a string or { label, value } with a string, number or boolean value");
        }
        if (values.indexOf(v) !== -1) return bad("select \"" + item.key + "\": two options have the value " + JSON.stringify(v));
        values.push(v);
        item.options.push({ label: str(o.label) || String(v), description: str(o.description), value: v as any });
      }
      if (raw.default !== undefined && values.indexOf(raw.default) === -1) return bad("select \"" + item.key + "\": default is not one of the options");
      item.defaultValue = raw.default !== undefined ? raw.default : item.options[0].value;
      break;
    }
    case "button":
      if (!item.onPress) return bad("button" + named + " needs an onPress function");
      break;
    case "info":
      if (!item.title && !item.description && typeof raw.text !== "string") return bad("info needs `text` (or a title)");
      if (typeof raw.text === "string") item.description = raw.text;
      break;
    case "link":
      if (typeof raw.url !== "string" || !URL_RE.test(raw.url)) return bad("link" + named + " needs a `url` starting with https:// or http://");
      item.url = raw.url;
      break;
    case "custom":
      if (!item.render) return bad("custom needs a render(React, RN, ctx) function");
      break;
    case "page": {
      if (typeof raw.id !== "string" || !PAGE_ID_RE.test(raw.id)) return bad("page" + named + " needs an `id` (1-64 letters, digits, '.', '_' or '-')");
      if (ids[raw.id]) return bad("page id \"" + raw.id + "\" is used twice on the same page");
      ids[raw.id] = true;
      item.id = raw.id;
      // `page: { ... }`, or the sub page's fields on the item itself (`items: [...]`).
      const sub = raw.page !== undefined ? raw.page : { title: raw.title, description: raw.pageDescription, items: raw.items };
      item.page = readPage(sub, item.title, (where ? where + " > " : "") + item.title, depth + 1, errors, keys, seen);
      break;
    }
  }
  if (item.key) keys[item.key] = (where ? where + " > " : "") + "\"" + item.title + "\"";
  return item;
}

/** The page at `path` (a list of page item ids), or null. */
export function subPage(root: Page, path: string[]): Page | null {
  let page: Page | null = root;
  for (let i = 0; i < path.length && page; i++) {
    let next: Page | null = null;
    for (let j = 0; j < page.items.length; j++) {
      const it: Item = page.items[j];
      if (it.type === "page" && it.id === path[i]) {
        next = it.page;
        break;
      }
    }
    page = next;
  }
  return page;
}

// Kept per checked page (which never changes): plugins read their settings in functions Discord
// calls for every message.
const itemCache = new WeakMap<Page, Item[]>();

/** Every value item in the page and its sub pages. */
export function valueItems(root: Page): Item[] {
  const known = itemCache.get(root);
  if (known) return known;
  const out: Item[] = [];
  (function walk(p: Page) {
    for (let i = 0; i < p.items.length; i++) {
      const it = p.items[i];
      if (it.key) out.push(it);
      if (it.page) walk(it.page);
    }
  })(root);
  itemCache.set(root, out);
  return out;
}

function fits(item: Item, v: unknown): boolean {
  switch (item.type) {
    case "switch": return typeof v === "boolean";
    case "text": return typeof v === "string";
    case "number": return typeof v === "number" && isFinite(v) && v >= item.min && v <= item.max;
    case "select":
      for (let i = 0; i < item.options.length; i++) if (item.options[i].value === v) return true;
      return false;
  }
  return false;
}

/** The stored value of a value item, or its default when nothing (valid) is stored. */
export function readValue(item: Item, storage: Storage): any {
  let v: unknown;
  try {
    v = storage.get(item.key);
  } catch (_) {
    v = undefined;
  }
  return v !== undefined && fits(item, v) ? v : item.defaultValue;
}

/** What a value item accepts, for error messages. */
function expected(item: Item): string {
  switch (item.type) {
    case "switch": return "true or false";
    case "text": return "a string";
    case "number": {
      const range = isFinite(item.min) && isFinite(item.max) ? " from " + item.min + " to " + item.max
        : isFinite(item.min) ? " of at least " + item.min : isFinite(item.max) ? " of at most " + item.max : "";
      return "a number" + range;
    }
    case "select": return "one of " + item.options.map(function (o) { return JSON.stringify(o.value); }).join(", ");
  }
  return "a value";
}

/**
 * Checks a value before it is saved under `key`: null when it may be saved
 * (an undeclared key, `undefined` to remove it, or a value the item accepts),
 * else why not.
 */
export function checkValue(root: Page | null, key: string, value: unknown): string | null {
  if (!root || value === undefined) return null;
  const items = valueItems(root);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.key !== key) continue;
    return fits(it, value) ? null : "setting \"" + key + "\" (" + it.type + ") must be " + expected(it);
  }
  return null;
}

/** The value for `key`: stored, else the default from the page, else whatever is stored. */
export function valueFor(root: Page | null, storage: Storage, key: string): any {
  if (root) {
    const items = valueItems(root);
    for (let i = 0; i < items.length; i++) if (items[i].key === key) return readValue(items[i], storage);
  }
  return storage.get(key);
}

/** How many digits a number has after the point (also written as 1e-7). */
function decimalsOf(n: number): number {
  const m = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n));
  return m ? Math.max(0, (m[1] || "").length - Number(m[2] || 0)) : 0;
}

// ---------------------------------------------------------------- render

export interface PageEnv {
  pluginId: string;
  storage: Storage;
  root: Page;
  /** Page item ids from the plugin's root page to this page. */
  path: string[];
  log: Logger;
  open(path: string[]): void;
  rerender(): void;
  toast(text: string): void;
}

function callSafe(env: PageEnv, what: string, f: () => unknown): void {
  try {
    const r = f();
    if (r && typeof (r as any).then === "function") {
      (r as Promise<unknown>).then(undefined, function (e) {
        env.log.error("plugin " + env.pluginId + ": " + what + " failed:", e);
        env.toast(env.pluginId + ": " + what + " failed: " + errorMessage(e));
      });
    }
  } catch (e) {
    env.log.error("plugin " + env.pluginId + ": " + what + " failed:", e);
    env.toast(env.pluginId + ": " + what + " failed: " + errorMessage(e));
  }
}

// > 0 while a plugin's custom render() runs. A redraw asked for then would
// update the screen while React is drawing it, and a render() that does it
// every time would never stop redrawing; such requests are dropped.
let rendering = 0;
const renderWarned: Record<string, true> = {};

/** What plugin callbacks get: read and change values, open pages, show toasts. */
export function makeCtx(env: PageEnv): any {
  const rerender = function () {
    if (rendering > 0) {
      if (!renderWarned[env.pluginId]) env.log.warn("plugin " + env.pluginId + ": ctx.set()/ctx.refresh() during render() doesn't redraw the page; call them from an event or an effect");
      renderWarned[env.pluginId] = true;
      return;
    }
    env.rerender();
  };
  return {
    pluginId: env.pluginId,
    get: function (key: string) { return valueFor(env.root, env.storage, key); },
    set: function (key: string, value: unknown) {
      const problem = checkValue(env.root, key, value);
      if (problem) throw new TypeError(problem);
      env.storage.set(key, value);
      rerender();
    },
    open: function (id?: string) {
      env.open(typeof id === "string" && id ? env.path.concat(id.split("/")) : env.path);
    },
    refresh: rerender,
    toast: env.toast,
    storage: env.storage,
  };
}

// One component type for every custom item (told apart by their keys): a
// type made on each render would make React remount the plugin's component,
// and lose its state, every time the page redraws.
function CustomSetting(props: { render: (React: any, RN: any, ctx: any) => any; React: any; RN: any; ctx: any }): any {
  rendering++;
  try {
    const out = props.render(props.React, props.RN, props.ctx);
    return out === undefined ? null : out;
  } finally {
    rendering--;
  }
}

/**
 * Elements for one plugin settings page: consecutive rows share a table
 * group; a section starts a new one; text fields, selects and custom
 * components stand on their own.
 */
export function renderPage(kit: Kit, page: Page, env: PageEnv): any[] {
  const h = kit.h;
  const out: any[] = [];
  const ctx = makeCtx(env);
  let rows: any[] = [];
  let groupTitle: string | undefined;
  let groupDescription: string | undefined;
  let groupN = 0;
  function flush(): void {
    if (rows.length || groupTitle) out.push(kit.group("g" + groupN, groupTitle, rows, groupDescription));
    groupN++;
    rows = [];
    groupTitle = undefined;
    groupDescription = undefined;
  }
  function isVisible(item: Item): boolean {
    if (!item.visible) return true;
    try {
      return !!item.visible(ctx.get);
    } catch (e) {
      env.log.warn("plugin " + env.pluginId + ": visible() of \"" + (item.key || item.title) + "\" failed:", errorMessage(e));
      return true;
    }
  }
  function isDisabled(item: Item): boolean {
    if (typeof item.disabled !== "function") return item.disabled;
    try {
      return !!item.disabled(ctx.get);
    } catch (e) {
      env.log.warn("plugin " + env.pluginId + ": disabled() of \"" + (item.key || item.title) + "\" failed:", errorMessage(e));
      return false;
    }
  }
  function change(item: Item, value: unknown): void {
    try {
      env.storage.set(item.key, value);
    } catch (e) {
      env.log.error("plugin " + env.pluginId + ": saving \"" + item.key + "\" failed:", e);
      env.toast("Could not save " + item.title + ": " + errorMessage(e));
      return;
    }
    if (item.onChange) callSafe(env, "onChange of \"" + item.key + "\"", function () { return item.onChange!(value, ctx); });
    env.rerender();
  }

  if (page.description) out.push(kit.block("desc", [kit.text(page.description, "muted", "t")]));

  for (let i = 0; i < page.items.length; i++) {
    const item = page.items[i];
    if (!isVisible(item)) continue;
    const key = "i" + item.index + (item.key ? ":" + item.key : item.id ? "/" + item.id : "");
    const disabled = isDisabled(item);
    const icon = item.icon ? kit.icon(item.icon, item.danger ? "danger" : undefined) : null;
    switch (item.type) {
      case "section":
        flush();
        groupTitle = item.title || undefined;
        groupDescription = item.description || undefined;
        break;
      case "switch": {
        const value = readValue(item, env.storage);
        rows.push(kit.switchRow({
          key: key, label: item.title, subLabel: item.description || undefined, icon: icon, value: value, disabled: disabled,
          onValueChange: function (v: boolean) { if (!disabled) change(item, !!v); },
        }));
        break;
      }
      case "number": {
        const value: number = readValue(item, env.storage);
        const stepTo = function (delta: number) {
          return function () {
            // Round to the decimals of the step and the value, so 0.1 + 0.2 stays 0.3 and 0.5 + 1 is 1.5.
            const decimals = Math.min(20, Math.max(decimalsOf(item.step), decimalsOf(value)));
            const next = Math.min(item.max, Math.max(item.min, parseFloat((value + delta).toFixed(decimals))));
            if (next !== value) change(item, next);
          };
        };
        const button = function (k: string, label: string, onPress: () => void, off: boolean) {
          return h(kit.RN.Pressable || kit.RN.TouchableOpacity, {
            key: k, onPress: off ? undefined : onPress, disabled: off, accessibilityRole: "button", accessibilityLabel: k === "dec" ? "Decrease" : "Increase",
            style: { paddingHorizontal: 12, paddingVertical: 4, opacity: off ? 0.4 : 1 },
          }, h(kit.RN.Text, { style: { color: kit.color("accent"), fontSize: 20, fontWeight: "bold" } }, label));
        };
        const trailing = h(kit.RN.View, { style: { flexDirection: "row", alignItems: "center" } },
          button("dec", "−", stepTo(-item.step), disabled || value <= item.min),
          h(kit.RN.Text, { key: "v", style: { color: kit.color("text"), fontSize: 15, minWidth: 36, textAlign: "center" } }, String(value)),
          button("inc", "+", stepTo(item.step), disabled || value >= item.max));
        const range = isFinite(item.min) && isFinite(item.max) ? item.min + " to " + item.max : "";
        rows.push(kit.row({ key: key, label: item.title, subLabel: [item.description, range].filter(Boolean).join("\n") || undefined, icon: icon, trailing: trailing, disabled: disabled }));
        break;
      }
      case "text": {
        flush();
        const value = readValue(item, env.storage);
        out.push(kit.field({
          key: key, label: item.title, description: item.description || undefined, value: value, placeholder: item.placeholder || undefined,
          multiline: item.multiline, secure: item.secure, maxLength: item.maxLength, disabled: disabled,
          onChange: function (v: string) { if (!disabled) change(item, typeof v === "string" ? v : String(v)); },
        }));
        break;
      }
      case "select": {
        flush();
        out.push(kit.radio({
          key: key, title: item.title, description: item.description || undefined, value: readValue(item, env.storage), disabled: disabled,
          options: item.options.map(function (o) { return { label: o.label, subLabel: o.description || undefined, value: o.value }; }),
          onChange: function (v: any) {
            if (disabled) return;
            for (let j = 0; j < item.options.length; j++) if (item.options[j].value === v) return change(item, v);
          },
        }));
        break;
      }
      case "button":
        rows.push(kit.row({
          key: key, label: item.title, subLabel: item.description || undefined, icon: icon, danger: item.danger, disabled: disabled,
          onPress: function () {
            if (disabled) return;
            const run = function () { callSafe(env, "\"" + item.title + "\"", function () { return item.onPress!(ctx); }); env.rerender(); };
            if (item.confirm && kit.Alert && typeof kit.Alert.alert === "function") {
              kit.Alert.alert(item.title, item.confirm, [
                { text: "Cancel", style: "cancel" },
                { text: item.danger ? "Yes, " + item.title.toLowerCase() : "OK", style: item.danger ? "destructive" : "default", onPress: run },
              ]);
            } else {
              run();
            }
          },
        }));
        break;
      case "info":
        rows.push(kit.row({ key: key, label: item.title || item.description, subLabel: item.title ? item.description || undefined : undefined, icon: icon }));
        break;
      case "link":
        rows.push(kit.row({
          key: key, label: item.title, subLabel: item.description || item.url, icon: icon || kit.icon("LinkIcon"), arrow: true, disabled: disabled,
          // Opened only when the user taps it.
          onPress: function () {
            if (disabled) return;
            if (kit.Linking && typeof kit.Linking.openURL === "function") {
              Promise.resolve(kit.Linking.openURL(item.url)).then(undefined, function (e: unknown) { env.toast("Could not open the link: " + errorMessage(e)); });
            } else {
              env.toast("Can't open links here: " + item.url);
            }
          },
        }));
        break;
      case "page":
        rows.push(kit.row({
          key: key, label: item.title, subLabel: item.description || undefined, icon: icon, arrow: true, disabled: disabled,
          onPress: function () { if (!disabled) env.open(env.path.concat(item.id)); },
        }));
        break;
      case "custom": {
        flush();
        out.push(h(kit.Boundary, { key: key, what: env.pluginId + "'s custom setting" },
          h(CustomSetting, { render: item.render!, React: kit.React, RN: kit.RN, ctx: ctx })));
        break;
      }
    }
  }
  flush();
  return out;
}
