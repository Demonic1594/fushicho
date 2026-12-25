import type { Bridge } from "../bridge";
import { sha256Hex } from "../compat/sha256";
import type { FetchText } from "../compat/install";
import type { Logger } from "../logger";
import type { Storage } from "../storage";
import { errorMessage, isPlainObject } from "../util";
import { LOOKS_URL, type ListedPack } from "./list";

/**
 * Icon packs: other pictures in the place of Discord's. A pack is a folder in
 * its author's repository with pictures named like Discord's, as made for the
 * Themes+ plugin. React Native asks a function per picture where it is; ours
 * answers for the pictures the pack has. They come from the author's repository
 * the first time and from the phone's picture cache after that.
 */
const SAVED = "looks/icons.json";
const LIMIT = 256 * 1024;
/** Where an asset of Discord's lives: "/assets/design/…/images" and "BellIcon". */
const ASSETS = "/assets/";

interface Pack { base: string; ends: Record<string, string>; count: number }
export interface IconDeps {
  bridge: Bridge;
  fetchText: FetchText;
  /** { icons: { id, name } } */
  storage: Storage;
  /** Calls back with React Native's module resolveAssetSource once it is there. */
  waitFor(callback: (found: any) => void): void;
  safeMode(): boolean;
  log: Logger;
}

function readPack(text: string): Pack {
  const json = JSON.parse(text);
  if (!isPlainObject(json) || json.v !== 1 || !isPlainObject(json.files) || !/^https:\/\/\S+\/$/.test(json.base)) throw new Error("The pack's list can't be read.");
  const ends: Record<string, string> = Object.create(null);
  let count = 0;
  Object.keys(json.files).forEach(function (folder) {
    const byEnd = json.files[folder];
    Object.keys(byEnd).forEach(function (end) {
      if (!/^(@\d(\.\d)?x)?\.(png|webp)$/.test(end)) return;
      String(byEnd[end]).split(",").forEach(function (name) {
        ends[(folder ? folder + "/" : "") + name] = end;
        count++;
      });
    });
  });
  if (!count) throw new Error("The pack has no pictures.");
  return { base: json.base, ends: ends, count: count };
}

export function createIcons(deps: IconDeps) {
  const bridge = deps.bridge;
  let pack: Pack | null = null;
  /** React Native's list of functions to ask, once it is there; ours is on it from the first pack on. */
  let resolver: any = null;
  let listening = false;
  let problem = "";
  /** Answers so far, by asset: this runs each time Discord draws a picture. */
  let known: Map<any, any> = new Map();

  function source(p: Pack, asset: any): any {
    const place: any = asset && asset.httpServerLocation;
    if (typeof place !== "string" || place.slice(0, ASSETS.length) !== ASSETS || typeof asset.name !== "string") return null;
    const path = place.slice(ASSETS.length) + "/" + asset.name;
    const end = p.ends[path];
    if (!end) return null;
    const scale = /^@([\d.]+)x/.exec(end);
    return { __packager_asset: true, width: asset.width, height: asset.height, scale: scale ? Number(scale[1]) : 1, uri: p.base + path.split("/").map(encodeURIComponent).join("/") + end };
  }
  function answer(of: any): any {
    if (!pack) return null;
    try {
      const asset = of && of.asset;
      let s = known.get(asset);
      if (s === undefined) {
        s = source(pack, asset);
        known.set(asset, s);
      }
      return s;
    } catch (_) {
      return null; // Discord's own picture
    }
  }
  function show(p: Pack | null): void {
    pack = p;
    known = new Map();
    if (p) listen();
  }
  function listen(): void {
    if (listening || !resolver) return;
    listening = true;
    resolver.addCustomSourceTransformer(answer);
  }
  const chosen = function (): { id: string; name: string } | null {
    const c: any = deps.storage.get("icons");
    return isPlainObject(c) && typeof c.id === "string" && typeof c.name === "string" ? { id: c.id, name: c.name } : null;
  };

  return {
    /** The pack that was picked, or null for Discord's own icons. */
    chosen: chosen,
    problem: function (): string { return problem; },
    describe: function (): string {
      const c = chosen();
      return c ? c.name + (pack ? ", " + pack.count + " pictures" + (listening ? "" : ", but Discord's way to them wasn't found") : ", not shown" + (problem ? ": " + problem : "")) : "";
    },
    start: function (): void {
      deps.waitFor(function (found) {
        resolver = found;
        if (pack) listen();
        if (pack || !chosen() || deps.safeMode() || !bridge.available) return;
        bridge.call("fs.read", SAVED).then(function (text: unknown) {
          if (typeof text !== "string") throw new Error("its list is missing");
          if (!pack && chosen()) show(readPack(text));
        }).then(undefined, function (e: unknown) {
          problem = errorMessage(e);
          deps.log.warn("icons:", problem);
        });
      });
    },
    use: function (p: ListedPack): Promise<void> {
      return deps.fetchText(LOOKS_URL + "icons/" + p.id + ".json", LIMIT).then(function (text) {
        if (sha256Hex(text) !== p.sha256) throw new Error("The pack's list was just changed. Try again in a few minutes.");
        const next = readPack(text);
        return bridge.call("fs.write", SAVED, text).then(function (written: unknown) {
          if (written === false) throw new Error("The loader could not write the pack's list");
          deps.storage.set("icons", { id: p.id, name: p.name });
          problem = "";
          if (!deps.safeMode()) show(next);
        });
      });
    },
    useOwn: function (): Promise<void> {
      deps.storage.remove("icons");
      problem = "";
      show(null);
      return bridge.call("fs.delete", SAVED).then(function () {}, function () {});
    },
  };
}
export type Icons = ReturnType<typeof createIcons>;
