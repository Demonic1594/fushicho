import type { BridgeInternals } from "./bridge";
import { normalizeConfig, type ConfigData, type ConfigStore } from "./config";
import type { Logger } from "./logger";
import type { Metro } from "./metro";
import { nativeModule } from "./nativeModule";
import type { Kit } from "./ui/kit";
import type { Nav, ScreenExtensions } from "./ui/screens";
import { errorMessage, hasOwn, isPlainObject, setOwn } from "./util";

/**
 * Backups (Settings > Fushicho > Backup): what Fushicho keeps on this phone, in
 * one JSON file, and back (docs/architecture.md section 10).
 *
 * There is no server: Android's own "save as" and "open" dialogs, which Discord
 * already brings, put the file where the user wants it (the phone, Drive, ...),
 * and opening it on another phone is how to move there.
 *
 * Putting one back replaces plugins, their settings, themes and switches as a
 * whole. What was there goes to BEFORE first, so it can be undone, and a file
 * that can't be written puts everything back at once. Nothing else saves
 * meanwhile (bridge.hold): the running plugins still have the old settings.
 */
const PAGE = "backup";
const FORMAT = 1;
const BEFORE = "backup/before.json";
/** The copy of a chosen file in Discord's cache. */
const COPY = "fushicho-restore.json";
const MAX_BYTES = 15 * 1024 * 1024; // the loader writes files up to 16 MB, and BEFORE is one

/** The folders in a backup, and which of their files. Anything else in a backup is left out when it is put back. */
const FOLDERS: Array<[string, RegExp]> = [
  ["plugins", /^[^.\/\\][^\/\\]*\.js$/],
  ["library/before", /^[^.\/\\][^\/\\]*\.js$/],
  ["vendetta/storage", /^[^.\/\\][^\/\\]*\.json$/],
  ["vendetta/mmkv", /^[^.\/\\][^\/\\]*\.json$/],
  ["vendetta/files", /^[^.\/\\][^\/\\]*$/],
  ["themes", /^[^.\/\\][^\/\\]*\.json$/],
  ["looks", /^icons\.json$/],
];
/** What says something about this phone and not about the user stays as it is: the finder's search, seen updates. */
const OWN_SETTINGS = ["_finder", "_updates"];
const OWN_KEYS = ["safeMode", "devCore"];

const NOT_ONE = "This file isn't a Fushicho backup";

export interface Backup {
  fushicho: "backup";
  v: number;
  made: string;
  by: string;
  config: Record<string, any>;
  files: Record<string, string>;
}

/** Native modules. */
interface Phone { files: any; dialogs: any }

export interface BackupDeps {
  bridge: BridgeInternals;
  config: ConfigStore;
  /** The settings on this phone couldn't be read, so there is nothing to save and nothing may be written. */
  unreadable: boolean;
  metro: Metro;
  flushStorage(): void;
  restart(): void;
  toast(text: string): void;
  version: string;
  log: Logger;
}

export function inBackup(path: string): boolean {
  const cut = path.lastIndexOf("/");
  const name = path.slice(cut + 1);
  return FOLDERS.some(function (f) { return f[0] === path.slice(0, cut) && f[1].test(name); }) && !/[\u0000-\u001f\u007f]/.test(path);
}

/** The backup in a file's text; throws with a sentence for the user. */
export function readBackup(text: unknown): Backup {
  let json: any = null;
  try {
    json = JSON.parse(String(text));
  } catch (_) {
    /* refused below */
  }
  if (!isPlainObject(json) || json.fushicho !== "backup" || typeof json.v !== "number") throw new Error(NOT_ONE);
  if (json.v > FORMAT) throw new Error("This backup was made by a newer Fushicho. Update Fushicho on this phone first");
  if (!isPlainObject(json.config) || !isPlainObject(json.files)) throw new Error(NOT_ONE);
  const files: Record<string, string> = {};
  Object.keys(json.files).forEach(function (path) {
    if (typeof json.files[path] === "string" && inBackup(path)) files[path] = json.files[path];
  });
  return { fushicho: "backup", v: FORMAT, made: String(json.made), by: String(json.by), config: json.config, files: files };
}

