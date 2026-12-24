import { G } from "../env";
import { errorMessage, later, setOwn } from "../util";
import { sha256Hex, utf8Length } from "./sha256";
import { scanUses } from "./uses";

/**
 * Installing a Vendetta-format plugin as an ordinary Fushicho plugin file.
 *
 * A Vendetta plugin is a folder URL holding `manifest.json` and a bundle
 * (`index.js`, or the manifest's `main`). Fushicho fetches both, checks
 * them, and writes one file, `plugins/vd-<slug>.js`, that wraps the bundle in
 * a function and hands it to `fushicho.vendetta.define`. The loader runs that
 * file like any plugin at the next start; nothing downloaded is evaluated at
 * run time, and nothing updates by itself: an update is fetched, shown, and
 * written only when asked for.
 *
 * Checks: https only, no credentials, query or fragment in the URL; size caps
 * on both files; the manifest's fields; the bundle's SHA-256 against the
 * manifest's `hash` when it has one; and the bundle must compile as a
 * function body (compiled, never run), which also means it can't reach out of
 * the wrapper. Where the engine can't confirm that (no runtime compiler, or
 * one that doesn't parse a body on its own), the install shows a warning.
 */

export const LIMITS = { url: 512, manifest: 64 * 1024, code: 2 * 1024 * 1024 };

export const PLUGIN_ID_PREFIX = "vd.";
export const FILE_PREFIX = "plugins/vd-";
export const STORAGE_DIR = "vendetta/storage/";

export interface VdManifest {
  name: string;
  description: string;
  authors: Array<{ name: string; id?: string }>;
  main: string;
  hash?: string;
  version?: string;
  vendetta?: { icon?: string; original?: string };
  /** Other fields its author put there (text, numbers and yes/no), which only the plugin itself reads. */
  [other: string]: unknown;
}

const MAX_OTHER_FIELDS = 20;

export interface VdMeta {
  id: string;
  slug: string;
  source: string;
  hash: string;
  size: number;
  manifest: VdManifest;
  installedAt: string;
}

export interface Candidate extends VdMeta {
  file: string;
  code: string;
  wrapper: string;
  /** Shown as the version: the manifest's `version`, else the first 8 characters of the hash. */
  version: string;
  warnings: string[];
  /** What a search of the code's text found (uses.ts), as lines for the preview. */
  uses: string[];
}

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Checks a link that someone typed or pasted. Throws an Error a user can read.
 * `what` is "plugin" or "theme"; `trim` may change the link before its path is checked.
 */
export function httpsUrl(input: unknown, what: string, trim?: (url: string) => string): string {
  if (typeof input !== "string") fail("Enter the " + what + "'s URL.");
  let url = (input as string).trim();
  if (!url) fail("Enter the " + what + "'s URL.");
  if (url.length > LIMITS.url) fail("That URL is too long.");
  if (/[\s\u0000-\u001f\u007f]/.test(url)) fail("The URL can't contain spaces or control characters.");
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(url);
  if (!scheme) fail("The URL must start with https://");
  if (scheme![1].toLowerCase() !== "https") fail("Only https:// URLs are allowed.");
  url = "https://" + url.slice(scheme![0].length);
  if (/[?#]/.test(url)) fail("The URL can't have a query (?) or a fragment (#).");
  // A URL parser turns "\\" into "/" and "%2e%2e" into "..": the folder fetched
  // must be the folder shown.
  if (/\\|%(?:2e|2f|5c)/i.test(url)) fail("That URL's path doesn't look right.");
  if (trim) url = trim(url);
  const rest = url.slice("https://".length);
  const slash = (rest + "/").indexOf("/");
  const host = rest.slice(0, slash);
  if (host.indexOf("@") !== -1) fail("The URL can't contain a user name or password.");
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:\d{1,5})?$/.test(host)) fail("That URL's host doesn't look right.");
  // A named host: an address like 192.168.1.2 isn't one (no top-level domain is all digits).
  if (/\.\d+(:\d{1,5})?$/.test(host)) fail("Use the " + what + "'s web address, not an IP address.");
  const path = rest.slice(slash + 1);
  const segments = path.split("/");
  for (let i = 0; i < segments.length; i++) {
    const last = i === segments.length - 1;
    if ((segments[i] === "" && !last) || segments[i] === "." || segments[i] === "..") fail("That URL's path doesn't look right.");
  }
  return "https://" + host.toLowerCase() + "/" + path;
}

