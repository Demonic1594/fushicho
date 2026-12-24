import type { Bridge } from "../bridge";
import type { Logger } from "../logger";
import type { PluginInfo } from "../plugins";
import type { Storage } from "../storage";
import { errorMessage, hasOwn, isPlainObject } from "../util";
import { str, type FetchText } from "../compat/install";
import { sha256Hex, utf8Length } from "../compat/sha256";

/**
 * The plugin library: plugins written for Fushicho after ones of other
 * Discord clients, kept in this repository's plugins/library folder and
 * downloaded one at a time, when the user taps Get.
 *
 * index.json lists them (made by scripts/library.mjs). It is fetched when a
 * library page opens, once per session; nothing is fetched before that and
 * nothing updates by itself. A plugin's address is made from its id, never
 * read from the list. The file must have the size and SHA-256 the list gives,
 * which catches broken and half-updated downloads (not a changed repository:
 * list and files come from the same place). It is written to
 * plugins/lib-<id>.js and runs from the next reload on, like any plugin file;
 * nothing downloaded is evaluated in the running session.
 */

export const LIBRARY_URL = "https://raw.githubusercontent.com/Demonic1594/fushicho/main/plugins/library/";
/** What this core offers library plugins; an entry asking for more needs a newer Fushicho. */
export const LIBRARY_API = 1;
const FORMAT = 1;
const INDEX_LIMIT = 1024 * 1024;
const FILE_LIMIT = 256 * 1024;
const MAX_ENTRIES = 1000;
const ID_RE = /^([a-z]+)-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const CLIENTS = [
  { id: "vencord", name: "Vencord", about: "The desktop client mod with the largest plugin collection" },
  { id: "aliucord", name: "Aliucord", about: "The mod for Discord's older Android app" },
  { id: "bluecord", name: "Bluecord", about: "The modified Android app by Blue" },
  { id: "unbound", name: "Unbound", about: "A mod for today's mobile app" },
];

export interface LibraryEntry {
  id: string;
  name: string;
  description: string;
  client: string;
  original: string;
  by: string[];
  differs: string;
  version: string;
  api: number;
  size: number;
  sha256: string;
}

interface Installed { version: string; sha: string }
export type State = "built-in" | "installed" | "update" | "reload" | "newer" | "none";

export interface LibraryDeps {
  fetchText: FetchText;
  bridge: Bridge;
  /** Its own namespace in config.json. */
  storage: Storage;
  plugins(): PluginInfo[];
  /** Stops a plugin and drops it with its settings. */
  removePlugin(id: string): boolean;
  setEnabled(id: string, on: boolean): void;
  /** Discord started in safe mode: no plugin file ran, so an installed plugin isn't in `plugins()`. */
  pluginFilesSkipped: boolean;
  log: Logger;
}

/** The entries this core can use. The list comes from the network: everything in it is checked and cut. */
export function readIndex(text: string): LibraryEntry[] {
  const raw = JSON.parse(text);
  if (!isPlainObject(raw) || raw.format !== FORMAT || !Array.isArray(raw.plugins)) throw new Error("the list isn't in a form this Fushicho reads; a newer version may be needed");
  const seen: Record<string, true> = Object.create(null);
  const out: LibraryEntry[] = [];
  raw.plugins.slice(0, MAX_ENTRIES).forEach(function (e: any) {
    if (!isPlainObject(e) || typeof e.id !== "string" || e.id.length > 64) return;
    const m = ID_RE.exec(e.id);
    const name = str(e.name, 60);
    if (!m || !name || seen[e.id] || e.client !== m[1] || !CLIENTS.some(function (c) { return c.id === m[1]; })) return;
    if (typeof e.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(e.sha256) || typeof e.size !== "number" || !(e.size > 0 && e.size <= FILE_LIMIT)) return;
    seen[e.id] = true;
    out.push({
      id: e.id, name: name, description: str(e.description, 300), client: m[1], original: str(e.original, 60),
      by: Array.isArray(e.by) ? e.by.slice(0, 8).map(function (a: unknown) { return str(a, 40); }).filter(Boolean) : [],
      differs: str(e.differs, 400), version: str(e.version, 20), api: typeof e.api === "number" ? e.api : 1, size: e.size, sha256: e.sha256,
    });
  });
  return out.sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
}

export function matchesEntry(e: LibraryEntry, query: string): boolean {
  return [e.name, e.description, e.original, e.by.join(" ")].join("\n").toLowerCase().indexOf(query.trim().toLowerCase()) !== -1;
}

