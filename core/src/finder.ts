import type { Logger } from "./logger";
import type { PluginInfo } from "./plugins";
import type { Storage } from "./storage";
import type { Kit } from "./ui/kit";
import { pluginPageId, type Nav, type ScreenExtensions } from "./ui/screens";
import { isPlainObject } from "./util";

/**
 * Finding the plugin that causes a problem.
 *
 * By hand (Plugins > "Find the plugin that causes a problem"): Discord starts
 * without plugins first, which tells whether it is one at all. Then with the
 * first half of them, and so on. The question is always the same: is the
 * problem still there? A start that crashes answers it by itself.
 *
 * What runs is always the first n plugins of one list, so the search ends with
 * two starts next to each other: with the found plugin the problem was there,
 * without it (and nothing else changed) it wasn't. That also holds when two
 * plugins only fail together. The user's own switches aren't touched: a
 * plugin that shouldn't run in a step is held back (plugins.ts), so stopping,
 * or losing the saved state, puts everything back.
 *
 * By itself: after a crash loop, plugins that weren't there (in that version)
 * in the last start that worked are turned off, with a note.
 */
export interface FinderDeps {
  storage: Storage;
  plugins(): PluginInfo[];
  /** Changes the user's own switch of a plugin. */
  setEnabled(id: string, on: boolean): void;
  setError(id: string, message: string | null): void;
  /** A version of the plugin it can go back to, or null. */
  versionBefore(id: string): string | null;
  /** Turns the stored safe mode off, so that the next start runs plugins. */
  leaveSafeMode(): void;
  safeMode(): boolean;
  safeModeReason(): string | null;
  /** The loader says that the start before this one crashed. */
  lastStartCrashed: boolean;
  reload(): void;
  toast(text: string): void;
  log: Logger;
}

export interface Finder {
  /** Before plugins start (or, in safe mode, don't). */
  beforeStart(): void;
  /** The start worked: Discord ran for a while with these plugins. */
  worked(): void;
  searching(): boolean;
  /** Whether the search keeps this plugin from running for now. */
  holds(id: string): boolean;
  screens: ScreenExtensions;
}

/** `order` null: the next start with plugins fills it in. The first `lo` are fine together, the first `hi` aren't; the first `on` run. lo -1: not known yet. */
interface Search { order: string[] | null; lo: number; hi: number; on: number; step: number }
/** `id` null: it isn't a plugin. */
interface Result { id: string | null; name: string }

const START = "Fushicho starts Discord a few times: first without plugins, then with half of them, and so on. Each time you say whether the problem is still there. Your own switches stay as they are, and you can stop at any time.";
const HOW = "Look whether the problem is still there, then say so in Settings > Fushicho.";

const count = function (n: number, what: string): string { return n + " " + what + (n === 1 ? "" : "s"); };
/** How many starts a search among n plugins takes. */
export function stepsFor(n: number): number {
  return 1 + Math.ceil(Math.log(Math.max(1, n)) / Math.LN2 - 1e-9);
}

