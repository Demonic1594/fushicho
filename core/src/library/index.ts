import type { Bridge } from "../bridge";
import type { Logger } from "../logger";
import type { PluginInfo } from "../plugins";
import type { Storage } from "../storage";
import { errorMessage, hasOwn, isPlainObject, later } from "../util";
import { str, type FetchText } from "../compat/install";
import { sha256Hex, utf8Length } from "../compat/sha256";

/**
 * The plugin library: plugins written for Fushicho after ones of other
 * Discord clients, kept in this repository's plugins/library folder and
 * downloaded one at a time, when the user taps Get.
 *
 * index.json lists them (made by scripts/library.mjs). It is fetched when a
 * library page opens, and twice a day at most to update the plugins that came
 * from it (switch on the library page; nothing is fetched while there are
 * none). The version before an update is kept, to go back to. A plugin's address is made from its id, never
 * read from the list. The file must have the size and SHA-256 the list gives,
 * which catches broken and half-updated downloads (not a changed repository:
 * list and files come from the same place). It is written to
 * plugins/lib-<id>.js and runs from the next reload on, like any plugin file;
 * nothing downloaded is evaluated in the running session.
 */

export const LIBRARY_URL = "https://raw.githubusercontent.com/Demonic1594/fushicho/main/plugins/library/";
/** What this core offers library plugins; an entry asking for more needs a newer Fushicho. */
export const LIBRARY_API = 3;
const FORMAT = 1;
const INDEX_LIMIT = 1024 * 1024;
const FILE_LIMIT = 256 * 1024;
const MAX_ENTRIES = 1000;
/** Discord has other things to do right after its start. */
const FIRST_CHECK_MS = 100 * 1000;
const CHECK_EVERY_MS = 12 * 3600 * 1000;
const ID_RE = /^([a-z]+)-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const CLIENTS = [
  { id: "vencord", name: "Vencord", about: "The desktop client mod with the largest plugin collection" },
  { id: "equicord", name: "Equicord", about: "Vencord with many more plugins from its community" },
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

/** `before`: the version it was updated from, kept in library/before. `left`: the file the user went back from; it doesn't come by itself again. */
interface Installed { version: string; sha: string; before?: { version: string; sha: string }; left?: string }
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
  /** True while files should stay as they are (the search for a bad plugin compares starts). */
  hold(): boolean;
  /** Plugins were updated by themselves: these are their names. */
  updated(names: string[]): void;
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

function beforeOf(id: string): string {
  return "library/before/" + id + ".js";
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

  function load(again?: boolean): Promise<void> {
    if (entries && !again) return Promise.resolve();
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

  /** Copies the installed file aside, if it is the one that was downloaded. Without a copy the update still goes on. */
  function keepBefore(id: string): Promise<Installed["before"]> {
    const r = record(id);
    if (!r) return Promise.resolve(undefined);
    return bridge.call("fs.read", fileOf(id)).then(function (old: unknown) {
      if (typeof old !== "string" || sha256Hex(old) !== r.sha) return r.before;
      return bridge.call("fs.write", beforeOf(id), old).then(function () { return { version: r.version, sha: r.sha }; });
    }).then(undefined, function (err: unknown) {
      deps.log.warn("library: the version before of " + id + " couldn't be kept:", errorMessage(err));
      return r.before;
    });
  }

  /** Puts the version from before the last update back; it runs after a reload. */
  function goBack(id: string): Promise<void> {
    const r = record(id);
    const b = r && r.before;
    if (!r || !b) return Promise.reject(new Error("There is no version before this one"));
    return bridge.call("fs.read", beforeOf(id)).then(function (old: unknown) {
      if (typeof old !== "string" || sha256Hex(old) !== b.sha) {
        setRecord(id, { version: r.version, sha: r.sha });
        throw new Error("The file of version " + b.version + " isn't there any more");
      }
      return bridge.call("fs.write", fileOf(id), old);
    }).then(function (written: unknown) {
      if (written === false) throw new Error("The loader could not write the plugin's file");
      changed[id] = true;
      setRecord(id, { version: b.version, sha: b.sha, left: r.sha });
      deps.log.info("library: " + id + " went back from " + r.version + " to " + b.version);
      return bridge.call("fs.delete", beforeOf(id)).then(function () {}, function () {});
    });
  }

  const auto = function (): boolean { return deps.storage.get("auto") !== false; };

  /** Updates what came from the library, one after the other. */
  function updateAll(): Promise<void> {
    deps.storage.set("checkedAt", Date.now());
    return load(true).then(function () {
      const due = (entries || []).filter(function (e) {
        const r = record(e.id);
        return stateOf(e) === "update" && !!r && r.left !== e.sha256;
      });
      const done: string[] = [];
      return due.reduce(function (before: Promise<void>, e) {
        return before.then(function () { return get(e); }).then(function () { done.push(e.name); }, function (err: unknown) {
          deps.log.warn("library: updating " + e.id + ":", errorMessage(err));
        });
      }, Promise.resolve()).then(function () { if (done.length) deps.updated(done); });
    });
  }
  function keepUpdating(waitMs: number): void {
    later(function () {
      const last = deps.storage.get("checkedAt");
      const due = typeof last !== "number" || last > Date.now() || Date.now() - last >= CHECK_EVERY_MS;
      if (auto() && due && !deps.hold()) {
        updateAll().then(undefined, function (e: unknown) { deps.log.warn("library: the check for updates failed:", errorMessage(e)); });
      }
      keepUpdating(CHECK_EVERY_MS);
    }, waitMs);
  }

  /** Downloads a plugin's file, checks it and writes it; it runs after a reload. */
  function get(e: LibraryEntry): Promise<void> {
    if (e.api > LIBRARY_API) return Promise.reject(new Error("This plugin needs a newer Fushicho"));
    let kept: Installed["before"];
    return deps.fetchText(LIBRARY_URL + e.client + "/" + e.id.slice(e.client.length + 1) + ".js", FILE_LIMIT).then(function (code) {
      if (utf8Length(code) !== e.size || sha256Hex(code) !== e.sha256) {
        throw new Error("The downloaded file doesn't match the list. If the library was just updated, try again in a few minutes.");
      }
      return keepBefore(e.id).then(function (b) {
        kept = b;
        return bridge.call("fs.write", fileOf(e.id), code);
      });
    }).then(function (written: unknown) {
      if (written === false) throw new Error("The loader could not write the plugin's file");
      const isNew = !plugin(e.id) && !changed[e.id];
      changed[e.id] = true;
      setRecord(e.id, kept ? { version: e.version, sha: e.sha256, before: kept } : { version: e.version, sha: e.sha256 });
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
      bridge.call("fs.delete", beforeOf(id)).then(undefined, function () {});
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
    /** The version it can go back to, or null. */
    before: function (id: string): string | null { const r = record(id); return r && r.before ? r.before.version : null; },
    updates: function () { return (entries || []).filter(function (e) { return stateOf(e) === "update"; }); },
    needsReload: function () { return Object.keys(changed).length > 0; },
    changed: function (id: string) { return !!changed[id]; },
    get: get,
    goBack: goBack,
    remove: remove,
    auto: auto,
    setAuto: function (on: boolean) { deps.storage.set("auto", on); },
    /** Once Discord is up (not in safe mode, where no plugin file ran). Without library plugins there is no timer either. */
    start: function () { if (!deps.pluginFilesSkipped && bridge.available && Object.keys(records()).length) keepUpdating(FIRST_CHECK_MS); },
  };
}

export type Library = ReturnType<typeof createLibrary>;