function fileOf(id: string): string {
  return "plugins/lib-" + id + ".js";
}

export function createLibrary(deps: LibraryDeps) {
  const bridge = deps.bridge;
  let entries: LibraryEntry[] | null = null; // kept for the session
  let loading: Promise<void> | null = null;
  let error: string | null = null;
  /** Written or deleted since Discord started: applies after a reload. */
  const changed: Record<string, true> = Object.create(null);

  function records(): Record<string, Installed> {
    const v = deps.storage.get("installed");
    return isPlainObject(v) ? v as Record<string, Installed> : {};
  }
  function record(id: string): Installed | null {
    const all = records();
    return hasOwn(all, id) && isPlainObject(all[id]) ? all[id] : null;
  }
  function setRecord(id: string, value: Installed | null): void {
    const all = records();
    if (value) all[id] = value;
    else delete all[id];
    deps.storage.set("installed", all);
  }
  function plugin(id: string): PluginInfo | undefined {
    return deps.plugins().filter(function (p) { return p.id === id; })[0];
  }

  function load(): Promise<void> {
    if (entries) return Promise.resolve();
    if (loading) return loading;
    error = null;
    loading = deps.fetchText(LIBRARY_URL + "index.json", INDEX_LIMIT).then(readIndex).then(function (l) {
      entries = l;
    }, function (e: unknown) {
      error = errorMessage(e);
      if (/status 404/.test(error)) error = "The list was not found. Either Fushicho's repository isn't public, or the library isn't in it yet.";
      deps.log.warn("library: the list could not be read:", errorMessage(e));
    }).then(function () { loading = null; });
    return loading;
  }

  function stateOf(e: LibraryEntry): State {
    if (changed[e.id]) return record(e.id) ? "reload" : "none";
    const p = plugin(e.id);
    if (p && p.builtIn) return "built-in";
    const r = record(e.id);
    // Without its plugin the file is gone, except after a start in safe mode, where no plugin file ran.
    if (p || (r && deps.pluginFilesSkipped)) return r && r.sha !== e.sha256 && e.api <= LIBRARY_API ? "update" : "installed";
    return e.api > LIBRARY_API ? "newer" : "none";
  }

  /** Downloads a plugin's file, checks it and writes it; it runs after a reload. */
  function get(e: LibraryEntry): Promise<void> {
    if (e.api > LIBRARY_API) return Promise.reject(new Error("This plugin needs a newer Fushicho"));
    return deps.fetchText(LIBRARY_URL + e.client + "/" + e.id.slice(e.client.length + 1) + ".js", FILE_LIMIT).then(function (code) {
      if (utf8Length(code) !== e.size || sha256Hex(code) !== e.sha256) {
        throw new Error("The downloaded file doesn't match the list. If the library was just updated, try again in a few minutes.");
      }
      return bridge.call("fs.write", fileOf(e.id), code);
    }).then(function (written: unknown) {
      if (written === false) throw new Error("The loader could not write the plugin's file");
      const isNew = !plugin(e.id) && !changed[e.id];
      changed[e.id] = true;
      setRecord(e.id, { version: e.version, sha: e.sha256 });
      if (isNew) deps.setEnabled(e.id, true); // it may have been off before it was removed
      deps.log.info("library: got " + e.id + " " + e.version);
    });
  }

  function remove(id: string): Promise<void> {
    if (!record(id)) return Promise.reject(new Error("This plugin wasn't installed from the library"));
    return bridge.call("fs.delete", fileOf(id)).then(function () {
      changed[id] = true;
      setRecord(id, null);
      deps.removePlugin(id);
      deps.log.info("library: removed " + id);
    });
  }

  return {
    load: load,
    entries: function () { return entries; },
    entry: function (id: string) { return entries && entries.filter(function (e) { return e.id === id; })[0]; },
    error: function () { return error; },
    stateOf: stateOf,
    /** Installed from the library (its record is there), also when its file hasn't run yet. */
    installed: function (id: string) { return record(id); },
    updates: function () { return (entries || []).filter(function (e) { return stateOf(e) === "update"; }); },
    needsReload: function () { return Object.keys(changed).length > 0; },
    changed: function (id: string) { return !!changed[id]; },
    get: get,
    remove: remove,
  };
}

export type Library = ReturnType<typeof createLibrary>;
