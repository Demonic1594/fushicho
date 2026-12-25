/**
 * Themes in Discord (Settings > Fushicho > Themes).
 *
 * A theme is read and turned into colours once, when it is picked
 * (colors.ts), from the colour table of the Discord that runs. The result is
 * two files that the next start only has to use:
 *
 *   themes/active.json   colours by name, for Discord's JavaScript. The loader
 *                        hands its text to the core, because the bridge answers
 *                        too late: the colours have to be in Discord's table
 *                        before anything reads it.
 *   themes/native.json   colours by the names of Android's resources, for what
 *                        Discord draws natively, such as messages (the loader).
 *
 * They are written into Discord's own table, so its own functions return them
 * and nothing is wrapped. Discord keeps what it has read from the table, which
 * is why a change needs a restart instead of showing half of it at once.
 */
import type { Logger } from "../logger";
import { httpsUrl, str, type FetchText } from "../compat/install";
import { sha256Hex } from "../compat/sha256";
import { errorMessage } from "../util";
import { makeTheme, readMade, type Made } from "./make";
import { buildColors, nativeColors, readTheme, type Base, type Built, type Definitions, type Hex, type Theme } from "./colors";

const FOLDER = "themes/";
const ACTIVE = FOLDER + "active.json";
const NATIVE = FOLDER + "native.json";
const BASES: Base[] = ["dark", "darker", "midnight", "light"];
const KEY = /^[a-z0-9][a-z0-9-]{0,60}$/;
const TOKEN = /^[A-Z][A-Z0-9_]{0,99}$/;
const HEX = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/;
/** Larger than any theme published so far, by far. */
export const THEME_LIMIT = 512 * 1024;
/** Goes up when colors.ts makes other colours of the same theme: it is built again then. */
const BUILDER = 2;
/** Our names in Discord's list of raw colours. */
const OURS = "FUSHICHO_";

/** `made`: the colours it was made from here. */
export interface ThemeInfo { key: string; name: string; source: string; on: boolean; made?: Made }
/** A theme that was read, but not kept yet. */
export interface ThemeCandidate {
  key: string; name: string; by: string; source: string;
  /** Has colours for Discord's dark looks, for its light one. */
  dark: boolean; light: boolean;
  /** How many of its colours couldn't be read. */
  skipped: number;
  theme: Theme;
  made?: Made;
}
/** Colours to show a theme by. */
export interface Preview { background: Hex; raised: Hex; text: Hex; muted: Hex; link: Hex; accent: Hex }
/**
 * What themes/active.json holds. It is read at every start, so each colour is
 * in it once: `names` has a name's place in `colors` for each of BASES, or -1.
 */
export interface SavedColors { key: string; build: string; colors: Array<Hex | null>; names: Record<string, number[]>; raw: Record<string, Hex> }

export interface ThemesDeps {
  config: { data: { [k: string]: unknown }; save(): void; flush(): Promise<boolean> };
  bridge: { readonly available: boolean; call(method: string, ...args: any[]): Promise<any> };
  /** Calls back with Discord's colour module as soon as it exists, before its users go on. */
  waitFor(callback: (colors: any) => void): void;
  /** The same module, when it is there. */
  find(): any;
  /** The text of themes/active.json as Discord started. */
  text: string | null;
  /** Discord's version: another one has another colour table. */
  build: string;
  safeMode(): boolean;
  log: Logger;
  fetchText: FetchText;
}

const has = function (o: any, k: string): boolean { return Object.prototype.hasOwnProperty.call(o, k); };
const isObject = function (v: any): boolean { return v !== null && typeof v === "object" && !Array.isArray(v); };

function parse(text: any): any {
  try {
    return typeof text === "string" ? JSON.parse(text) : null;
  } catch (_) {
    return null;
  }
}

function onlyColors(from: any): Record<string, Hex> {
  const out: Record<string, Hex> = {};
  if (isObject(from)) Object.keys(from).forEach(function (n) { if (TOKEN.test(n) && typeof from[n] === "string" && HEX.test(from[n])) out[n] = from[n]; });
  return out;
}