/** Checks and normalises a plugin URL to its folder form (ending in "/"). Throws an Error a user can read. */
export function normalizeSource(input: unknown): string {
  return httpsUrl(input, "plugin", function (url) {
    url = url.replace(/(?:manifest\.json|index\.js)$/i, "");
    return url.charAt(url.length - 1) === "/" ? url : url + "/";
  });
}

/** A file-name-safe, stable name for a source: its last folder name and a short hash of the whole URL. */
export function slugFor(source: string): string {
  const parts = source.replace(/\/+$/, "").split("/");
  let last = parts.length > 3 ? parts[parts.length - 1] : "";
  last = last.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return (last || "plugin") + "-" + sha256Hex(source).slice(0, 6);
}

/** Text from someone else's file: one line, at most `max` characters; "" when it isn't text. */
export function str(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const s = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
  return s.length > max ? s.slice(0, max) : s;
}

const KNOWN_FIELDS = ["name", "description", "authors", "main", "hash", "version", "vendetta"];

/** Checks a parsed manifest.json; returns a clean copy: the known fields, checked, and a few simple other ones. Throws a readable Error. */
export function checkManifest(raw: unknown): VdManifest {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("manifest.json is not a JSON object.");
  const m = raw as Record<string, any>;
  const name = str(m.name, 100);
  if (!name) fail("manifest.json has no name.");
  const out: VdManifest = { name: name, description: str(m.description, 500), authors: [], main: "index.js" };
  if (m.authors !== undefined) {
    if (!Array.isArray(m.authors)) fail("manifest.json: authors must be a list.");
    for (let i = 0; i < m.authors.length && out.authors.length < 20; i++) {
      const a = m.authors[i];
      if (typeof a === "string") {
        if (str(a, 100)) out.authors.push({ name: str(a, 100) });
      } else if (a && typeof a === "object" && str(a.name, 100)) {
        const entry: { name: string; id?: string } = { name: str(a.name, 100) };
        if (typeof a.id === "string" && /^\d{1,25}$/.test(a.id)) entry.id = a.id;
        out.authors.push(entry);
      }
    }
  }
  // Empty means index.js, as in Vendetta.
  if (m.main !== undefined && m.main !== null && m.main !== "") {
    const main = typeof m.main === "string" ? m.main.replace(/^\.\//, "") : "";
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\.js$/.test(main) || main.length > 200) {
      fail("manifest.json: main must be a .js file inside the plugin's folder.");
    }
    out.main = main;
  }
  if (m.hash !== undefined && m.hash !== null && m.hash !== "") {
    if (typeof m.hash !== "string" || !/^[0-9a-fA-F]{64}$/.test(m.hash)) fail("manifest.json: hash must be a SHA-256 in hex.");
    out.hash = m.hash.toLowerCase();
  }
  if (typeof m.version === "string" && str(m.version, 40)) out.version = str(m.version, 40);
  if (m.vendetta && typeof m.vendetta === "object") {
    const v: { icon?: string; original?: string } = {};
    if (str(m.vendetta.icon, 100)) v.icon = str(m.vendetta.icon, 100);
    if (str(m.vendetta.original, 300)) v.original = str(m.vendetta.original, 300);
    out.vendetta = v;
  }
  let others = 0;
  Object.keys(m).forEach(function (k) {
    // "authors" and the like that were left out above for being malformed stay out.
    if (KNOWN_FIELDS.indexOf(k) !== -1 || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(k) || others >= MAX_OTHER_FIELDS) return;
    const v = m[k];
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return;
    others++;
    setOwn(out, k, typeof v === "string" ? str(v, 500) : v);
  });
  return out;
}

export type FetchText = (url: string, limit: number) => Promise<string>;

/** How long one download may take: React Native's own requests on Android wait for ever. */
export const DOWNLOAD_LIMIT_MS = 60000;

/**
 * GET a URL as text with React Native's fetch: https only (also after
 * redirects), status 2xx, at most `limit` bytes, given up after DOWNLOAD_LIMIT_MS.
 */