/** The phone's day, "2026-12-24". */
function today(): string {
  const d = new Date();
  const two = function (n: number): string { return (n < 10 ? "0" : "") + n; };
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
}

const many = function (n: number, what: string): string { return n + " " + what + (n === 1 ? "" : "s"); };

/** "3 plugins and 1 theme, saved on 2026-12-24" */
export function describeBackup(b: Backup): string {
  const count = function (re: RegExp): number { return Object.keys(b.files).filter(function (p) { return re.test(p); }).length; };
  const on = isPlainObject(b.config.plugins) && Array.isArray(b.config.plugins.enabled) ? b.config.plugins.enabled.length : 0;
  const day = /^\d{4}-\d\d-\d\d$/.exec(b.made);
  return many(count(/^plugins\//), "plugin") + (on ? ", " + many(on, "built-in plugin") + " on" : "") + " and " + many(count(/^themes\/(?!active\.json$|native\.json$)/), "theme") +
    (day ? ", saved on " + day[0] : "");
}

export function createBackup(deps: BackupDeps): { screens: ScreenExtensions } {
  const call = deps.bridge.api.call;
  const config = deps.config;
  /** What it is doing, for the page. */
  let busy = "";
  let canUndo = false;

  // ------------------------------------------------------------ the contents

  function readFiles(): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    return Promise.all(FOLDERS.map(function (f) {
      return call("fs.list", f[0]).then(function (names: unknown) {
        const paths = (Array.isArray(names) ? names : []).map(function (n) { return f[0] + "/" + n; }).filter(inBackup);
        return Promise.all(paths.map(function (path) {
          return call("fs.read", path).then(function (text: unknown) { if (typeof text === "string") files[path] = text; });
        }));
      });
    })).then(function () { return files; });
  }

  function make(): Promise<Backup> {
    deps.flushStorage(); // first: the bridge does these writes before it reads
    return readFiles().then(function (files) {
      const kept: Record<string, any> = JSON.parse(JSON.stringify(config.data));
      OWN_KEYS.forEach(function (k) { delete kept[k]; });
      OWN_SETTINGS.forEach(function (k) { delete kept.plugins.settings[k]; });
      return { fushicho: "backup" as const, v: FORMAT, made: today(), by: deps.version, config: kept, files: files };
    });
  }

  /** A backup's settings with what belongs to this phone. */
  function configOf(b: Backup): ConfigData {
    const next = normalizeConfig(b.config, deps.log);
    const mine = config.data;
    OWN_KEYS.forEach(function (k) { next[k] = mine[k]; });
    OWN_SETTINGS.forEach(function (k) {
      delete next.plugins.settings[k];
      if (hasOwn(mine.plugins.settings, k)) setOwn(next.plugins.settings, k, mine.plugins.settings[k]);
    });
    return next;
  }

  /** Makes this phone hold `next`, knowing that it holds `now` (or something between the two). */
  function put(write: (method: string, ...args: unknown[]) => Promise<any>, next: Backup, now: Backup): Promise<unknown> {
    const gone = Object.keys(now.files).filter(function (p) { return !hasOwn(next.files, p); });
    const changed = Object.keys(next.files).filter(function (p) { return next.files[p] !== now.files[p]; });
    return Promise.all(changed.map(function (p) {
      return write("fs.write", p, next.files[p]).then(function (ok: unknown) { if (ok === false) throw new Error(p + " could not be written"); });
    })).then(function () {
      return Promise.all(gone.map(function (p) { return write("fs.delete", p); }));
    }).then(function () { return write("config.set", configOf(next)); });
  }

  function restore(b: Backup): Promise<void> {
    let changing = false;
    return make().then(function (now) {
      const hold = deps.bridge.hold(inBackup);
      return hold.call("fs.write", BEFORE, JSON.stringify(now)).then(function () {
        changing = true;
        return put(hold.call, b, now);
      }).then(function () {
        // Held until the restart: the running plugins still have the old settings.
        deps.log.info("backup: put back " + describeBackup(b));
        deps.restart();
      }, function (e: unknown) {
        const undo = changing ? put(hold.call, now, b) : Promise.resolve();
        return undo.then(function () { return hold.call("fs.delete", BEFORE); }).then(function () {
          hold.release();
          throw new Error(errorMessage(e) + ". Everything is as before");
        }, function (e2: unknown) {
          hold.release();
          canUndo = true;
          deps.log.error("backup: going back failed too:", e2);
          throw new Error(errorMessage(e) + ". Not everything could be put back as it was: try \"Undo the last restore\"");
        });
      });
    });
  }

  // ------------------------------------------------------------- the dialogs

  /**
   * Discord's native file module and the native side of @react-native-documents/picker,
   * or null when this Discord doesn't have them.
   */
  function phone(): Phone | null {
    const files = nativeModule(deps.metro, "NativeFileModule", "writeFile");
    const dialogs = nativeModule(deps.metro, "RNDocumentPicker", "saveDocument");
    return files && dialogs ? { files: files, dialogs: dialogs } : null;
  }

  /** Runs `fn` and takes the file out of Discord's cache afterwards, whatever happened: it can hold keys. */
  function thenRemove<T>(files: any, path: string, fn: () => Promise<T>): Promise<T> {
    const remove = function (): Promise<unknown> {
      return Promise.resolve(files.removeFile("cache", path)).then(undefined, function (e: unknown) { deps.log.warn("backup: " + path + " is still in Discord's cache:", errorMessage(e)); });
    };
    return Promise.resolve().then(fn).then(function (v) { return remove().then(function () { return v; }); }, function (e: unknown) { return remove().then(function () { throw e; }); });
  }

  function save(p: Phone): Promise<void> {
    const name = "fushicho-backup-" + today() + ".json";
    return make().then(function (b) {
      return thenRemove(p.files, name, function () {
        return Promise.resolve(p.files.writeFile("cache", name, JSON.stringify(b), "utf8")).then(function (path: unknown) {
          // The dialog, then the writing: saveDocument remembers what to write.
          return p.dialogs.saveDocument({ sourceUris: ["file://" + encodeURI(String(path).replace(/^file:\/*/, "/"))], fileName: name, mimeType: "application/json" });
        }).then(function (where: unknown) { return p.dialogs.writeDocuments(where); });
      });
    }).then(function (saved: any) {
      const one = Array.isArray(saved) ? saved[0] : null;
      if (one && one.error) throw new Error("The backup could not be saved: " + String(one.error));
      deps.toast("Saved as " + (one && one.name ? one.name : name));
    });
  }

  /** The text of a file the user picks. */
  function open(p: Phone): Promise<string> {
    return Promise.resolve(p.dialogs.pick({ mode: "import", type: ["*/*"], allowMultiSelection: false, allowVirtualFiles: false })).then(function (picked: any) {
      const file = Array.isArray(picked) ? picked[0] : null;
      if (!file || file.error) throw new Error("The file could not be opened" + (file ? ": " + String(file.error) : ""));
      if (file.size > MAX_BYTES) throw new Error(NOT_ONE);
      return p.dialogs.keepLocalCopy({ files: [{ uri: file.uri, fileName: COPY }], destination: "cachesDirectory" });
    }).then(function (copies: any) {
      const copy = Array.isArray(copies) ? copies[0] : null;
      if (!copy || copy.status !== "success") throw new Error("The file could not be read" + (copy && copy.copyError ? ": " + String(copy.copyError) : ""));
      const path = decodeURIComponent(String(copy.localUri)).replace(/^file:\/*/, "/");
      // In the cache folder: "<a folder of its own>/fushicho-restore.json"
      return thenRemove(p.files, path.split("/").slice(-2).join("/"), function () { return p.files.readFile(path, "utf8"); });
    });
  }

  // ---------------------------------------------------------------- the page

  /** One thing at a time, with its errors as a toast. Closing a dialog is no error. */
  function run(nav: Nav, what: string, job: () => Promise<unknown>): void {
    if (busy) return;
    busy = what;
    nav.rerender();
    let started: Promise<unknown>;
    try {
      started = job();
    } catch (e) {
      started = Promise.reject(e);
    }
    started.then(undefined, function (e: unknown) {
      if (isPlainCancel(e)) return;
      deps.log.warn("backup: " + what, errorMessage(e));
      deps.toast(errorMessage(e));
    }).then(function () {
      busy = "";
      nav.rerender();
    });
  }
  function isPlainCancel(e: any): boolean { return !!e && e.code === "OPERATION_CANCELED"; }

  function ask(k: Kit, nav: Nav, title: string, b: Backup, more: string): void {
    const go = function (): void { run(nav, "Putting it back…", function () { return restore(b); }); };
    if (!k.Alert || typeof k.Alert.alert !== "function") {
      deps.toast("Discord's question box wasn't found, so nothing was changed");
      return;
    }
    k.Alert.alert(title, "It has " + describeBackup(b) + ". Your plugins, their settings, your themes and switches are replaced by the ones in it, and Discord restarts. You can undo this afterwards." + more,
      [{ text: "Cancel", style: "cancel" }, { text: "Put it back", style: "destructive", onPress: go }], { cancelable: true });
  }

  function page(k: Kit, nav: Nav): any[] {
    k.React.useEffect(function () {
      call("fs.exists", BEFORE).then(function (there: unknown) {
        canUndo = there === true;
        nav.rerender();
      }, function () { /* no bridge: the page says so */ });
    }, []);
    const parts: any[] = [k.block("intro", [k.text("A backup is one file with your plugins, their settings, your themes, your icon pack and what you switched on or off. Use it to move to another phone, or to go back. " +
      "Fonts are not in it. It can hold keys you typed into a plugin's settings, so keep it to yourself.", "muted", "t")])];
    const why = deps.unreadable ? "Your settings could not be read when Discord started, so there is nothing to save. Restart Discord to try again." : deps.bridge.problem() ? "Fushicho can't reach its loader, so backups don't work." : null;
    if (why) return parts.concat([k.block("backup-why", [k.text(why, "danger", "t")])]);

    const rows: any[] = [];
    const p = phone();
    if (p) {
      rows.push(k.row({
        key: "backup-save", label: "Save a backup", subLabel: busy || "You choose where: this phone, Drive or another app", icon: k.icon("DownloadIcon"), disabled: !!busy,
        onPress: function () { run(nav, "Saving…", function () { return save(p); }); },
      }), k.row({
        key: "backup-restore", label: "Put a backup back", subLabel: "From this phone or another one", icon: k.icon("RetryIcon"), disabled: !!busy,
        onPress: function () {
          run(nav, "Opening…", function () {
            return open(p).then(function (text) {
              ask(k, nav, "Put this backup back?", readBackup(text), "\n\nOnly use a backup you have made yourself: plugins can do everything in Discord that you can.");
            });
          });
        },
      }));
    } else {
      parts.push(k.block("backup-why", [k.text("This Discord version can't open or save files, so a backup can't be made here.", "danger", "t")]));
    }
    if (canUndo) {
      rows.push(k.row({
        key: "backup-undo", label: "Undo the last restore", subLabel: "Back to what was here before it", icon: k.icon("ArrowLargeLeftIcon"), disabled: !!busy,
        onPress: function () {
          run(nav, "Opening…", function () {
            return call("fs.read", BEFORE).then(function (text: unknown) { ask(k, nav, "Undo the last restore?", readBackup(text), ""); });
          });
        },
      }));
    }
    if (rows.length) parts.push(k.group("backup-rows", undefined, rows));
    return parts;
  }

  return {
    screens: {
      pageTitle: function (name) { return name === PAGE ? "Backup" : null; },
      page: function (_name, k, nav) { return page(k, nav); },
      mainPage: function (k, nav) {
        return [k.group("backup-group", "Backup", [k.row({
          key: "backup", label: "Backup", subLabel: "Your plugins, settings and themes in one file", icon: k.icon("DownloadIcon"), arrow: true, onPress: function () { nav.open("compat:" + PAGE); },
        })])];
      },
    },
  };
}