/** The colours in themes/active.json, checked; null when it isn't such a file. */
export function readSaved(text: any): SavedColors | null {
  const s = parse(text);
  if (!isObject(s) || s.v !== 1 || typeof s.key !== "string" || !KEY.test(s.key) || typeof s.build !== "string") return null;
  if (!Array.isArray(s.colors) || !isObject(s.names)) return null;
  const colors = s.colors.map(function (c: any) { return typeof c === "string" && HEX.test(c) ? c : null; });
  // The names aren't checked: only Discord's own are looked up in there.
  return { key: s.key, build: s.build, colors: colors, names: s.names, raw: onlyColors(s.raw) };
}
/** A name's colour in there, or undefined for Discord's own. */
export function savedColor(s: SavedColors, name: string, base: Base): Hex | undefined {
  const at = has(s.names, name) && Array.isArray(s.names[name]) ? s.names[name][BASES.indexOf(base)] : -1;
  return (typeof at === "number" && s.colors[at]) || undefined;
}

/** The link of the file itself, when someone copied the link of GitHub's page about it. */
export function fileLink(input: string): string {
  const url = httpsUrl(input, "theme");
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url);
  return m ? "https://raw.githubusercontent.com/" + m[1] + "/" + m[2] + "/" + m[3] : url;
}

function keyFor(name: string, unique: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return (slug || "theme") + "-" + sha256Hex(unique).slice(0, 6);
}

function authorsOf(json: any): string {
  const from = isObject(json.display) ? json.display.authors : json.authors || json.author;
  return (Array.isArray(from) ? from : [from]).map(function (a: any) { return str(isObject(a) ? a.name : a, 40); }).filter(Boolean).slice(0, 5).join(", ");
}

/** The three colours of a theme made here, if they are all there. */
function madeOf(v: any): Made | undefined {
  const made = isObject(v) ? readMade(v) : "";
  return typeof made === "object" ? made : undefined;
}

