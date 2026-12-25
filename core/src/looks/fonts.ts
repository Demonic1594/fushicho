import type { Bridge } from "../bridge";
import type { FetchText } from "../compat/install";
import type { Logger } from "../logger";
import { errorMessage, isPlainObject } from "../util";
import { sha256Hex } from "../compat/sha256";
import { fileLink } from "../themes";
import type { ListedFont } from "./list";

/**
 * The fonts Discord's text and code are drawn in. The loader draws them
 * (CustomFonts.kt): it reads fonts/active.json when Discord starts and puts
 * these files in the place of Discord's own. So a change shows after a restart.
 * Here the files are downloaded, by the loader too, and active.json is written.
 */
const FOLDER = "fonts/";
const ACTIVE = FOLDER + "active.json";
const PACK_LIMIT = 256 * 1024;
export type Use = "text" | "code";
export interface FontFace { file: string; min: number; max: number; italic?: boolean }
export interface FontOn { id: string; name: string; source: string; faces: FontFace[] }
export interface FontsOn { text: FontOn | null; code: FontOn | null }

/** Vendetta's font files name Discord's: "ggsans-SemiboldItalic". Weights by that name. */
const WEIGHTS: Record<string, number> = { Thin: 100, ExtraLight: 200, Light: 300, Normal: 400, Regular: 400, Medium: 500, Semibold: 600, SemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 };

export interface FontDeps {
  bridge: Bridge;
  fetchText: FetchText;
  /** The loader's fonts.download, which may take minutes. */
  download(url: string, path: string, sha256: string | null): Promise<any>;
  /** The key of the fonts the loader started with, "" for Discord's own. */
  shown: string;
  log: Logger;
}

function readActive(text: any): FontsOn {
  const none: FontsOn = { text: null, code: null };
  let json: any;
  try {
    json = JSON.parse(text);
  } catch (_) {
    return none;
  }
  const one = function (f: any): FontOn | null {
    return isPlainObject(f) && typeof f.id === "string" && typeof f.name === "string" && Array.isArray(f.faces) && f.faces.length ? { id: f.id, name: f.name, source: String(f.source || ""), faces: f.faces } : null;
  };
  return isPlainObject(json) && json.v === 1 ? { text: one(json.text), code: one(json.code) } : none;
}
const keyOf = function (on: FontsOn): string { return [on.text ? on.text.id : "", on.code ? on.code.id : ""].join("+").replace(/^\+$/, ""); };