export function createFinder(deps: FinderDeps): Finder {
  const store = deps.storage;
  const log = deps.log;

  function readSearch(): Search | null {
    const s = store.get("search");
    if (!isPlainObject(s)) return null;
    const v = s as any;
    const order = Array.isArray(v.order) ? v.order.filter(function (x: unknown) { return typeof x === "string"; }) : null;
    const numbers = [v.lo, v.hi, v.on, v.step].every(function (n) { return typeof n === "number" && isFinite(n); });
    return numbers ? { order: order, lo: v.lo, hi: v.hi, on: v.on, step: v.step } : null;
  }
  let search = readSearch();
  const save = function (): void { store.set("search", search === null ? undefined : search); };
  const notes = function (): Record<string, string> {
    const n = store.get("notes");
    return isPlainObject(n) ? n as Record<string, string> : {};
  };
  const nameOf = function (id: string): string {
    const p = deps.plugins().filter(function (x) { return x.id === id; })[0];
    return p ? p.name : id;
  };
  const version = function (p: PluginInfo): string { return p.id + "@" + p.version; };
  const enabled = function (): PluginInfo[] { return deps.plugins().filter(function (p) { return p.enabled; }); };

  function finish(result: Result): void {
    search = null;
    save();
    store.set("result", result);
    if (result.id !== null) deps.setEnabled(result.id, false);
    log.warn("finder: " + (result.id === null ? "the problem isn't one of the plugins" : result.name + " (" + result.id + ") causes the problem; it is turned off"));
  }

  /** The answer for the start that ran the first `on` plugins. */
  function narrow(still: boolean): void {
    const s = search;
    if (!s) return;
    log.info("finder: step " + s.step + ", " + count(s.on, "plugin") + " on: the problem " + (still ? "was there" : "was gone"));
    if (s.on === 0 && still) return finish({ id: null, name: "" });
    if (still) s.hi = s.on;
    else s.lo = s.on;
    if (s.order && s.hi - s.lo <= 1) {
      const id = s.order[s.hi - 1];
      return finish(id === undefined ? { id: null, name: "" } : { id: id, name: nameOf(id) });
    }
    s.on = (s.lo + s.hi) >> 1;
    s.step++;
    save();
  }

  function begin(): void {
    const on = enabled().map(function (p) { return p.id; });
    store.remove("result");
    // In safe mode the plugin files weren't loaded, so the list isn't known yet.
    search = { order: deps.safeMode() ? null : on, lo: -1, hi: on.length, on: 0, step: 1 };
    save();
    log.info("finder: started" + (search.order ? " among " + count(on.length, "plugin") : ""));
    deps.leaveSafeMode();
    deps.reload();
  }
  function answer(still: boolean): void {
    narrow(still);
    deps.leaveSafeMode();
    deps.reload();
  }
  function stop(): void {
    search = null;
    save();
    log.info("finder: stopped");
    deps.leaveSafeMode();
    deps.reload();
  }

  /** After a crash loop: turns off what the last start that worked didn't have. */
  function blameNew(): void {
    const good = store.get("good") as string[];
    const fresh = enabled().filter(function (p) { return good.indexOf(version(p)) === -1; });
    if (!fresh.length) {
      log.warn("finder: Discord kept crashing with plugins that worked before; none is turned off");
      return;
    }
    const names = fresh.map(function (p) { return p.name; }).join(", ");
    const all = notes();
    fresh.forEach(function (p) {
      const before = deps.versionBefore(p.id);
      all[p.id] = "Turned off: Discord kept crashing after " + (fresh.length === 1 ? "this plugin was added or updated" : "it and " + count(fresh.length - 1, "other plugin") + " were added or updated") + ". Turn it on to try again" + (before ? ", or go back to version " + before + " below." : ".");
      deps.setEnabled(p.id, false);
    });
    store.set("notes", all);
    log.warn("finder: turned off after repeated crashes: " + names);
    deps.toast("Fushicho turned off " + names + ": Discord kept crashing since " + (fresh.length === 1 ? "it was" : "they were") + " added or updated.");
  }

  function showNotes(): void {
    const all = notes();
    const list = deps.plugins();
    let changed = false;
    Object.keys(all).forEach(function (id) {
      const p = list.filter(function (x) { return x.id === id; })[0];
      if (!p) return; // not loaded in safe mode
      if (p.enabled) {
        delete all[id];
        changed = true;
      } else if (!p.error) deps.setError(id, all[id]);
    });
    if (changed) store.set("notes", all);
  }

  function beforeStart(): void {
    const safe = deps.safeMode();
    const loop = deps.safeModeReason() === "crash-loop";
    const crashed = loop || deps.lastStartCrashed;
    if (search && crashed) {
      narrow(true);
      deps.toast(!search ? "Fushicho: Discord crashed again, and that settled it. See Settings > Fushicho." : "Fushicho: Discord crashed, so the problem is still there. " + (safe ? "Restart Discord to go on with the search." : "The search goes on with fewer plugins. " + HOW));
    } else if (search && !safe) {
      deps.toast("Fushicho is looking for a plugin, step " + search.step + ". " + HOW);
    }
    if (safe) {
      // Which plugins are new shows at the next start: in safe mode they aren't loaded.
      if (loop && !search && Array.isArray(store.get("good"))) store.set("loop", true);
      return showNotes();
    }
    if (store.get("loop") === true) {
      store.remove("loop");
      if (!search && Array.isArray(store.get("good"))) blameNew();
    }
    if (search && !search.order) {
      search.order = enabled().map(function (p) { return p.id; });
      search.hi = search.order.length;
      save();
    }
    showNotes();
  }

  function worked(): void {
    if (search || deps.safeMode()) return;
    const good = deps.plugins().filter(function (p) { return p.running; }).map(version).sort();
    if (JSON.stringify(store.get("good")) !== JSON.stringify(good)) store.set("good", good);
  }

  function holds(id: string): boolean {
    if (!search) return false;
    return !search.order || search.order.slice(0, search.on).indexOf(id) === -1;
  }

  // ---------------------------------------------------------------- pages
  function entryRow(k: Kit): any {
    const n = enabled().length;
    const known = !deps.safeMode();
    return k.row({
      key: "finder", label: "Find the plugin that causes a problem", icon: k.icon("MagnifyingGlassIcon"), disabled: known && !n,
      subLabel: known && !n ? "No plugin is on" : "For crashes and anything that looks wrong. " + (known ? "About " + count(stepsFor(n), "start") + " of Discord" : "Starts Discord a few times"),
      onPress: function () {
        if (!k.Alert || typeof k.Alert.alert !== "function") return begin();
        k.Alert.alert("Look for the plugin?", START, [{ text: "Cancel", style: "cancel" }, { text: "Start", onPress: begin }], { cancelable: true });
      },
    });
  }

  function top(k: Kit, nav: Nav): any[] {
    if (search) {
      const s = search;
      const known = s.order ? " of " + stepsFor(s.order.length) : "";
      return [k.group("finder-ask", "Looking for the plugin", [
        k.row({
          key: "finder-now", label: "Step " + s.step + known, icon: k.icon("MagnifyingGlassIcon"),
          subLabel: (deps.safeMode() ? "Plugins are off in safe mode. Was the problem there in the start before?" : (s.on ? count(s.on, "plugin") + " of " + (s.order || []).length + " on now." : "No plugin is on now.") + " Is the problem still there?"),
        }),
        k.row({ key: "finder-yes", label: "It is still there", icon: k.icon("CircleErrorIcon"), subLabel: "Reloads Discord for the next step", onPress: function () { answer(true); } }),
        k.row({ key: "finder-no", label: "It is gone", icon: k.icon("CheckmarkLargeIcon"), subLabel: "Reloads Discord for the next step", onPress: function () { answer(false); } }),
        k.row({ key: "finder-stop", label: "Stop looking", icon: k.icon("XSmallIcon"), subLabel: "Your plugins run again as you had them", onPress: stop }),
      ])];
    }
    const r = store.get("result");
    if (isPlainObject(r)) {
      const id = typeof r.id === "string" ? r.id : null;
      return [k.group("finder-result", "Looking for the plugin", [
        id === null ? k.row({
          key: "finder-found", label: "It isn't one of your plugins", icon: k.icon("CircleInformationIcon"),
          subLabel: "The problem was there without any plugin. Try safe mode, which also turns the tweaks off, or Discord without Fushicho.",
        }) : k.row({
          key: "finder-found", label: String(r.name) + " causes the problem", icon: k.icon("PuzzlePieceIcon"), arrow: true,
          subLabel: "It is off now, and the others are on again. With it on the problem was there, without it it wasn't.",
          onPress: function () { nav.open(pluginPageId(id, [])); },
        }),
        k.row({ key: "finder-done", label: "OK", icon: k.icon("CheckmarkLargeIcon"), onPress: function () { store.remove("result"); nav.rerender(); } }),
      ])];
    }
    return deps.safeModeReason() === "crash-loop" ? [k.group("finder-group", undefined, [entryRow(k)])] : [];
  }

  return {
    beforeStart: beforeStart,
    worked: worked,
    searching: function () { return search !== null; },
    holds: holds,
    screens: {
      pageTitle: function () { return null; },
      page: function () { return []; },
      mainTop: top,
      pluginsPage: function (k) { return search ? [] : [k.group("finder-group", undefined, [entryRow(k)])]; },
    },
  };
}
