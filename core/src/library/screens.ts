import { BROWSE_PAGE, kib } from "../compat/screens";
import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import type { Nav, ScreenExtensions } from "../ui/screens";
import { pluginPageId } from "../ui/screens";
import { errorMessage } from "../util";
import { CLIENTS, matchesEntry, type Library, type LibraryEntry } from "./index";

/**
 * Settings > Fushicho > Plugins > Plugin library: one row per client the
 * plugins come from, a page per client, and a search over all of them.
 */

export const LIBRARY_PAGE = "library";
const CLIENT_PAGE = "library-";
/** Rows drawn at a time: Discord's rows are costly, and the page is a plain scroll view. */
const STEP = 40;

export interface LibraryScreenDeps {
  library: Library;
  reload(): void;
  toast(text: string): void;
  log: Logger;
}

export function createLibraryScreens(deps: LibraryScreenDeps): ScreenExtensions {
  const lib = deps.library;
  const busy: Record<string, string> = Object.create(null);
  const failed: Record<string, string> = Object.create(null);

  function clientName(id: string): string {
    const c = CLIENTS.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : id;
  }
  function plugins(n: number): string {
    return n + (n === 1 ? " plugin" : " plugins");
  }

  function work(id: string, what: string, job: () => Promise<void>, done: string, nav: Nav): Promise<void> {
    busy[id] = what;
    delete failed[id];
    nav.rerender();
    return job().then(function () {
      if (done) deps.toast(done);
    }, function (e: unknown) {
      failed[id] = errorMessage(e);
      deps.log.warn("library: " + id + ":", failed[id]);
    }).then(function () {
      delete busy[id];
      nav.rerender();
    });
  }
  function get(e: LibraryEntry, nav: Nav): Promise<void> {
    return work(e.id, "Downloading…", function () { return lib.get(e); }, e.name + " is installed. Reload Discord to start it.", nav);
  }

  function ask(k: Kit, title: string, body: string, action: string | null, danger: boolean, run: () => void): void {
    if (!k.Alert || typeof k.Alert.alert !== "function") {
      if (action) run();
      return;
    }
    const buttons: any[] = [{ text: action ? "Cancel" : "Close", style: "cancel" }];
    if (action) buttons.push({ text: action, style: danger ? "destructive" : "default", onPress: run });
    k.Alert.alert(title, body, buttons, { cancelable: true });
  }

  function about(e: LibraryEntry): string {
    return [
      e.description,
      "Written for Fushicho after " + clientName(e.client) + "'s " + e.original + (e.by.length ? ", which is by " + e.by.join(", ") : "") + ".",
      e.differs ? "Different here: " + e.differs : "",
      "Version " + e.version + " · " + kib(e.size),
    ].filter(Boolean).join("\n\n");
  }

  function row(k: Kit, nav: Nav, e: LibraryEntry, withClient: boolean): any {
    const state = lib.stateOf(e);
    const status = busy[e.id] || (failed[e.id] ? "Not installed: " + failed[e.id]
      : state === "built-in" ? "Built in"
      : state === "installed" ? "Installed"
      : state === "update" ? "Installed · an update is available"
      : state === "reload" ? "Installed: starts after a reload"
      : state === "newer" ? "Needs a newer Fushicho" : "");
    const here = state === "built-in" || state === "installed";
    return k.row({
      key: "lib:" + e.id, label: e.name, arrow: here, disabled: !!busy[e.id],
      subLabel: [(withClient ? clientName(e.client) + " · " : "") + e.original, e.description, status].filter(Boolean).join("\n"),
      icon: k.icon(here || state === "reload" ? "CheckmarkLargeIcon" : "PuzzlePieceIcon"),
      onPress: function () {
        if (here) return nav.open(pluginPageId(e.id, []));
        const action = state === "none" ? "Get" : state === "update" ? "Update" : null;
        ask(k, e.name, about(e), action, false, function () { get(e, nav); });
      },
    });
  }

  function reloadRow(k: Kit): any {
    return k.group("lib-reload-group", undefined, [k.row({
      key: "lib-reload", label: "Reload Discord", subLabel: "Starts what you installed or updated; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload,
    })]);
  }

  /** The list, or what to show while there is none. Uses hooks: call it in every drawing of a page. */
  function loaded(k: Kit, nav: Nav): { entries: LibraryEntry[] | null; instead: any[] } {
    const start = function (): void { lib.load().then(nav.rerender); };
    k.React.useEffect(start, []);
    const entries = lib.entries();
    if (entries) return { entries: entries, instead: [] };
    const error = lib.error();
    return { entries: null, instead: [k.group("state", undefined, error === null
      ? [k.row({ key: "loading", label: "Loading the list…" })]
      : [
        k.row({ key: "error", label: "Couldn't load the library", subLabel: error, danger: true }),
        k.row({ key: "retry", label: "Try again", icon: k.icon("RetryIcon"), onPress: function () { start(); nav.rerender(); } }),
      ])] };
  }

  function steps(k: Kit, nav: Nav, entries: LibraryEntry[], state: any[], withClient: boolean): any[] {
    const rows = entries.slice(0, state[0]).map(function (e) { return row(k, nav, e, withClient); });
    if (entries.length > state[0]) {
      rows.push(k.row({
        key: "more", label: "Show more", subLabel: (entries.length - state[0]) + " left",
        onPress: function () { state[1](state[0] + STEP); nav.rerender(); },
      }));
    }
    return rows;
  }

  function libraryPage(k: Kit, nav: Nav): any[] {
    const query = k.React.useState("");
    const count = k.React.useState(STEP);
    const list = loaded(k, nav);
    const parts: any[] = [k.block("intro", [k.text("Plugins written for Fushicho after the ones people know from other clients, sorted by the client they come from. " +
      "Two clients can each have their own version of the same idea: take the one you're used to. Only what you get is downloaded.", "muted", "t")])];
    if (lib.needsReload()) parts.push(reloadRow(k));
    if (!list.entries) return parts.concat(list.instead);
    const all = list.entries;
    const updates = lib.updates().filter(function (e) { return !busy[e.id]; });
    if (updates.length) {
      parts.push(k.group("updates", undefined, [k.row({
        key: "lib-update-all", label: "Update all", subLabel: updates.length + (updates.length === 1 ? " update: " : " updates: ") + updates.map(function (e) { return e.name; }).join(", "),
        icon: k.icon("DownloadIcon"),
        onPress: function () { updates.reduce(function (before, e) { return before.then(function () { return get(e, nav); }); }, Promise.resolve()); },
      })]));
    }
    parts.push(k.field({
      key: "search", label: "Search all plugins", value: query[0], placeholder: "Name, author or what it does", search: true,
      onChange: function (v) { query[1](typeof v === "string" ? v : ""); count[1](STEP); },
    }));
    if (query[0].trim()) {
      const hits = all.filter(function (e) { return matchesEntry(e, query[0]); });
      return parts.concat(k.group("hits", plugins(hits.length), hits.length ? steps(k, nav, hits, count, true) : [k.row({ key: "none", label: "No plugin matches \"" + query[0].trim() + "\"" })]));
    }
    const rows = CLIENTS.map(function (c) {
      const own = all.filter(function (e) { return e.client === c.id; });
      const have = own.filter(function (e) { const s = lib.stateOf(e); return s !== "none" && s !== "newer"; }).length;
      return own.length ? k.row({
        key: "client:" + c.id, label: c.name, subLabel: c.about + "\n" + plugins(own.length) + (have ? ", " + have + " installed" : ""),
        icon: k.icon("PuzzlePieceIcon"), arrow: true, onPress: function () { nav.open("compat:" + CLIENT_PAGE + c.id); },
      }) : null;
    }).filter(Boolean);
    rows.push(k.row({
      key: "client:vendetta", label: "Vendetta, Bunny, Revenge and Kettu", subLabel: "Their own plugins, as their authors publish them, from the public list",
      icon: k.icon("PuzzlePieceIcon"), arrow: true, onPress: function () { nav.open("compat:" + BROWSE_PAGE); },
    }));
    return parts.concat(k.group("clients", "By client", rows), k.group("auto", undefined, [k.switchRow({
      key: "lib-auto", label: "Update these plugins by themselves", subLabel: "Twice a day at most, while Discord is open. The version before is kept, to go back to.",
      icon: k.icon("DownloadIcon"), value: lib.auto(), onValueChange: function (v) { lib.setAuto(v); nav.rerender(); },
    })]));
  }

  function clientPage(client: string, k: Kit, nav: Nav): any[] {
    const count = k.React.useState(STEP);
    const list = loaded(k, nav);
    const own = (list.entries || []).filter(function (e) { return e.client === client; });
    return (lib.needsReload() ? [reloadRow(k)] : []).concat(list.entries
      ? [k.group("list", plugins(own.length), steps(k, nav, own, count, false),
        "Written for Fushicho after " + clientName(client) + "'s plugins; " + clientName(client) + " and its authors have no part in them.")]
      : list.instead);
  }

  /** On the page of a plugin that came from the library: where it's from, its update, removing it. */
  function pluginPage(id: string, k: Kit, nav: Nav): any[] {
    const have = lib.installed(id);
    if (!have) return [];
    const e = lib.entry(id);
    const rows: any[] = [];
    if (busy[id]) {
      rows.push(k.row({ key: "lib-busy", label: busy[id] }));
    } else {
      if (failed[id]) rows.push(k.row({ key: "lib-failed", label: failed[id], danger: true }));
      if (lib.changed(id)) {
        rows.push(k.row({ key: "lib-reload", label: "Reload Discord", subLabel: "Version " + have.version + " runs after a reload; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }));
      } else if (!e) {
        rows.push(k.row({
          key: "lib-check", label: "Check for update", subLabel: lib.entries() ? "It isn't in the library any more" : "Version " + have.version + " is installed", icon: k.icon("RetryIcon"),
          disabled: !!lib.entries(),
          onPress: function () {
            work(id, "Checking…", function () { return lib.load().then(function () { if (lib.error()) throw new Error(lib.error()!); }); }, "", nav);
          },
        }));
      } else if (lib.stateOf(e) === "update") {
        rows.push(k.row({ key: "lib-update", label: "Update to " + e.version, subLabel: "Version " + have.version + " is installed", icon: k.icon("DownloadIcon"), onPress: function () { get(e, nav); } }));
      } else {
        rows.push(k.row({ key: "lib-current", label: "Up to date", subLabel: "Version " + have.version }));
      }
      const before = have.before;
      if (before) {
        rows.push(k.row({
          key: "lib-back", label: "Go back to " + before.version, subLabel: "The version from before the last update", icon: k.icon("ArrowLargeLeftIcon"),
          onPress: function () {
            ask(k, "Go back to " + before.version + "?", "It runs after a reload. Fushicho won't update this plugin by itself again until there is a version newer than " + have.version + ".", "Go back", false, function () {
              work(id, "Going back…", function () { return lib.goBack(id); }, "", nav);
            });
          },
        }));
      }
      rows.push(k.row({
        key: "lib-remove", label: "Remove", subLabel: "Stops it and deletes its file and its saved settings", danger: true, icon: k.icon("TrashIcon", "danger"),
        onPress: function () {
          ask(k, "Remove this plugin?", "Its file and its saved settings are deleted. You can get it again from the library.", "Remove", true, function () {
            work(id, "Removing…", function () { return lib.remove(id); }, "Removed", nav);
          });
        },
      }));
    }
    return [k.group("library", "From the plugin library", rows)];
  }

  return {
    pageTitle: function (name) {
      if (name === LIBRARY_PAGE) return "Plugin library";
      const c = CLIENTS.filter(function (x) { return name === CLIENT_PAGE + x.id; })[0];
      return c ? "After " + c.name : null;
    },
    page: function (name, k, nav) { return name === LIBRARY_PAGE ? libraryPage(k, nav) : clientPage(name.slice(CLIENT_PAGE.length), k, nav); },
    pluginsTop: function (k, nav) {
      return [k.group("library-group", undefined, [k.row({
        key: "library", label: "Plugin library", subLabel: "Plugins after Vencord, Equicord, Aliucord, Bluecord and Unbound, by client",
        icon: k.icon("DownloadIcon"), arrow: true, onPress: function () { nav.open("compat:" + LIBRARY_PAGE); },
      })])];
    },
    pluginPage: pluginPage,
  };
}

/** Several sets of extra pages as one. */
export function joinExtensions(all: ScreenExtensions[]): ScreenExtensions {
  const each = function (f: (e: ScreenExtensions) => any[] | undefined): any[] {
    return all.reduce(function (out: any[], e) { return out.concat(f(e) || []); }, []);
  };
  return {
    pageTitle: function (name) { return all.reduce(function (t: string | null, e) { return t || e.pageTitle(name); }, null); },
    page: function (name, k, nav) {
      const owner = all.filter(function (e) { return e.pageTitle(name) !== null; })[0];
      return owner ? owner.page(name, k, nav) : [];
    },
    mainTop: function (k, nav) { return each(function (e) { return e.mainTop && e.mainTop(k, nav); }); },
    mainPage: function (k, nav) { return each(function (e) { return e.mainPage && e.mainPage(k, nav); }); },
    pluginsTop: function (k, nav) { return each(function (e) { return e.pluginsTop && e.pluginsTop(k, nav); }); },
    pluginsPage: function (k, nav) { return each(function (e) { return e.pluginsPage && e.pluginsPage(k, nav); }); },
    pluginPage: function (id, k, nav) { return each(function (e) { return e.pluginPage && e.pluginPage(id, k, nav); }); },
  };
}