export function createFonts(deps: FontDeps) {
  const bridge = deps.bridge;
  let on: FontsOn | null = null;

  function call(method: string, args: any[]): Promise<any> {
    return bridge.available ? bridge.call.apply(bridge, [method as any].concat(args) as any) : Promise.reject(new Error("The Fushicho app isn't reachable, so fonts can't be changed."));
  }
  function load(): Promise<FontsOn> {
    if (on) return Promise.resolve(on);
    return call("fs.read", [ACTIVE]).then(function (text) {
      if (!on) on = readActive(text);
      return clean(on);
    });
  }
  function store(next: FontsOn): Promise<any> {
    const key = keyOf(next);
    const job = key ? call("fs.write", [ACTIVE, JSON.stringify({ v: 1, key: key, text: next.text, code: next.code })]) : call("fs.delete", [ACTIVE]);
    return job.then(function (written) {
      if (key && written === false) throw new Error("The loader could not write the font's file");
      on = next;
      return clean(next);
    });
  }
  /** Deletes the fonts that are neither chosen nor on screen. Only their room is lost when that fails. */
  function clean(now: FontsOn): Promise<FontsOn> {
    const used = [now.text, now.code].map(function (f) { return f ? f.id : ""; }).concat(deps.shown.split("+"), "active.json");
    return call("fs.list", [FOLDER.slice(0, -1)]).then(function (names: any) {
      const old = (Array.isArray(names) ? names : []).filter(function (n: string, i: number) { return used.indexOf(n) < 0 && names.indexOf(n) === i; });
      return Promise.all(old.map(function (n: string) { return call("fs.delete", [FOLDER + n]); }));
    }).then(function () { return now; }, function (e: unknown) {
      deps.log.warn("old fonts not deleted:", errorMessage(e));
      return now;
    });
  }
  function download(url: string, file: string, sha: string | null): Promise<any> {
    return deps.download(url, FOLDER + file, sha).then(undefined, function (e: unknown) {
      if (/unknown method|aren't available/.test(errorMessage(e))) throw new Error("This Fushicho app is too old for fonts. Install the newest one, then try again.");
      throw e;
    });
  }
  function put(use: Use, font: FontOn | null): Promise<any> {
    return load().then(function (now) { return store(use === "text" ? { text: font, code: now.code } : { text: now.text, code: font }); });
  }

  /** The font files a link leads to: a font itself, or a font file made for Vendetta and Bunny. */
  function readLink(link: string): Promise<{ name: string; files: { url: string; weight: number | null; italic: boolean }[] }> {
    const title = decodeURIComponent(link.replace(/[?#].*$/, "").replace(/^.*\//, "")).replace(/\.[a-z0-9]+$/i, "").replace(/\[.*\]$/, "").replace(/[-_]+/g, " ").trim();
    if (/\.(ttf|otf)([?#].*)?$/i.test(link)) return Promise.resolve({ name: title, files: [{ url: link, weight: null, italic: /italic/i.test(title) }] });
    return deps.fetchText(link, PACK_LIMIT).then(function (text) {
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch (_) {
        /* said below */
      }
      const main = isPlainObject(json) && json.main;
      const files: { url: string; weight: number | null; italic: boolean }[] = [];
      if (isPlainObject(main)) {
        Object.keys(main).forEach(function (name) {
          const m = /^ggsans-([A-Za-z]+?)(Italic)?$/.exec(name);
          const weight = m && WEIGHTS[m[1]];
          if (weight && typeof main[name] === "string" && /^https:\/\//.test(main[name])) files.push({ url: main[name], weight: weight, italic: !!m![2] });
        });
      }
      if (!files.length) throw new Error("That link leads to no font. Use the link of a .ttf or .otf file, or of a font made for Bunny (.json).");
      return { name: String(json.name || title).slice(0, 60), files: files };
    });
  }

  return {
    load: load,
    now: function (): FontsOn | null { return on; },
    /** Whether Discord still draws other fonts than the ones chosen. */
    restartNeeded: function (): boolean { return !!on && keyOf(on) !== deps.shown; },
    use: function (font: ListedFont): Promise<void> {
      return font.faces.reduce(function (before: Promise<any>, f) {
        return before.then(function () { return download(f.url, f.file, f.sha256); });
      }, Promise.resolve()).then(function () {
        return put(font.use, {
          id: font.id, name: font.name, source: "",
          faces: font.faces.map(function (f): FontFace { return f.italic ? { file: FOLDER + f.file, min: f.min, max: f.max, italic: true } : { file: FOLDER + f.file, min: f.min, max: f.max }; }),
        });
      });
    },
    useLink: function (use: Use, typed: string): Promise<string> {
      const entered = String(typed || "").trim();
      if (!/^https:\/\/[^\s/]+\/\S+$/.test(entered)) return Promise.reject(new Error("Enter the link of a font. It starts with https://"));
      const link = fileLink(entered);
      return readLink(link).then(function (found) {
        const id = "own-" + sha256Hex(link).slice(0, 10);
        const faces: FontFace[] = [];
        return found.files.reduce(function (before: Promise<any>, f, i) {
          const file = id + "/" + i + (/\.otf([?#].*)?$/i.test(f.url) ? ".otf" : ".ttf");
          return before.then(function () { return download(f.url, file, null); }).then(function (got) {
            const one = f.weight === null || got.min < got.max;
            const face: FontFace = { file: FOLDER + file, min: one ? got.min : f.weight, max: one ? got.max : f.weight };
            if (f.italic) face.italic = true;
            faces.push(face);
          });
        }, Promise.resolve()).then(function () { return put(use, { id: id, name: found.name || "Your font", source: link, faces: faces }); }).then(function () { return found.name; });
      });
    },
    useOwn: function (use: Use): Promise<void> { return put(use, null); },
  };
}
export type Fonts = ReturnType<typeof createFonts>;
