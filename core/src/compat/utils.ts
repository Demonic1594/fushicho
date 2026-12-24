import { G } from "../env";

/**
 * `vendetta.utils` and `vendetta.constants`, written for Fushicho from the
 * behaviour plugins rely on.
 */

export interface TreeOptions {
  /** Only descend into these keys (all keys when empty). */
  walkable?: string[];
  /** Never descend into these keys. */
  ignore?: string[];
  maxDepth?: number;
}

/**
 * Depth-first search: returns the first node (the tree itself included) for
 * which `filter` is truthy. Only objects and arrays are walked; a filter that
 * throws counts as "no match"; cycles are cut.
 */
export function findInTree(tree: any, filter: (node: any) => any, options?: TreeOptions): any {
  const opts = options || {};
  const walkable = Array.isArray(opts.walkable) ? opts.walkable : [];
  const ignore = Array.isArray(opts.ignore) ? opts.ignore : [];
  const maxDepth = typeof opts.maxDepth === "number" ? opts.maxDepth : 100;
  const seen = new Set<any>();
  function visit(node: any, depth: number): any {
    if (depth > maxDepth || node == null) return undefined;
    let hit = false;
    try {
      hit = !!filter(node);
    } catch (_) {
      hit = false;
    }
    if (hit) return node;
    if (typeof node !== "object") return undefined;
    if (seen.has(node)) return undefined;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const child = node[i];
        if (child === null || typeof child !== "object") continue;
        const r = visit(child, depth + 1);
        if (r !== undefined) return r;
      }
      return undefined;
    }
    let keys: string[];
    try {
      keys = Object.keys(node);
    } catch (_) {
      return undefined;
    }
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (walkable.length && walkable.indexOf(key) === -1) continue;
      if (ignore.indexOf(key) !== -1) continue;
      let child: any;
      try {
        child = node[key];
      } catch (_) {
        continue;
      }
      if (child === null || typeof child !== "object") continue;
      const r = visit(child, depth + 1);
      if (r !== undefined) return r;
    }
    return undefined;
  }
  return visit(tree, 0);
}

const REACT_KEYS = { walkable: ["props", "children", "child", "sibling"] };

/** The component name of the first element of a list, or "". */
function firstName(list: any): string {
  const type = Array.isArray(list) && list[0] ? list[0].type : null;
  const c = type && typeof type === "object" ? type.type || type.render : type;
  return typeof c === "function" ? c.displayName || c.name || "" : "";
}

// Trees in which a plugin found today's groups of menu rows: it needs no help with the old list.
const knowsGroups = new WeakSet<object>();
function ButtonRow() { return null; }

/**
 * findInTree over a React element tree: walks props, children, child and sibling only.
 *
 * Older plugins add to Discord's message menu by looking for the list whose
 * first element is a `ButtonRow`. Today's menu is made of `ActionSheetRowGroup`s
 * with lists of `ActionSheetRow`s (Discord 357.17). When such a search finds
 * nothing, it gets the first of those lists.
 */
export function findInReactTree(tree: any, filter: (node: any) => any): any {
  const found = findInTree(tree, filter, REACT_KEYS);
  if (tree === null || typeof tree !== "object") return found;
  if (found !== undefined) {
    if (firstName(found) === "ActionSheetRowGroup") knowsGroups.add(tree);
    return found;
  }
  if (knowsGroups.has(tree)) return undefined;
  return findInTree(tree, function (node) {
    if (firstName(node) !== "ActionSheetRow") return false;
    const old = node.slice();
    old[0] = Object.assign({}, node[0], { type: ButtonRow });
    return filter(old);
  }, REACT_KEYS);
}

