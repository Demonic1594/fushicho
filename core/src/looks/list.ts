import type { FetchText } from "../compat/install";
import { isPlainObject } from "../util";

/**
 * The lists of themes, fonts and icon packs that can be browsed
 * (looks/index.json in this repository, made by core/scripts/looks.mjs). It
 * holds links to what other people publish. Read when a page needs it, once
 * per session.
 */
export const LOOKS_URL = "https://raw.githubusercontent.com/Demonic1594/fushicho/main/looks/";
const LIMIT = 512 * 1024;

/** `colors`: its background and accent, to see which is which. */
export interface ListedTheme { name: string; by: string; url: string; colors: string[] }
export interface Face { url: string; file: string; size: number; sha256: string; min: number; max: number; italic?: boolean }
export interface ListedFont { id: string; name: string; about: string; use: "text" | "code"; licence: string; faces: Face[] }
export interface ListedPack { id: string; name: string; about: string; by: string; from: string; repo: string; size: number; sha256: string; samples: string[] }
export interface Lists { themes: ListedTheme[]; fonts: ListedFont[]; icons: ListedPack[] }

const text = function (v: any): boolean { return typeof v === "string" && v.length > 0 && v.length < 300; };
const link = function (v: any): boolean { return text(v) && /^https:\/\/[^\s]+$/.test(v); };
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{64}$/;

function readLists(json: string): Lists {
  const all = JSON.parse(json);
  if (!isPlainObject(all) || all.v !== 1) throw new Error("The list is made for a newer Fushicho.");
  const list = function (v: any, ok: (x: any) => boolean): any[] { return Array.isArray(v) ? v.filter(function (x) { return isPlainObject(x) && ok(x); }) : []; };
  const some = function (v: any, ok: (x: any) => boolean): any[] { return Array.isArray(v) ? v.filter(ok).slice(0, 4) : []; };
  return {
    themes: list(all.themes, function (t) { return text(t.name) && text(t.by) && link(t.url); }).map(function (t) { return Object.assign({}, t, { colors: some(t.colors, function (c) { return /^#[0-9a-f]{6}$/i.test(c); }) }); }),
    fonts: list(all.fonts, function (f) {
      return ID.test(f.id) && text(f.name) && text(f.about) && (f.use === "text" || f.use === "code") && text(f.licence) && Array.isArray(f.faces) && f.faces.length > 0 &&
        f.faces.every(function (x: any) { return isPlainObject(x) && link(x.url) && /^[a-z0-9-]+\/[a-z0-9-]+\.(ttf|otf)$/.test(x.file) && SHA.test(x.sha256) && x.size > 0 && x.min >= 1 && x.max >= x.min; });
    }),
    icons: list(all.icons, function (p) { return ID.test(p.id) && text(p.name) && text(p.about) && text(p.by) && text(p.from) && text(p.repo) && SHA.test(p.sha256); }).map(function (p) { return Object.assign({}, p, { samples: some(p.samples, link) }); }),
  };
}

export function createLists(fetchText: FetchText) {
  let lists: Lists | null = null;
  let loading: Promise<Lists> | null = null;
  return {
    /** What was read, or null. */
    now: function (): Lists | null { return lists; },
    load: function (): Promise<Lists> {
      if (lists) return Promise.resolve(lists);
      if (!loading) {
        loading = fetchText(LOOKS_URL + "index.json", LIMIT).then(readLists).then(function (l) { return (lists = l); });
        const done = function (): void { loading = null; };
        loading.then(done, done);
      }
      return loading;
    },
  };
}
export type LookLists = ReturnType<typeof createLists>;
