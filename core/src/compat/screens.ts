import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import type { Nav, ScreenExtensions } from "../ui/screens";
import { errorMessage } from "../util";
import type { RunHealth } from "./guard";
import { createPluginBrowser } from "./browse";
import type { Candidate, FetchText } from "./install";

/**
 * The Vendetta parts of Settings > Fushicho: the "Add Vendetta plugin" page
 * (URL, then a confirmation with what the plugin is and a plain warning),
 * "Browse plugins" (browse.ts), "Check all for updates", and on each Vendetta plugin's page its source, Check for update, Update (only
 * after the user saw what changes) and Uninstall.
 */

export const ADD_PAGE = "vendetta-add";
export const BROWSE_PAGE = "vendetta-browse";
/** How many plugins "Check all for updates" asks at the same time. */
const CHECKS_AT_ONCE = 4;

export const WARNING = "A plugin runs inside Discord with your account: it can read your messages and your login token and act as you. " +
  "Fushicho can't check what a plugin does. Only install plugins from people you trust.";

interface VdApi {
  check(url: string): Promise<Candidate & { installed: boolean }>;
  install(c: unknown): Promise<any>;
  list(): any[];
  checkUpdate(id: string): Promise<any>;
  update(id: string, expectedHash?: string): Promise<any>;
  uninstall(id: string): Promise<boolean>;
  isVendetta(id: string): boolean;
  forceLoading(): boolean;
  setForceLoading(on: boolean): void;
  /** This run's health (guard.ts), when the plugin ran this session. */
  health?(id: string): RunHealth | null;
}

export interface VdScreenDeps {
  api: VdApi;
  fetchText: FetchText;
  /** Runs Discord's JavaScript again: installs, updates and removals apply and the app stays open. */
  reload(): void;
  toast(text: string): void;
  log: Logger;
}

/** One line on how the plugin's run went: start time, patches, errors, what was cleaned up. */
export function healthText(h: RunHealth): string {
  const parts: string[] = [];
  if (h.state === "starting") parts.push("Starting");
  else if (h.startMs !== null) parts.push("Started in " + h.startMs + " ms");
  if (h.state === "running" || h.state === "starting") parts.push(count(h.patches, "patch", "patches"));
  parts.push(h.errors ? count(h.errors, "error", "errors") + " (contained; last: " + h.lastError + ")" : "No errors");
  if (h.undone && h.undone.length) {
    parts.push("Undid " + count(h.undone.length, "patch", "patches") + " that kept failing (" + h.undone.join(", ") + ")");
  }
  const c = h.cleaned;
  if (c && (h.state === "stopped" || h.state === "failed")) {
    const left = c.patches + c.flux + c.timers + c.globals;
    parts.push(left ? "At its stop Fushicho undid " + count(left, "thing", "things") + " it left behind" : "Stopped cleanly");
  }
  return parts.join(" · ");
}

function count(n: number, one: string, many: string): string {
  return n + " " + (n === 1 ? one : many);
}

/** What a search of the code found, for a question's text; "" when it found nothing. */
export function usesText(heading: string, uses: string[]): string {
  // Every line but the last is a finding; the last says how they were found.
  const found = (uses || []).slice(0, -1);
  return found.length ? heading + ":\n" + found.map(function (l) { return "• " + l; }).join("\n") + "\n\n" : "";
}

export function kib(bytes: number): string {
  return (Math.round(bytes / 102.4) / 10) + " KiB";
}

type Stage =
  | { kind: "enter"; error?: string }
  | { kind: "checking" }
  | { kind: "confirm"; candidate: Candidate & { installed: boolean } }
  | { kind: "installing"; candidate: Candidate }
  | { kind: "done"; name: string };