export function createThemes(deps: ThemesDeps) {
  const config = deps.config;
  const log = deps.log;
  const build = deps.build + "/" + BUILDER;
  /** What was in Discord's table before a theme was written into it. */
  let changed: Array<{ name: string; base: Base; was: any }> = [];
  let gradients: Array<{ of: any; was: any }> = [];
  let changedRaw: Record<string, any> = {};
  /** The colours this run started with, and those the next start gets ("" = Discord's own). */
  let startText = "";
  let nextText = "";
  let saved: SavedColors | null = null;
  let problem = "";
  /** How it went in this run, for the diagnostics. */
  let outcome = "not used in this start";

  // ---------------------------------------------------------------- config
  function state(): { on: string; list: Array<{ key: string; name: string; source: string; made?: Made }> } {
    const t: any = isObject(config.data.themes) ? config.data.themes : {};
    const seen: Record<string, boolean> = Object.create(null);
    const list = (Array.isArray(t.list) ? t.list : []).filter(function (x: any) {
      if (!isObject(x) || typeof x.key !== "string" || !KEY.test(x.key) || typeof x.name !== "string" || seen[x.key]) return false;
      return (seen[x.key] = true);
    }).map(function (x: any) { return { key: x.key, name: str(x.name, 60) || "Unnamed theme", source: str(x.source, 500), made: madeOf(x.made) }; });
    return { on: typeof t.on === "string" && seen[t.on] ? t.on : "", list: list };
  }
  function store(next: { on: string; list: any[] }): Promise<void> {
    const before = config.data.themes;
    config.data.themes = next;
    config.save();
    return config.flush().then(function (ok) {
      if (ok) return;
      config.data.themes = before;
      config.save();
      throw new Error("The choice couldn't be saved.");
    });
  }

  // ---------------------------------------------------------------- files
  const read = function (path: string): Promise<string | null> {
    return deps.bridge.call("fs.read", path).then(function (t: any) { return typeof t === "string" ? t : null; });
  };
  const write = function (path: string, text: string | null): Promise<any> {
    return text === null ? deps.bridge.call("fs.delete", path) : deps.bridge.call("fs.write", path, text);
  };
  function writeBoth(active: string | null, native: string | null): Promise<any> {
    return write(NATIVE, native).then(function () { return write(ACTIVE, active); });
  }
  function load(key: string, name: string): Promise<Theme> {
    return read(FOLDER + key + ".json").then(function (text) {
      const json = parse(text);
      if (!json) throw new Error(name + (text === null ? "'s file is gone." : "'s file can't be read.") + " Add the theme again.");
      return readTheme(json);
    });
  }

  // ---------------------------------------------------------------- Discord's table
  function usable(D: any): boolean { return !!D && isObject(D.SemanticColor) && isObject(D.RawColor); }

  /** Discord's own table, also while a theme is written into it. */
  function table(): { definitions: Definitions; raw: Record<string, Hex> } | null {
    const D = deps.find();
    if (!usable(D)) return null;
    const definitions: Definitions = {};
    Object.keys(D.SemanticColor).forEach(function (name) {
      const d = D.SemanticColor[name];
      const of: any = definitions[name] = {};
      BASES.forEach(function (b) { if (d && d[b] && typeof d[b].raw === "string") of[b] = d[b]; });
    });
    changed.forEach(function (c) { definitions[c.name][c.base] = c.was; });
    const raw: Record<string, Hex> = {};
    Object.keys(D.RawColor).forEach(function (n) { raw[n] = has(changedRaw, n) ? changedRaw[n] : D.RawColor[n]; });
    return { definitions: definitions, raw: raw };
  }

  function undo(D: any): void {
    changed.forEach(function (c) { D.SemanticColor[c.name][c.base] = c.was; });
    Object.keys(changedRaw).forEach(function (n) { D.RawColor[n] = changedRaw[n]; });
    gradients.forEach(function (g) { g.of.gradient = g.was; });
    changed = [];
    changedRaw = {};
    gradients = [];
  }

  /** Writes a theme's colours into Discord's table: all of them, or none. Runs at every start: kept short. */
  function apply(D: any, saved: SavedColors): void {
    if (!usable(D)) {
      outcome = "Discord's colours have another shape";
      log.warn("theme not used: Discord's colours have another shape in this version");
      return;
    }
    const semantic = D.SemanticColor;
    const raw = D.RawColor;
    const names = Object.keys(semantic);
    // A raw colour under a name of ours, not listed among Discord's.
    const named = function (name: string, value: any): string {
      if (!has(raw, OURS + name)) Object.defineProperty(raw, OURS + name, { value: value, enumerable: false, configurable: true, writable: true });
      return OURS + name;
    };
    const rawChanges = Object.keys(saved.raw).length > 0;
    let count = 0;
    try {
      // One entry per colour; the names that have it share it, as Discord never changes one.
      const entries = saved.colors.map(function (c) {
        return c && { raw: named(c.slice(1, 7), c.slice(0, 7)), opacity: c.length > 7 ? parseInt(c.slice(7), 16) / 255 : 1 };
      });
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const d = semantic[name];
        if (!d) continue;
        const places = has(saved.names, name) && Array.isArray(saved.names[name]) ? saved.names[name] : null;
        if (!places && !rawChanges) continue;
        let colored = false;
        for (let b = 0; b < BASES.length; b++) {
          const base = BASES[b];
          const own = d[base];
          if (!own || typeof own.raw !== "string") continue;
          let entry: any = places && typeof places[b] === "number" ? entries[places[b]] : null;
          if (entry) colored = true;
          // The theme changes the raw colour this draws from, but not this: it keeps Discord's.
          else if (rawChanges && has(saved.raw, own.raw) && has(raw, own.raw)) entry = Object.assign({}, own, { raw: named("KEEP_" + own.raw, raw[own.raw]) });
          if (!entry) continue;
          d[base] = entry;
          if (d[base] !== entry) throw new Error(name + " can't be changed");
          changed.push({ name: name, base: base, was: own });
        }
        if (!colored) continue;
        count++;
        // Nitro's gradient themes would show through in some places only.
        if (d.gradient) {
          gradients.push({ of: d, was: d.gradient });
          delete d.gradient;
        }
      }
      Object.keys(saved.raw).forEach(function (n) {
        if (!has(raw, n)) return;
        const was = raw[n];
        raw[n] = saved.raw[n];
        if (raw[n] !== saved.raw[n]) throw new Error(n + " can't be changed");
        changedRaw[n] = was;
      });
      outcome = count + " of " + names.length + " colours";
      log.info("theme " + saved.key + ": " + outcome + " changed");
    } catch (e) {
      try {
        undo(D);
      } catch (_) {
        /* what can't be written can't be put back either: nothing was changed there */
      }
      outcome = "Discord's colours can't be changed";
      log.warn("theme not used: Discord's colours can't be changed in this version:", e);
    }
  }

  // ---------------------------------------------------------------- building
  /** Both files' texts for a theme. Throws, in plain words, when Discord can't be shown in it. */
  function make(key: string, theme: Theme): { active: string; native: string } {
    const t = table();
    if (!t) throw new Error("Discord's colours weren't found in this version, so themes don't work in it yet.");
    const colors: Hex[] = [];
    const placeOf: Record<Hex, number> = {};
    const names: SavedColors["names"] = {};
    const native: { names: Record<string, Hex>; raw: Record<string, Record<string, Hex>> } = { names: {}, raw: {} };
    let count = 0;
    let why = "";
    BASES.forEach(function (base, i) {
      const b: Built = buildColors(theme, base, t.definitions, t.raw);
      Object.keys(b.colors).forEach(function (name) {
        const c = b.colors[name];
        if (!has(placeOf, c)) placeOf[c] = colors.push(c) - 1;
        (names[name] || (names[name] = [-1, -1, -1, -1]))[i] = placeOf[c];
      });
      count += b.count;
      why = why || b.problem;
      const n = b.count ? nativeColors(theme, b.colors, base, t.definitions) : { names: {}, raw: {} };
      Object.assign(native.names, n.names);
      native.raw[base] = n.raw;
    });
    if (!count) throw new Error(why || "None of this theme's colours exist in this Discord.");
    // Raw colours are one list for all of Discord's looks: only what is the same in the theme's.
    const raw: Record<string, Hex> = {};
    const sides = [theme.dark, theme.light].filter(function (s) { return s !== null; });
    Object.keys(sides[0]!.raw).forEach(function (n) {
      const c = sides[0]!.raw[n];
      if (HEX.test(c) && has(t.raw, n) && sides.every(function (s) { return s!.raw[n] === c; })) raw[n] = c;
    });
    return {
      active: JSON.stringify({ v: 1, key: key, build: build, colors: colors, names: names, raw: raw }),
      native: JSON.stringify({ v: 1, key: key, names: native.names, raw: native.raw }),
    };
  }

  /** Makes `key` the theme of the next start; what was there stays when any of it fails. */
  function choose(key: string): Promise<void> {
    const s = state();
    const item = s.list.filter(function (x) { return x.key === key; })[0];
    if (!item) return Promise.reject(new Error("That theme isn't here any more."));
    return load(key, item.name).then(function (theme) {
      const made = make(key, theme);
      return Promise.all([read(ACTIVE), read(NATIVE)]).then(function (old) {
        return writeBoth(made.active, made.native).then(function () {
          return s.on === key ? undefined : store({ on: key, list: s.list });
        }).then(function () {
          nextText = made.active;
          saved = readSaved(made.active);
          problem = "";
        }, function (e) {
          const back = function () { throw e; };
          return writeBoth(old[0], old[1]).then(back, back);
        });
      });
    });
  }
  function chooseNone(): Promise<void> {
    return store({ on: "", list: state().list }).then(function () {
      nextText = "";
      saved = null;
      problem = "";
      return writeBoth(null, null);
    }).then(function () {}, function (e) {
      // The choice is saved: files of a theme that isn't on are never used.
      if (state().on) throw e;
      log.warn("the files of the last theme weren't deleted:", e);
    });
  }

  // One at a time: two quick taps must not write each other's files.
  let last: Promise<any> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = last.then(work, work);
    last = run.then(function () {}, function () {});
    return run;
  }

  return {
    /** Before Discord's code runs. */
    start: function (): void {
      const s = state();
      if (!s.on || deps.safeMode()) return;
      saved = readSaved(deps.text);
      if (!saved || saved.key !== s.on) {
        saved = null; // afterStart() makes it again
        return;
      }
      startText = nextText = deps.text as string;
      const colors = saved;
      deps.waitFor(function (D) { apply(D, colors); });
    },

    /** Once Discord runs: builds the theme again when its colours are missing or from another version. */
    afterStart: function (): Promise<void> {
      return inTurn(function () {
        const s = state();
        if (!s.on || deps.safeMode() || (saved && saved.build === build)) return Promise.resolve();
        const updated = saved !== null;
        return choose(s.on).then(function () {
          log.info("theme " + s.on + ": colours made again for the next start");
          // It is on already, only a few colours may differ: no reason to ask for a restart.
          if (updated) startText = nextText;
        }, function (e) {
          problem = errorMessage(e);
          log.warn("theme " + s.on + " couldn't be made again:", problem);
        });
      });
    },

    list: function (): ThemeInfo[] {
      const s = state();
      return s.list.map(function (x) {
        const t: ThemeInfo = { key: x.key, name: x.name, source: x.source, on: x.key === s.on };
        if (x.made) t.made = x.made;
        return t;
      });
    },
    restartNeeded: function (): boolean { return startText !== nextText; },
    /** The theme that is on and how it went, for the diagnostics; "" when none is. */
    describe: function (): string {
      const s = state();
      const t = s.list.filter(function (x) { return x.key === s.on; })[0];
      return t ? t.name + " (" + t.key + "), " + outcome + (problem ? "; " + problem : "") : "";
    },
    /** A theme that is kept. */
    read: function (key: string): Promise<Theme> {
      const t = state().list.filter(function (x) { return x.key === key; })[0];
      return t ? load(key, t.name) : Promise.reject(new Error("That theme isn't here any more."));
    },
    /** Why the theme that is on doesn't show, or "". */
    problem: function (): string { return problem; },

    /** Reads a theme from a link or from its text, without keeping it. */
    check: function (input: string): Promise<ThemeCandidate> {
      const typed = String(input || "").trim();
      const pasted = typed.charAt(0) === "{";
      return Promise.resolve().then(function () {
        if (!typed) throw new Error("Enter a theme's link, or paste the theme itself.");
        return pasted ? "" : fileLink(typed);
      }).then(function (source) {
        return (pasted ? Promise.resolve(typed) : deps.fetchText(source, THEME_LIMIT)).then(function (text) {
          if (text.length > THEME_LIMIT) throw new Error("That is too long for a theme.");
          if (/^\s*</.test(text)) throw new Error("That link leads to a web page, not to a theme. Copy the link of the theme's .json file.");
          const json = parse(text.replace(/^\ufeff/, ""));
          if (!json) throw new Error("This can't be read: a theme is a JSON file, and this isn't one, or a part is missing.");
          const theme = readTheme(json);
          return {
            key: source ? keyFor(source.replace(/^.*\//, "").replace(/\.json5?$/i, ""), source) : keyFor(theme.name, text),
            name: theme.name, by: authorsOf(json), source: source, dark: !!theme.dark, light: !!theme.light, skipped: theme.skipped, theme: theme,
          };
        });
      });
    },
    /** A theme from three colours (make.ts), not kept yet; `key` is the one it takes the place of. */
    make: function (name: string, colors: Made, key: string): ThemeCandidate {
      const theme = readTheme(makeTheme(name.trim().slice(0, 60) || "My theme", colors));
      return { key: key || keyFor(theme.name, "made " + Date.now()), name: theme.name, by: "", source: "", dark: true, light: true, skipped: 0, theme: theme, made: colors };
    },
    /** How a theme looks on one of Discord's looks; null when it has no colours for it, or none that can be read. */
    preview: function (theme: Theme, base: Base): Preview | null {
      const t = table();
      const b = t && buildColors(theme, base, t.definitions, t.raw);
      if (!t || !b || !b.count) return null;
      const c = function (name: string): Hex {
        const d = t.definitions[name] && t.definitions[name][base];
        return has(b.colors, name) ? b.colors[name] : (d && t.raw[d.raw]) || "#888888";
      };
      return { background: c("CHANNEL_BACKGROUND_DEFAULT"), raised: c("BACKGROUND_SURFACE_HIGH"), text: c("TEXT_DEFAULT"), muted: c("TEXT_MUTED"), link: c("TEXT_LINK"), accent: c("CONTROL_PRIMARY_BACKGROUND_DEFAULT") };
    },
    /** Keeps a theme. The same link again replaces the one from before. Returns its key. */
    add: function (c: ThemeCandidate): Promise<string> {
      return inTurn(function () {
        return write(FOLDER + c.key + ".json", JSON.stringify(c.theme)).then(function () {
          const s = state();
          const item: any = { key: c.key, name: c.name, source: c.source };
          if (c.made) item.made = c.made;
          const at = s.list.map(function (x) { return x.key; }).indexOf(c.key);
          if (at < 0) s.list.push(item);
          else s.list[at] = item;
          return store(s).then(function () { return s.on === c.key ? choose(c.key) : undefined; });
        }).then(function () { return c.key; });
      });
    },
    /** Picks the theme for the next start; "" is Discord's own look. */
    use: function (key: string): Promise<void> { return inTurn(function () { return key ? choose(key) : chooseNone(); }); },
    remove: function (key: string): Promise<void> {
      return inTurn(function () {
        return (state().on === key ? chooseNone() : Promise.resolve()).then(function () {
          const s = state();
          return store({ on: s.on, list: s.list.filter(function (x) { return x.key !== key; }) });
        }).then(function () { return write(FOLDER + key + ".json", null); }).then(function () {});
      });
    },
  };
}
export type Themes = ReturnType<typeof createThemes>;