export function makeFetchText(fetchFn?: any): FetchText {
  return function (url, limit) {
    const doFetch = fetchFn || G.fetch;
    if (typeof doFetch !== "function") return Promise.reject(new Error("This Discord has no fetch."));
    const init: any = { method: "GET", headers: { "Cache-Control": "no-cache" } };
    let controller: any = null;
    try {
      if (typeof G.AbortController === "function") {
        controller = new G.AbortController();
        init.signal = controller.signal;
      }
    } catch (_) {
      controller = null;
    }
    let cancel = function () {};
    const tooLong = new Promise<string>(function (_resolve, reject) {
      cancel = later(function () {
        reject(new Error(url + " took too long to answer."));
        try {
          if (controller) controller.abort();
        } catch (_) {
          /* it is ignored from now on anyway */
        }
      }, DOWNLOAD_LIMIT_MS);
    });
    const download = Promise.resolve().then(function () {
      return doFetch(url, init);
    }).then(function (res: any) {
      if (!res) fail("No answer from " + url);
      const status = res.status;
      const ok = typeof res.ok === "boolean" ? res.ok : typeof status === "number" && status >= 200 && status < 300;
      if (!ok) fail(url + " answered with status " + String(status));
      if (typeof res.url === "string" && res.url && !/^https:\/\//i.test(res.url)) fail(url + " was redirected away from https.");
      // Refuse a body that says it is too big before reading it into memory.
      let declared: unknown;
      try {
        declared = res.headers && typeof res.headers.get === "function" ? res.headers.get("content-length") : null;
      } catch (_) {
        declared = null;
      }
      if (typeof declared === "string" && /^\d+$/.test(declared) && Number(declared) > limit) {
        fail(url + " is larger than " + Math.round(limit / 1024) + " KiB.");
      }
      return res.text();
    }).then(function (text: unknown) {
      if (typeof text !== "string") fail(url + " didn't return text.");
      if (utf8Length(text as string) > limit) fail(url + " is larger than " + Math.round(limit / 1024) + " KiB.");
      return text as string;
    });
    return Promise.race([download, tooLong]).then(function (text) {
      cancel();
      return text;
    }, function (e: unknown) {
      cancel();
      throw e;
    });
  };
}

/** The bundle as it goes into the wrapper: a BOM, a #! line, leading whitespace and comments removed (it follows `return `). */
export function codeBody(code: string): string {
  const n = code.length;
  let i = code.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (code.charAt(i) === "#" && code.charAt(i + 1) === "!") {
    i = code.indexOf("\n", i);
    if (i === -1) return "";
  }
  // Leading comments go too: after `return `, a line comment would end the statement.
  // By position: cutting the string at each comment copies all of it every time in Hermes.
  for (;;) {
    while (i < n && isSpace(code.charCodeAt(i))) i++;
    const next = code.charAt(i) === "/" ? code.charAt(i + 1) : "";
    if (next === "/") {
      while (i < n && !isLineEnd(code.charCodeAt(i))) i++;
    } else if (next === "*") {
      const end = code.indexOf("*/", i + 2);
      if (end === -1) return code.slice(i); // unterminated: the compile check reports it
      i = end + 2;
    } else {
      return code.slice(i);
    }
  }
}

function isSpace(c: number): boolean {
  return c === 32 || (c >= 9 && c <= 13) || (c >= 160 && /\s/.test(String.fromCharCode(c)));
}

function isLineEnd(c: number): boolean {
  return c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
}

/** True when this engine's Function() parses a body on its own, as the language requires (V8 does; Discord's Hermes is unverified). */
let bodyContained: boolean | null = null;
function engineContainsBodies(F: FunctionConstructor): boolean {
  if (bodyContained !== null) return bodyContained;
  try {
    // A body that closes the function early. An engine that builds
    // "(function anonymous() {" + body + "})" and compiles that accepts it.
    F("return 0 } + function () { return 0");
    bodyContained = false;
  } catch (_) {
    bodyContained = true;
  }
  return bodyContained;
}

/**
 * The parameters of the function around a plugin's code: its `vendetta`
 * object, then timer functions that compat/guard.ts tracks for the plugin
 * (they shadow the global ones inside its code only), so timers it leaves
 * running are cleared when it stops. Files written before these existed
 * take only `vendetta`.
 */
export const FACTORY_PARAMS = ["vendetta", "setTimeout", "setInterval", "clearTimeout", "clearInterval"];

export const UNCHECKED_WARNING = "This Discord can't compile the plugin's code ahead of time, so code that would run outside its wrapper (also while the plugin is off) can't be ruled out. Uninstall it, rather than only turning it off, if you stop trusting it.";

/**
 * Compiles (never runs) the wrapper's function body: `error` when the code
 * isn't a function body (it would break out of its wrapper, or isn't
 * JavaScript), `warning` when this engine can't tell (no runtime compiler,
 * or one that doesn't parse a function body on its own).
 */
export function compileCheck(code: string): { error: string | null; warning: string | null } {
  const body = "return " + codeBody(code) + "\n";
  let F: FunctionConstructor;
  try {
    F = Function;
    F.apply(null, FACTORY_PARAMS.concat([body]));
  } catch (e) {
    const name = e && (e as Error).name;
    if (name === "SyntaxError") return { error: errorMessage(e), warning: null };
    return { error: null, warning: UNCHECKED_WARNING };
  }
  return { error: null, warning: engineContainsBodies(F) ? null : UNCHECKED_WARNING };
}

function headerLine(v: string): string {
  return v.replace(/[\r\n\u2028\u2029]+/g, " ").slice(0, 200);
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/** The text of plugins/vd-<slug>.js. */
export function buildWrapper(meta: VdMeta, code: string, version: string): string {
  const m = meta.manifest;
  return [
    "// @name " + headerLine(m.name),
    "// @version " + headerLine(version),
    "// @description " + headerLine((m.description ? m.description + " " : "") + "(Vendetta plugin)"),
    "// @id " + meta.id,
    "// Vendetta-format plugin installed by Fushicho from " + headerLine(meta.source),
    "// sha256 " + meta.hash + ". An update replaces this whole file: don't edit it.",
    "(function () {",
    "  if (typeof fushicho === \"undefined\" || !fushicho.vendetta) return;",
    "  fushicho.vendetta.define(" + jsonForScript(meta) + ", function (" + FACTORY_PARAMS.join(", ") + ") {",
    "return " + codeBody(code),
    "  });",
    "})();",
    "",
  ].join("\n");
}

export function versionOf(manifest: VdManifest, hash: string): string {
  return manifest.version || hash.slice(0, 8);
}

/** Fetches and checks a plugin; nothing is written. */
export function fetchCandidate(input: unknown, fetchText: FetchText, now?: () => string): Promise<Candidate> {
  let source: string;
  try {
    source = normalizeSource(input);
  } catch (e) {
    return Promise.reject(e);
  }
  let manifest: VdManifest;
  return fetchText(source + "manifest.json", LIMITS.manifest).then(function (text) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      fail("manifest.json is not valid JSON.");
    }
    manifest = checkManifest(parsed);
    return fetchText(source + manifest.main, LIMITS.code);
  }).then(function (code) {
    if (!codeBody(code)) fail("The plugin's code is empty.");
    const hash = sha256Hex(code);
    const warnings: string[] = [];
    if (manifest.hash && manifest.hash !== hash) {
      fail("The downloaded code doesn't match the hash in manifest.json (the plugin may be changing right now; try again later).");
    }
    if (!manifest.hash) warnings.push("manifest.json has no hash, so the download can't be checked against it.");
    const compiled = compileCheck(code);
    if (compiled.error) fail("The plugin's code can't be read as a Vendetta plugin: " + compiled.error);
    if (compiled.warning) warnings.push(compiled.warning);
    const slug = slugFor(source);
    const meta: VdMeta = {
      id: PLUGIN_ID_PREFIX + slug,
      slug: slug,
      source: source,
      hash: hash,
      size: utf8Length(code),
      manifest: manifest,
      installedAt: now ? now() : new Date().toISOString(),
    };
    const version = versionOf(manifest, hash);
    return {
      id: meta.id, slug: slug, source: source, hash: hash, size: meta.size, manifest: manifest, installedAt: meta.installedAt,
      file: FILE_PREFIX + slug + ".js",
      code: code,
      wrapper: buildWrapper(meta, code, version),
      version: version,
      warnings: warnings,
      uses: scanUses(code),
    };
  });
}

/** Checks the metadata a wrapper file passed to define(); null when it isn't usable. */
export function checkMeta(raw: unknown): VdMeta | null {
  if (raw === null || typeof raw !== "object") return null;
  const m = raw as Record<string, any>;
  if (typeof m.slug !== "string" || !/^[a-z0-9-]{1,60}$/.test(m.slug)) return null;
  if (m.id !== PLUGIN_ID_PREFIX + m.slug) return null;
  if (typeof m.source !== "string" || m.source.indexOf("https://") !== 0) return null;
  if (typeof m.hash !== "string" || !/^[0-9a-f]{64}$/.test(m.hash)) return null;
  let manifest: VdManifest;
  try {
    manifest = checkManifest(m.manifest);
  } catch (_) {
    return null;
  }
  return {
    id: m.id, slug: m.slug, source: m.source, hash: m.hash, manifest: manifest,
    size: typeof m.size === "number" ? m.size : 0,
    installedAt: typeof m.installedAt === "string" ? m.installedAt : "",
  };
}