export function createVdScreens(deps: VdScreenDeps): ScreenExtensions {
  const api = deps.api;
  const busy: Record<string, string> = {};
  const notes: Record<string, { text: string; failed: boolean }> = {};

  function confirm(k: Kit, title: string, message: string, action: string, danger: boolean, run: () => void): void {
    if (k.Alert && typeof k.Alert.alert === "function") {
      k.Alert.alert(title, message, [
        { text: "Cancel", style: "cancel" },
        { text: action, style: danger ? "destructive" : "default", onPress: run },
      ]);
    } else {
      run();
    }
  }

  // The plugin tapped in Browse plugins: the Add page opened next starts with it.
  let chosen: string | null = null;
  const browsePage = createPluginBrowser({
    fetchText: deps.fetchText,
    installed: function () { return api.list().filter(function (p) { return !p.removed; }).map(function (p) { return p.source; }); },
    preview: function (source, nav) {
      chosen = source;
      nav.open("compat:" + ADD_PAGE);
    },
    log: deps.log,
  });

  // "Check all for updates": what the last run found, by plugin name.
  let checkAll: { left: number; updates: string[]; failed: string[] } | null = null;
  function startCheckAll(nav: Nav): void {
    const queue = api.list().filter(function (p) { return !p.removed && !busy[p.id]; });
    const run = { left: queue.length, updates: [] as string[], failed: [] as string[] };
    checkAll = run;
    nav.rerender();
    const next = function (): void {
      const p = queue.shift();
      if (!p) return;
      api.checkUpdate(p.id).then(function (u) {
        if (u) run.updates.push(p.name);
        notes[p.id] = { text: u ? "An update is available" : "Up to date", failed: false };
      }, function (e: unknown) {
        run.failed.push(p.name);
        notes[p.id] = { text: "Couldn't check: " + errorMessage(e), failed: true };
      }).then(function () {
        run.left--;
        nav.rerender();
        next();
      });
    };
    for (let i = 0; i < CHECKS_AT_ONCE; i++) next();
  }
  function checkAllText(): string {
    const c = checkAll;
    if (!c) return "Compares each plugin with what its author has online; nothing is installed";
    if (c.left) return "Checking… " + c.left + " left";
    const parts = [c.updates.length ? count(c.updates.length, "update", "updates") + " available: " + c.updates.sort().join(", ") + ". Open a plugin to update it" : "No updates"];
    if (c.failed.length) parts.push("Couldn't check " + c.failed.sort().join(", "));
    return parts.join(" · ");
  }

  function addPage(k: Kit, nav: Nav): any[] {
    const React = k.React;
    const urlState = React.useState(chosen || "");
    const stageState = React.useState({ kind: "enter" });
    const url: string = typeof urlState[0] === "string" ? urlState[0] : "";
    const stage: Stage = stageState[0] && stageState[0].kind ? stageState[0] : { kind: "enter" };
    const setStage = function (s: Stage) { stageState[1](s); nav.rerender(); };

    const startCheck = function () {
      if (!url.trim()) return;
      setStage({ kind: "checking" });
      api.check(url).then(function (c) {
        setStage({ kind: "confirm", candidate: c });
      }, function (e: unknown) {
        setStage({ kind: "enter", error: errorMessage(e) });
      });
    };

    // Opened from Browse plugins: straight to the preview. Forgotten here and not
    // while drawing: React may throw a first drawing away and start over.
    React.useEffect(function () {
      chosen = null;
      startCheck();
    }, []);

    if (stage.kind === "enter" || stage.kind === "checking") {
      const parts: any[] = [
        k.block("intro", [k.text("Paste the link of a Vendetta, Bunny, Revenge or Kettu plugin: the folder that holds its manifest.json, for example https://example.github.io/plugins/my-plugin/", "muted", "t")]),
        k.field({ key: "url", label: "Plugin URL", value: url, placeholder: "https://…/plugin-name/", onChange: function (v) { urlState[1](typeof v === "string" ? v : ""); }, disabled: stage.kind === "checking" }),
        k.group("actions", undefined, [k.row({
          key: "check", label: stage.kind === "checking" ? "Checking…" : "Check plugin",
          subLabel: stage.kind === "checking" ? "Downloading manifest.json and the code" : "Shows what it is before anything is installed",
          icon: k.icon("DownloadIcon"), disabled: stage.kind === "checking" || !url.trim(), onPress: startCheck,
        })]),
      ];
      if (stage.kind === "enter" && stage.error) parts.push(k.block("error", [k.text(stage.error, "danger", "e")]));
      return parts;
    }

    if (stage.kind === "confirm" || stage.kind === "installing") {
      const c = stage.candidate;
      const m = c.manifest;
      const authors = m.authors.map(function (a) { return a.name; }).join(", ");
      const rows = [
        k.row({ key: "name", label: m.name, subLabel: m.description || "No description" }),
        k.row({ key: "authors", label: "By", subLabel: authors || "Unknown" }),
        k.row({ key: "source", label: "From", subLabel: c.source }),
        k.row({ key: "size", label: "Code", subLabel: kib(c.size) + " · version " + c.version + " · sha256 " + c.hash.slice(0, 16) + "…" }),
      ];
      const parts: any[] = [
        k.group("what", "Install this plugin?", rows),
        k.block("warning", [k.text(WARNING, "danger", "w")]),
      ];
      if (c.warnings.length) parts.push(k.block("notes", [k.text(c.warnings.join("\n"), "muted", "n")]));
      if (c.uses && c.uses.length) {
        // Every line but the last is a finding; the last says how they were found.
        const found = c.uses.slice(0, -1);
        const blocks = [k.text("What the code uses", "title", "ut")];
        if (found.length) blocks.push(k.text(found.map(function (l) { return "• " + l; }).join("\n"), "body", "ul"));
        blocks.push(k.text(c.uses[c.uses.length - 1], "muted", "un"));
        parts.push(k.block("uses", blocks));
      }
      const installed = "installed" in c && (c as any).installed;
      parts.push(k.group("decide", undefined, [
        installed
          ? k.row({ key: "already", label: "Already installed", subLabel: "Open it in the Plugins list to check for updates" })
          : k.row({
            key: "install", label: stage.kind === "installing" ? "Installing…" : "Install", subLabel: "Starts after you reload Discord",
            icon: k.icon("DownloadIcon"), disabled: stage.kind === "installing",
            onPress: function () {
              setStage({ kind: "installing", candidate: c });
              api.install(c).then(function (s) {
                deps.toast("Installed " + s.name + ". Reload Discord to start it.");
                setStage({ kind: "done", name: s.name });
              }, function (e: unknown) {
                setStage({ kind: "enter", error: "Not installed: " + errorMessage(e) });
              });
            },
          }),
        k.row({ key: "cancel", label: "Cancel", disabled: stage.kind === "installing", onPress: function () { setStage({ kind: "enter" }); } }),
      ]));
      return parts;
    }

    return [
      k.block("done", [k.text("Installed " + stage.name + ". It starts after you reload Discord; the app stays open.", "positive", "t")]),
      k.group("next", undefined, [
        k.row({ key: "reload", label: "Reload Discord", subLabel: "Starts the plugin; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }),
        k.row({ key: "another", label: "Add another plugin", onPress: function () { urlState[1](""); setStage({ kind: "enter" }); } }),
      ]),
    ];
  }

  function pluginsPage(k: Kit, nav: Nav): any[] {
    let all: any[] = [];
    try {
      all = api.list();
    } catch (e) {
      deps.log.warn("vendetta: listing plugins failed:", errorMessage(e));
    }
    const rows: any[] = [k.row({
      key: "vd-add", label: "Add Vendetta plugin", subLabel: "Install a Vendetta, Bunny, Revenge or Kettu plugin from its URL",
      icon: k.icon("DownloadIcon"), arrow: true, onPress: function () { nav.open("compat:" + ADD_PAGE); },
    }), k.row({
      key: "vd-browse", label: "Browse plugins", subLabel: "Find one in the public list at plugins-list.pages.dev",
      icon: k.icon("MagnifyingGlassIcon"), arrow: true, onPress: function () { nav.open("compat:" + BROWSE_PAGE); },
    })];
    if (all.some(function (p) { return !p.removed; })) {
      const running = checkAll !== null && checkAll.left > 0;
      rows.push(k.row({
        key: "vd-check-all", label: "Check all for updates", subLabel: checkAllText(),
        icon: k.icon("RetryIcon"), disabled: running, onPress: function () { startCheckAll(nav); },
      }));
    }
    let reload = false;
    all.forEach(function (p) {
      if (!p.restartNeeded) return;
      reload = true;
      rows.push(k.row({
        key: "vd-new:" + p.id, label: p.name,
        subLabel: p.removed ? "Uninstalled: gone after a reload" : p.loaded ? "Updated: the new version runs after a reload" : "Installed: starts after a reload",
        icon: k.icon("CircleInformationIcon"),
      }));
    });
    if (reload) rows.push(k.row({ key: "vd-reload", label: "Reload Discord", subLabel: "Applies these changes; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }));
    if (all.length) {
      rows.push(k.switchRow({
        key: "vd-force", label: "Load modules for Vendetta plugins",
        subLabel: "Lets their finders start Discord modules that haven't started yet, as Vendetta does. Turn off if Discord misbehaves with a Vendetta plugin on; some plugins then find less.",
        value: api.forceLoading(),
        onValueChange: function (v: boolean) {
          api.setForceLoading(v);
          deps.toast(v ? "Vendetta plugins can load modules again." : "Vendetta plugins now only see modules Discord has started. Reload Discord to apply it fully.");
          nav.rerender();
        },
      }));
    }
    return [k.group("vendetta", "Vendetta plugins", rows, "Fushicho never updates these by itself: open a plugin to check for an update.")];
  }

  function pluginPage(id: string, k: Kit, nav: Nav): any[] {
    if (!api.isVendetta(id)) return [];
    const p = api.list().filter(function (x) { return x.id === id; })[0];
    if (!p) return [];
    const rows: any[] = [
      k.row({ key: "source", label: "Source", subLabel: p.source }),
      k.row({ key: "code", label: "Installed code", subLabel: "Version " + p.version + " · " + kib(p.size) + " · sha256 " + p.hash.slice(0, 16) + "…" }),
    ];
    const h = api.health ? api.health(id) : null;
    if (h) rows.push(k.row({ key: "health", label: "This session", subLabel: healthText(h), danger: h.state === "failed" || h.errors > 0 }));
    const note = notes[id];
    if (busy[id]) {
      rows.push(k.row({ key: "busy", label: busy[id] }));
    } else if (!p.removed) {
      rows.push(k.row({
        key: "check", label: "Check for update", subLabel: "Downloads the plugin's manifest and code and compares them; nothing is installed",
        icon: k.icon("RetryIcon"),
        onPress: function () {
          busy[id] = "Checking for an update…";
          delete notes[id];
          nav.rerender();
          api.checkUpdate(id).then(function (u) {
            notes[id] = { text: u ? "An update is available" : "Up to date", failed: false };
          }, function (e: unknown) {
            notes[id] = { text: "Couldn't check: " + errorMessage(e), failed: true };
          }).then(function () {
            delete busy[id];
            nav.rerender();
          });
        },
      }));
    }
    if (note && !busy[id]) rows.push(k.row({ key: "note", label: note.text, danger: note.failed }));
    const u = p.update;
    if (u && !busy[id] && !p.removed) {
      rows.push(k.row({
        key: "update", label: "Update to " + u.newVersion,
        subLabel: "From " + u.oldVersion + " to " + u.newVersion + " · " + kib(u.oldSize) + " → " + kib(u.newSize) + ". Applies after a reload.",
        icon: k.icon("DownloadIcon"),
        onPress: function () {
          confirm(k, "Update " + p.name + "?", "Version " + u.oldVersion + " → " + u.newVersion + " (" + kib(u.newSize) + ") from " + u.source + ".\n\n" + usesText("What the new code uses", u.uses) + WARNING, "Update", false, function () {
            busy[id] = "Updating…";
            nav.rerender();
            api.update(id, u.newHash).then(function () {
              notes[id] = { text: "Updated: reload Discord to run the new version", failed: false };
              deps.toast(p.name + " updated. Reload Discord to run the new version.");
            }, function (e: unknown) {
              notes[id] = { text: "Update failed: " + errorMessage(e), failed: true };
            }).then(function () {
              delete busy[id];
              nav.rerender();
            });
          });
        },
      }));
    }
    if (p.restartNeeded) rows.push(k.row({ key: "reload", label: "Reload Discord", subLabel: "Applies the change; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }));
    if (!p.removed && !busy[id]) {
      rows.push(k.row({
        key: "uninstall", label: "Uninstall", subLabel: "Stops it and deletes its file and its saved settings", danger: true, icon: k.icon("TrashIcon", "danger"),
        onPress: function () {
          confirm(k, "Uninstall " + p.name + "?", "Its file and its saved settings are deleted.", "Uninstall", true, function () {
            busy[id] = "Uninstalling…";
            nav.rerender();
            api.uninstall(id).then(function () {
              notes[id] = { text: "Uninstalled", failed: false };
              deps.toast(p.name + " uninstalled.");
            }, function (e: unknown) {
              notes[id] = { text: "Uninstall failed: " + errorMessage(e), failed: true };
            }).then(function () {
              delete busy[id];
              nav.rerender();
            });
          });
        },
      }));
    }
    return [k.group("vendetta", "Vendetta plugin", rows, "Runs with your Discord account. Updates are only installed when you tap Update.")];
  }

  return {
    pageTitle: function (name: string) { return name === ADD_PAGE ? "Add Vendetta plugin" : name === BROWSE_PAGE ? "Browse plugins" : null; },
    page: function (name: string, k: Kit, nav: Nav) { return name === ADD_PAGE ? addPage(k, nav) : name === BROWSE_PAGE ? browsePage(k, nav) : []; },
    pluginsPage: pluginsPage,
    pluginPage: pluginPage,
  };
}