/** fetch that rejects on a status outside 200-299 and after `timeout` ms (default 10 s). */
export function safeFetch(input: any, options?: any, timeout?: number): Promise<any> {
  const ms = typeof timeout === "number" && timeout > 0 ? timeout : 10000;
  const doFetch = G.fetch;
  if (typeof doFetch !== "function") return Promise.reject(new Error("fetch is not available"));
  return new Promise(function (resolve, reject) {
    let done = false;
    let timer: any = null;
    let controller: any = null;
    let init = options;
    try {
      if (typeof G.AbortController === "function" && !(options && options.signal)) {
        controller = new G.AbortController();
        init = Object.assign({}, options || {}, { signal: controller.signal });
      }
    } catch (_) {
      controller = null;
    }
    if (typeof G.setTimeout === "function") {
      timer = G.setTimeout(function () {
        if (done) return;
        done = true;
        try {
          if (controller) controller.abort();
        } catch (_) {
          /* ignore */
        }
        reject(new Error("Timed out after " + ms + " ms"));
      }, ms);
    }
    Promise.resolve().then(function () { return doFetch(input, init); }).then(function (res: any) {
      if (done) return;
      done = true;
      if (timer !== null && typeof G.clearTimeout === "function") G.clearTimeout(timer);
      const ok = res && (typeof res.ok === "boolean" ? res.ok : typeof res.status === "number" && res.status >= 200 && res.status < 300);
      if (!ok) reject(new Error("Request returned " + (res && res.status !== undefined ? "status " + res.status : "an error")));
      else resolve(res);
    }, function (e: unknown) {
      if (done) return;
      done = true;
      if (timer !== null && typeof G.clearTimeout === "function") G.clearTimeout(timer);
      reject(e);
    });
  });
}

/** A copy of a frozen object (the object itself otherwise). */
export function unfreeze(obj: any): any {
  if (obj != null && typeof obj === "object" && Object.isFrozen(obj)) return Object.assign({}, obj);
  return obj;
}

/** A shallow copy without the given keys. */
export function without(obj: any, ...keys: any[]): any {
  const out: any = {};
  if (obj == null) return out;
  const drop = keys.length === 1 && Array.isArray(keys[0]) ? keys[0] : keys;
  Object.keys(obj).forEach(function (k) { if (drop.indexOf(k) === -1) out[k] = obj[k]; });
  return out;
}

// Written for Fushicho: an http(s) URL with a dotted host and an optional
// port, then a path made only of letters, digits and -()@:%_+.~#?&/= (the
// characters Vendetta's pattern allows). Quotes, brackets other than ( ),
// `|`, `*`, `<`, `>` and commas end the URL, so a link in `||spoiler||`,
// `<no embed>`, quotes or [brackets] comes out without them.
const URL_PATH = "[-A-Za-z0-9()@:%_+.~#?&/=]";
const URL_BODY = "https?:\\/\\/[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+(?::\\d{1,5})?(?:[/?#]" + URL_PATH + "*)?";

/**
 * The public prefixes of the Vendetta and Bunny plugin mirrors. Plugins (plugin
 * browsers, sync tools) compare plugin URLs against them to tell a mirrored
 * plugin from one installed straight from its author.
 */
export const PROXY_PREFIX = "https://vd-plugins.github.io/proxy";
export const BUNNY_PROXY_PREFIX = "https://bn-plugins.github.io/vd-proxy";

/**
 * `vendetta.constants`. The links are Fushicho's own (plugins that identify
 * the mod by `GITHUB` see Fushicho); the mirror prefixes are the public ones
 * above. ESCAPE_REGEX matches the characters a RegExp treats specially, for
 * `text.replace(ESCAPE_REGEX, "\\$&")`.
 */
export function makeConstants(): any {
  return {
    HTTP_REGEX: new RegExp("^" + URL_BODY + "$"),
    HTTP_REGEX_MULTI: new RegExp(URL_BODY, "g"),
    ESCAPE_REGEX: /[.*+?^${}()|[\]\\]/g,
    PROXY_PREFIX: PROXY_PREFIX,
    VD_PROXY_PREFIX: PROXY_PREFIX,
    BUNNY_PROXY_PREFIX: BUNNY_PROXY_PREFIX,
    GITHUB: "https://github.com/Demonic1594/fushicho",
    DISCORD_SERVER: "https://discord.com",
  };
}
