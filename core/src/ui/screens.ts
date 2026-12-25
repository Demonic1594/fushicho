import { reactErrorNote, type CrashEntry } from "../crashes";
import type { Logger } from "../logger";
import { originText } from "../library/builtins";
import { partName, type PartResult } from "../parts";
import type { PluginInfo } from "../plugins";
import type { Storage } from "../storage";
import type { TweakInfo } from "../tweaks/index";
import { errorMessage } from "../util";
import type { Kit } from "./kit";
import { normalizePage, PAGE_ID_RE, renderPage, subPage, valueItems, type Page, type PageEnv } from "./pages";

/**
 * The screens behind Settings > Fushicho.
 *
 * Every page has an id: "main", "plugins", "tweaks", "logs", "crashes", "about",
 * "tweak:<id>" (a tweak's report), "plugin:<id>" and "plugin:<id>:<page>/<sub page>/..." for a plugin's
 * settings. Opening a page pushes a new screen on Discord's navigation stack
 * (React Navigation's `navigation.push` with our second route), so Android's
 * back gesture and the header's back arrow work like in Discord's own
 * settings. When that isn't possible (no navigation object, a navigator
 * without our route, or the push throws) the screen keeps its own stack
 * instead and shows a Back row, and Android's back button pops it.
 */

export interface SettingsSnapshot {
  version: string;
  loaderVersion: string | null;
  discordVersion: string | null;
  safeMode: boolean;
  safeModeReason: string | null;
  bridgeProblem: string | null;
  pluginsPath: string | null;
  /** Discord started in safe mode, so the loader ran no plugin file: installed plugins aren't in `plugins`. */
  pluginFilesSkipped?: boolean;
  plugins: PluginInfo[];
  tweaks: TweakInfo[];
  moduleCount?: number;
  pathCount?: number;
}

export interface ScreenDeps {
  log: Logger;
  snapshot(): SettingsSnapshot;
  setSafeMode(on: boolean): void;
  setTweak(id: string, on: boolean): void;
  setTweakOption?(id: string, key: string, on: boolean): void;
  setPlugin(id: string, on: boolean): void;
  /** Ends Discord's process and has Android start it again (native tweaks). */
  restart(): void;
  /** Runs Discord's JavaScript again with Fushicho; the app stays open (plugins, JavaScript tweaks). */
  reload?(): void;
  shareLog?(which: "loader" | "core"): void;
  /** Versions, tweak report, plugins and recent log lines, scrubbed (diagnostics.ts), to the share sheet or the clipboard. */
  shareDiagnostics?(how: "share" | "copy"): void;
  /** Which Discord parts plugins can use on this phone (parts.ts). */
  discordCheck?(): PartResult[];
  /** A plugin's settings page definition (unchecked), or undefined. */
  pluginSettings?(id: string): unknown;
  /** The storage a plugin's settings are saved in. */
  pluginStorage?(id: string): Storage;
  restartPlugin?(id: string): boolean;
  recentLog?(): string[];
  /** Recent JavaScript crashes, newest first (crashes.ts). */
  crashes?(): CrashEntry[];
  clearCrashes?(): void;
  toast?(text: string): void;
  /** Extra pages and parts (the Vendetta compatibility layer, compat/screens.ts). */
  extensions?: ScreenExtensions;
}

/**
 * Extra pages ("compat:<name>") and extra groups on the Plugins page and on a
 * plugin's page. `page` runs inside the page component, so it may use hooks;
 * the others must not.
 */
export interface ScreenExtensions {
  pageTitle(name: string): string | null;
  page(name: string, k: Kit, nav: Nav): any[];
  /** Groups on the first page, above and below "Plugins". */
  mainTop?(k: Kit, nav: Nav): any[];
  mainPage?(k: Kit, nav: Nav): any[];
  /** Groups above and below the lists on the Plugins page. */
  pluginsTop?(k: Kit, nav: Nav): any[];
  pluginsPage?(k: Kit, nav: Nav): any[];
  pluginPage?(id: string, k: Kit, nav: Nav): any[];
}

export const TITLE = "Fushicho";
const PLUGIN_PAGE_RE = /^plugin:([A-Za-z0-9][A-Za-z0-9._-]{0,63})(?::(.+))?$/;
const TWEAK_PAGE_RE = /^tweak:([A-Za-z][A-Za-z0-9_]{0,63})$/;
const COMPAT_PAGE_RE = /^compat:([a-z][a-z0-9-]{0,40})$/;
const FIXED_PAGES = ["main", "plugins", "tweaks", "logs", "crashes", "about", "check"];
const RECENT_LINES = 80;
const SKIPPED_WHY = "Discord started in safe mode";

export interface PageRef {
  kind: string;
  /** The plugin's id ("plugin" pages) or the tweak's id ("tweak" pages). */
  pluginId: string;
  path: string[];
}

/** Parses a page id; null when it isn't one. */
export function parsePageId(id: unknown): PageRef | null {
  if (typeof id !== "string") return null;
  if (FIXED_PAGES.indexOf(id) !== -1) return { kind: id, pluginId: "", path: [] };
  const t = TWEAK_PAGE_RE.exec(id);
  if (t) return { kind: "tweak", pluginId: t[1], path: [] };
  const c = COMPAT_PAGE_RE.exec(id);
  if (c) return { kind: "compat", pluginId: c[1], path: [] };
  const m = PLUGIN_PAGE_RE.exec(id);
  if (!m) return null;
  const path = m[2] === undefined ? [] : m[2].split("/");
  for (let i = 0; i < path.length; i++) if (!PAGE_ID_RE.test(path[i])) return null;
  return { kind: "plugin", pluginId: m[1], path: path };
}

export function pluginPageId(pluginId: string, path: string[]): string {
  return "plugin:" + pluginId + (path.length ? ":" + path.join("/") : "");
}

function statusOf(p: PluginInfo, safeMode: boolean): { text: string; failed: boolean } {
  if (p.error) return { text: "Failed: " + p.error, failed: true };
  if (!p.enabled) return { text: "Off", failed: false };
  if (p.held) return { text: "Off while Fushicho looks for the plugin that causes a problem", failed: false };
  if (p.running) return { text: "Running" + (p.hookErrors ? " · " + plural(p.hookErrors, "hook error") + " (skipped)" : "") + (p.speed && p.speed.slow ? " · " + p.speed.text : ""), failed: false };
  return { text: safeMode ? "Not running: safe mode is on" : "Not running yet", failed: false };
}

function plural(n: number, word: string): string {
  return n + " " + word + (n === 1 ? "" : "s");
}

function crashCount(n: number): string {
  return n === 0 ? "None recorded" : n + (n === 1 ? " crash" : " crashes") + " recorded";
}

/** "2026-12-16 14:03" in the phone's time zone. */
export function crashTime(at: number): string {
  const d = new Date(at);
  if (isNaN(d.getTime())) return "Unknown time";
  const two = function (n: number) { return (n < 10 ? "0" : "") + n; };
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " + two(d.getHours()) + ":" + two(d.getMinutes());
}

/** The installed plugins and the built-in ones that are on. */
export function inUse(plugins: PluginInfo[]): PluginInfo[] {
  return plugins.filter(function (p) { return !p.builtIn || p.enabled; });
}

export function pluginSummary(all: PluginInfo[]): string {
  const plugins = inUse(all);
  const running = plugins.filter(function (p) { return p.running; }).length;
  const failed = plugins.filter(function (p) { return !!p.error; }).length;
  return [plural(plugins.length, "plugin"), running + " running", failed ? failed + " failed" : ""].filter(Boolean).join(" · ");
}

export interface Nav {
  open(id: string): void;
  back(): void;
  rerender(): void;
  /** The title of the page below this one in the in-screen stack, when there is one. */
  backTo: string | null;
}

export function createScreens(deps: ScreenDeps, getKit: () => Kit | null, routes: { page: string; canPush(): boolean }) {
  const log = deps.log;
  const warnedPages: Record<string, true> = {};
  let pushWarned = false;
  let routeWarned = false;

  function toast(text: string): void {
    if (deps.toast) deps.toast(text);
  }

  function pluginInfo(id: string): PluginInfo | null {
    const list = deps.snapshot().plugins;
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function tweakInfo(id: string): TweakInfo | null {
    const list = deps.snapshot().tweaks;
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function pluginPage(id: string, info: PluginInfo | null): Page | null {
    if (!deps.pluginSettings) return null;
    let raw: unknown;
    try {
      raw = deps.pluginSettings(id);
    } catch (e) {
      raw = undefined;
      log.warn("reading " + id + "'s settings failed:", errorMessage(e));
    }
    if (raw == null) return null;
    const page = normalizePage(raw);
    if (page.errors.length && !warnedPages[id]) {
      warnedPages[id] = true;
      log.warn("plugin " + id + " has " + plural(page.errors.length, "problem") + " in its settings: " + page.errors.join("; "));
    }
    return page;
  }

  /** The title of a page, for headers and the in-screen Back row. */
  function titleOf(id: string): string {
    const ref = parsePageId(id);
    if (!ref) return "Not found";
    switch (ref.kind) {
      case "main": return TITLE;
      case "plugins": return "Plugins";
      case "tweaks": return "Tweaks";
      case "logs": return "Logs";
      case "crashes": return "Crashes";
      case "about": return "About";
      case "check": return "Discord check";
      case "tweak": {
        const t = tweakInfo(ref.pluginId);
        return t ? t.name : "Tweak";
      }
      case "compat": {
        const title = deps.extensions ? deps.extensions.pageTitle(ref.pluginId) : null;
        return title || "Not found";
      }
    }
    const info = pluginInfo(ref.pluginId);
    const name = info ? info.name : ref.pluginId;
    if (!ref.path.length) return name;
    const root = pluginPage(ref.pluginId, info);
    const sub = root && subPage(root, ref.path);
    return sub ? sub.title : name;
  }

  // ------------------------------------------------------------ pages
  function makePages(k: Kit) {
    const h = k.h;
    const React = k.React;

    function backRow(nav: Nav): any {
      if (!nav.backTo) return null;
      return k.group("back", undefined, [k.row({ key: "back", label: "Back", subLabel: "To " + nav.backTo, icon: k.icon("ArrowLargeLeftIcon"), onPress: nav.back })]);
    }

    // Extra groups from the extensions; a failing extension shows its error instead.
    function extra(what: string, fn: (() => any[]) | null): any[] {
      if (!fn) return [];
      try {
        const out = fn();
        return Array.isArray(out) ? out : [];
      } catch (e) {
        log.error("settings: " + what + " failed:", e);
        return [k.block("ext-error:" + what, [k.text(what + " failed: " + errorMessage(e), "danger", "t")])];
      }
    }

    function kindLabel(p: PluginInfo): string {
      return p.kind === "vendetta" ? "Vendetta plugin" : originText(p.origin);
    }

    function header(s: SettingsSnapshot): any {
      const lines = [
        "Core " + s.version + (s.loaderVersion ? " · loader " + s.loaderVersion : ""),
        s.discordVersion ? "Discord " + s.discordVersion : "",
      ].filter(Boolean).join("\n");
      return k.block("head", [
        h(k.RN.View, { key: "row", style: { flexDirection: "row", alignItems: "center" } },
          h(k.RN.View, { style: { marginRight: 12 } }, k.flame(40)),
          h(k.RN.View, { style: { flex: 1 } },
            k.text(TITLE, "title", "t"),
            k.text(lines, "muted", "v"),
            s.bridgeProblem ? k.text("Settings can't be saved: " + s.bridgeProblem, "danger", "b") : null)),
      ]);
    }

    function safeModeNote(s: SettingsSnapshot): string {
      if (!s.safeMode) return "Turns plugins and tweaks off.";
      return (s.safeModeReason === "crash-loop" ? "On because Discord kept crashing. "
        : s.safeModeReason === "config-unreadable" ? "On for this start because Fushicho's config file could not be read; restart Discord to try again. "
        : "On. ") + "Plugins and tweaks are off.";
    }

    function MainPage(props: { nav: Nav }) {
      const nav = props.nav;
      const s = deps.snapshot();
      const tweaksOn = s.tweaks.filter(function (t) { return t.enabled; }).length;
      const failed = s.plugins.some(function (p) { return !!p.error; });
      return k.page([
        backRow(nav),
        ...extra("the search for a plugin", deps.extensions && deps.extensions.mainTop ? function () { return deps.extensions!.mainTop!(k, nav); } : null),
        k.group("plugins", "Plugins", [
          k.row({
            key: "plugins", label: "Plugins", subLabel: inUse(s.plugins).length ? pluginSummary(s.plugins) : s.pluginFilesSkipped ? "Not loaded: " + SKIPPED_WHY : "None installed yet",
            icon: k.icon(failed ? "CircleErrorIcon" : "PuzzlePieceIcon"), arrow: true, onPress: function () { nav.open("plugins"); },
          }),
        ]),
        ...extra("the themes", deps.extensions && deps.extensions.mainPage ? function () { return deps.extensions!.mainPage!(k, nav); } : null),
        k.group("tweaks", "Tweaks", [
          k.switchRow({
            key: "safe", label: "Safe mode", subLabel: safeModeNote(s), icon: k.icon("ShieldIcon"), value: s.safeMode,
            onValueChange: function (v) { deps.setSafeMode(v); nav.rerender(); },
          }),
          k.row({
            key: "tweaks", label: "Tweaks", subLabel: tweaksOn + " of " + s.tweaks.length + " on" + (s.safeMode ? " (off in safe mode)" : ""),
            icon: k.icon("WrenchIcon"), arrow: true, onPress: function () { nav.open("tweaks"); },
          }),
        ]),
        k.group("logs", "Logs", [
          k.row({ key: "logs", label: "Logs", subLabel: "Share or read Fushicho's logs", icon: k.icon("FileIcon"), arrow: true, onPress: function () { nav.open("logs"); } }),
        ]),
        k.group("about", "About", [
          k.row({ key: "about", label: "About", subLabel: "Versions and what Fushicho found in this Discord", icon: k.icon("CircleInformationIcon"), arrow: true, onPress: function () { nav.open("about"); } }),
          deps.reload ? k.row({ key: "reload", label: "Reload Discord", subLabel: "Applies plugin and JavaScript tweak changes; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }) : null,
          k.row({ key: "restart", label: "Restart Discord", subLabel: "Closes and reopens Discord; needed for native tweaks", icon: k.icon("RetryIcon"), onPress: deps.restart }),
        ].filter(Boolean)),
      ].filter(Boolean), header(s));
    }

    function PluginsPage(props: { nav: Nav }) {
      const nav = props.nav;
      const q = React.useState("");
      const query: string = typeof q[0] === "string" ? q[0] : "";
      const s = deps.snapshot();
      const needle = query.trim().toLowerCase();
      const shown = s.plugins.filter(function (p) {
        if (!needle) return true;
        return [p.name, p.id, p.description, p.authors.join(" "), originText(p.origin)].join("\n").toLowerCase().indexOf(needle) !== -1;
      });
      const rowOf = function (p: PluginInfo): any {
        const st = statusOf(p, s.safeMode);
        const meta = p.builtIn ? kindLabel(p) : [kindLabel(p), p.version ? "v" + p.version : "", p.authors.length ? "by " + p.authors.join(", ") : ""].filter(Boolean).join(" · ");
        return k.row({
          key: "p:" + p.id,
          label: p.name,
          subLabel: [meta, p.description, st.text].filter(Boolean).join("\n"),
          icon: k.icon(st.failed ? "CircleErrorIcon" : "PuzzlePieceIcon", st.failed ? "danger" : undefined),
          trailing: k.switch_(p.enabled, function (v) { deps.setPlugin(p.id, v); nav.rerender(); }, false, "sw"),
          onPress: function () { nav.open(pluginPageId(p.id, [])); },
        });
      };
      const rows = shown.filter(function (p) { return !p.builtIn; }).map(rowOf);
      const builtIn = shown.filter(function (p) { return p.builtIn; }).map(rowOf);
      const installed = s.plugins.filter(function (p) { return !p.builtIn; });
      const parts: any[] = [backRow(nav)];
      const ext = deps.extensions;
      if (s.plugins.length) {
        parts.push(k.field({ key: "search", label: "Search", value: query, placeholder: "Name, author or description", search: true, onChange: function (v) { q[1](typeof v === "string" ? v : ""); } }));
        parts.push(k.block("summary", [k.text(pluginSummary(s.plugins) + (s.safeMode ? " · safe mode is on" : ""), "muted", "t")]));
      }
      parts.push.apply(parts, extra("The plugin library", ext && ext.pluginsTop ? function () { return ext.pluginsTop!(k, nav); } : null));
      if (installed.length) {
        parts.push(k.group("list", "Installed", rows.length ? rows : [k.row({ key: "none", label: "No plugin matches \"" + query.trim() + "\"" })]));
      } else {
        parts.push(k.group("list", "Installed", [s.pluginFilesSkipped ? k.row({
          key: "skipped", label: "Your plugins aren't loaded",
          subLabel: SKIPPED_WHY + ", so installed plugins aren't listed. " + (!s.safeMode ? "Reload Discord to load them."
            : s.safeModeReason === "config-unreadable" ? "Restart Discord to try again." : "Turn safe mode off, then reload Discord."),
        }) : k.row({
          key: "none", label: "No plugins yet",
          subLabel: "Put .js files in " + (s.pluginsPath || "Discord's files/fushicho/plugins folder") + " and reload Discord.",
        })]));
      }
      if (builtIn.length) parts.push(k.group("builtin", "Built into Fushicho", builtIn, "Written for Fushicho after the plugins of other clients. Off until you turn them on; an off one costs nothing."));
      parts.push.apply(parts, extra("Vendetta plugins", ext && ext.pluginsPage ? function () { return ext.pluginsPage!(k, nav); } : null));
      return k.page(parts.filter(Boolean));
    }

    function PluginPage(props: { nav: Nav; pluginId: string; path: string[] }) {
      const nav = props.nav;
      const id = props.pluginId;
      const s = deps.snapshot();
      const info = pluginInfo(id);
      if (!info) {
        return k.page([backRow(nav), k.group("missing", undefined, [k.row({ key: "missing", label: "Plugin \"" + id + "\" is not installed", subLabel: "It may have been removed. Reload Discord after adding it again." })])].filter(Boolean));
      }
      const root = pluginPage(id, info);
      const storage = deps.pluginStorage ? deps.pluginStorage(id) : null;
      const env: PageEnv | null = root && storage ? {
        pluginId: id, storage: storage, root: root, path: props.path, log: log,
        open: function (path) { nav.open(pluginPageId(id, path)); },
        rerender: nav.rerender,
        toast: toast,
      } : null;

      if (props.path.length) {
        const sub = root && subPage(root, props.path);
        if (!sub || !env) return k.page([backRow(nav), k.group("missing", undefined, [k.row({ key: "missing", label: "This settings page doesn't exist any more" })])].filter(Boolean));
        return k.page([backRow(nav)].concat(renderPage(k, sub, env)).filter(Boolean));
      }

      const st = statusOf(Object.assign({}, info, { speed: null }), s.safeMode); // it has a row of its own here
      const meta = [kindLabel(info), info.version ? "Version " + info.version : "", info.authors.length ? "By " + info.authors.join(", ") : ""].filter(Boolean).join(" · ");
      const parts: any[] = [backRow(nav)];
      parts.push(k.block("head", [
        k.text(info.name, "title", "n"),
        meta ? k.text(meta, "muted", "m") : null,
        info.description ? k.text(info.description, "body", "d") : null,
        k.text("ID: " + info.id, "muted", "id"),
      ]));
      const status = [
        k.switchRow({
          key: "enabled", label: "Enabled", subLabel: s.safeMode ? "Safe mode is on: plugins don't run until you turn it off." : undefined,
          icon: k.icon("PuzzlePieceIcon"), value: info.enabled, onValueChange: function (v) { deps.setPlugin(id, v); nav.rerender(); },
        }),
        k.row({ key: "status", label: "Status", subLabel: st.text, icon: k.icon(st.failed ? "CircleErrorIcon" : "CircleInformationIcon", st.failed ? "danger" : undefined), danger: st.failed }),
      ];
      if (info.speed) {
        status.push(k.row({
          key: "speed", label: "Speed", subLabel: info.speed.text + "\nTime its changes to Discord's functions take, from a sample of the calls. Its timers and event listeners aren't in it.",
          icon: k.icon(info.speed.slow ? "WarningIcon" : "CircleInformationIcon"),
        }));
      }
      if (info.running && deps.restartPlugin) {
        status.push(k.row({
          key: "restart-plugin", label: "Restart plugin", subLabel: "Stops it and starts it again", icon: k.icon("RetryIcon"),
          onPress: function () { deps.restartPlugin!(id); nav.rerender(); },
        }));
      }
      const needs = [
        info.parts.missing.length ? "Missing: " + info.parts.missing.join(", ") : "",
        info.parts.waiting.length ? "Not seen yet: " + info.parts.waiting.map(partName).join(", ") : "",
        info.parts.found.length ? "Found: " + info.parts.found.map(partName).join(", ") : "",
      ].filter(Boolean);
      if (needs.length && deps.discordCheck) {
        status.push(k.row({
          key: "discord-parts", label: "What it needs from Discord", subLabel: needs.join("\n"), arrow: true,
          icon: k.icon(info.parts.missing.length ? "WarningIcon" : "CircleInformationIcon", info.parts.missing.length ? "danger" : undefined),
          onPress: function () { nav.open("check"); },
        }));
      }
      parts.push(k.group("status", "Plugin", status));
      const ext = deps.extensions;
      parts.push.apply(parts, extra("This plugin's source", ext && ext.pluginPage ? function () { return ext.pluginPage!(id, k, nav); } : null));
      if (root && root.errors.length) {
        parts.push(k.group("problems", "Problems in this plugin's settings", root.errors.slice(0, 20).map(function (e, i) {
          return k.row({ key: "e" + i, label: e, danger: true, icon: k.icon("WarningIcon", "danger") });
        })));
      }
      if (root && env && root.items.length) {
        if (root.title && root.title !== info.name) parts.push(k.block("settings-title", [k.text(root.title, "title", "t")]));
        parts.push.apply(parts, renderPage(k, root, env));
      } else {
        parts.push(k.group("settings", "Settings", [k.row({ key: "none", label: "This plugin has no settings" })]));
      }
      const keys = root ? valueItems(root).map(function (it) { return it.key; }) : [];
      if (keys.length && storage) {
        parts.push(k.group("actions", "Actions", [k.row({
          key: "reset", label: "Reset settings", subLabel: "Puts all of this plugin's settings back to their defaults", danger: true,
          icon: k.icon("TrashIcon", "danger"),
          onPress: function () {
            const reset = function () {
              keys.forEach(function (key) {
                try {
                  storage.remove(key);
                } catch (e) {
                  log.warn("resetting " + id + "'s setting " + key + " failed:", errorMessage(e));
                }
              });
              log.info("reset the settings of plugin " + id);
              toast(info.name + ": settings reset");
              nav.rerender();
            };
            if (k.Alert && typeof k.Alert.alert === "function") {
              k.Alert.alert("Reset " + info.name + "?", "All of its settings go back to their defaults.", [
                { text: "Cancel", style: "cancel" },
                { text: "Reset", style: "destructive", onPress: reset },
              ]);
            } else {
              reset();
            }
          },
        })]));
      }
      return k.page(parts.filter(Boolean));
    }

    function tweakIcon(t: TweakInfo): any {
      if (t.state === "error" || t.state === "disabledByGuard") return k.icon("CircleErrorIcon", "danger");
      if (t.state === "notFound" || t.state === "partial") return k.icon("WarningIcon");
      return k.icon(t.group === "privacy" ? "ShieldIcon" : "WrenchIcon");
    }

    function TweaksPage(props: { nav: Nav }) {
      const nav = props.nav;
      const s = deps.snapshot();
      const groups: Array<[string, string, string | undefined]> = [
        ["privacy", "Privacy", "Native tweaks are applied by the loader when Discord starts."],
        ["stability", "Stability", undefined],
        ["speed", "Speed", "Less background work, not a faster Discord: compare start-up timings in the log."],
        ["other", "Other", undefined],
      ];
      const parts: any[] = [backRow(nav)];
      if (s.safeMode) parts.push(k.block("safe", [k.text("Safe mode is on: JavaScript tweaks stay off until you turn it off. Native tweaks still apply.", "muted", "t")]));
      groups.forEach(function (g) {
        const list = s.tweaks.filter(function (t) { return t.group === g[0]; });
        if (!list.length) return;
        parts.push(k.group("g:" + g[0], g[1], list.map(function (t) {
          const line = t.stateText + (t.status ? " · " + t.status : "");
          return k.row({
            key: "t:" + t.id, label: t.name, subLabel: t.description + "\n" + line, icon: tweakIcon(t),
            danger: t.state === "error" || t.state === "disabledByGuard",
            trailing: k.switch_(t.enabled, function (v) { deps.setTweak(t.id, v); nav.rerender(); }, false, "sw"),
            onPress: function () { nav.open("tweak:" + t.id); },
          });
        }), g[2]));
      });
      if (!s.tweaks.length) parts.push(k.group("tweaks", "Tweaks", [k.row({ key: "none", label: "No tweaks" })]));
      return k.page(parts.filter(Boolean));
    }

    function TweakPage(props: { nav: Nav; tweakId: string }) {
      const nav = props.nav;
      const s = deps.snapshot();
      const t = tweakInfo(props.tweakId);
      if (!t) return k.page([backRow(nav), k.group("missing", undefined, [k.row({ key: "missing", label: "No tweak \"" + props.tweakId + "\"" })])].filter(Boolean));
      const rows = [
        k.switchRow({
          key: "enabled", label: "Enabled",
          subLabel: t.native ? "Applied by the loader when Discord starts: a change needs a restart." : s.safeMode ? "Safe mode is on: this tweak stays off until you turn it off." : undefined,
          value: t.enabled, onValueChange: function (v) { deps.setTweak(t.id, v); nav.rerender(); },
        }),
        k.row({ key: "state", label: "State", subLabel: t.stateText + (t.status ? "\n" + t.status : ""), icon: tweakIcon(t), danger: t.state === "error" || t.state === "disabledByGuard" }),
      ];
      if (t.found.length) rows.push(k.row({ key: "found", label: "Found in Discord", subLabel: t.found.join(", ") }));
      if (t.missing.length) rows.push(k.row({ key: "missing", label: "Not found", subLabel: t.missing.join(", ") }));
      // The state line has the note already for these.
      if (t.note && t.state !== "partial" && t.state !== "error" && !(t.native && t.state === "notFound")) rows.push(k.row({ key: "note", label: "Note", subLabel: t.note }));
      if (t.state === "restartNeeded") {
        // Native tweaks are applied by the loader as the process starts; JavaScript tweaks on each load.
        rows.push(t.native || !deps.reload
          ? k.row({ key: "apply", label: "Restart Discord", subLabel: "Closes and reopens Discord to apply this change", icon: k.icon("RetryIcon"), onPress: deps.restart })
          : k.row({ key: "apply", label: "Reload Discord", subLabel: "Applies this change; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }));
      }
      const parts: any[] = [
        backRow(nav),
        k.block("head", [k.text(t.name, "title", "n"), k.text(t.description, "body", "d"), k.text("ID: " + t.id + (t.native ? " · native" : ""), "muted", "id")]),
        k.group("report", "Report", rows, s.discordVersion ? "On Discord " + s.discordVersion + ". The same states are in the log line starting \"tweaks:\"." : undefined),
      ];
      if (t.options.length && deps.setTweakOption) {
        const setOption = deps.setTweakOption;
        parts.push(k.group("options", "What it skips", t.options.map(function (o) {
          return k.switchRow({
            key: "o:" + o.key, label: o.label, subLabel: o.description || undefined, value: o.enabled,
            onValueChange: function (v) { setOption(t.id, o.key, v); nav.rerender(); },
          });
        })));
      }
      return k.page(parts.filter(Boolean));
    }

    function LogsPage(props: { nav: Nav }) {
      const nav = props.nav;
      const share = deps.shareLog;
      const diag = deps.shareDiagnostics;
      const lines = deps.recentLog ? deps.recentLog().slice(-RECENT_LINES) : [];
      return k.page([
        backRow(nav),
        k.group("share", "Share", share ? [
          k.row({ key: "log-loader", label: "Share loader log", subLabel: "logs/loader.log: the loader's and the core's lines", icon: k.icon("FileIcon"), onPress: function () { share("loader"); } }),
          k.row({ key: "log-core", label: "Share core log", subLabel: "logs/core.log: the core's recent lines", icon: k.icon("FileIcon"), onPress: function () { share("core"); } }),
        ] : [k.row({ key: "none", label: "Sharing logs is not available" })]),
        deps.crashes ? k.group("crashes", "Crashes", [k.row({
          key: "crashes", label: "Crashes", subLabel: crashCount(deps.crashes().length),
          icon: k.icon("CircleErrorIcon"), arrow: true, onPress: function () { nav.open("crashes"); },
        })]) : null,
        deps.discordCheck ? k.group("check", undefined, [k.row({
          key: "discord-check", label: "Discord check", subLabel: "Which parts of this Discord version plugins can use",
          icon: k.icon("MagnifyingGlassIcon"), arrow: true, onPress: function () { nav.open("check"); },
        })]) : null,
        diag ? k.group("diagnostics", "Diagnostics", [
          k.row({ key: "diag-share", label: "Share diagnostics", subLabel: "Versions, tweak report, plugins and recent log lines in one text", icon: k.icon("FileIcon"), onPress: function () { diag("share"); } }),
          k.row({ key: "diag-copy", label: "Copy diagnostics", subLabel: "The same text, to the clipboard", icon: k.icon("CopyIcon"), onPress: function () { diag("copy"); } }),
        ], "Tokens, passwords, emails, link user names and queries, and long IDs are replaced by <...> first. The loader and core logs are shared as they are.") : null,
        k.group("recent", "Recent lines", [k.row({ key: "refresh", label: "Refresh", icon: k.icon("RetryIcon"), onPress: nav.rerender })],
          lines.length ? "The newest " + lines.length + " lines are below." : undefined),
        lines.length ? k.block("lines", [k.text(lines.join("\n"), "mono", "t")]) : k.block("lines", [k.text("No lines yet.", "muted", "t")]),
      ].filter(Boolean));
    }

    function CrashesPage(props: { nav: Nav }) {
      const nav = props.nav;
      const list = deps.crashes ? deps.crashes() : [];
      const parts: any[] = [backRow(nav)];
      if (!list.length) {
        parts.push(k.group("none", undefined, [k.row({ key: "none", label: "No crashes recorded", subLabel: "Discord's \"Something went wrong\" screens are listed here." })]));
        return k.page(parts.filter(Boolean));
      }
      parts.push(k.group("actions", undefined, [
        k.row({ key: "clear", label: "Clear the list", icon: k.icon("TrashIcon"), onPress: function () { if (deps.clearCrashes) deps.clearCrashes(); nav.rerender(); } }),
      ], crashCount(list.length) + ", newest first. Each was also written to core.log."));
      list.forEach(function (c, i) {
        const about = [c.message];
        if (c.plugin) about.push("Plugin file in the stack: " + c.plugin);
        if (c.reactError !== null) about.push(reactErrorNote(c.reactError));
        parts.push(k.group("c" + i, crashTime(c.at) + (c.discord ? " · Discord " + c.discord : ""), [
          k.row({ key: "crash", label: c.plugin ? "In plugin file " + c.plugin : "Discord's error screen", subLabel: about.join("\n"), icon: k.icon("CircleErrorIcon") }),
        ]));
        if (c.stack) parts.push(k.block("s" + i, [k.text(c.stack.split("\n").slice(0, 8).join("\n"), "mono", "t")]));
      });
      return k.page(parts.filter(Boolean));
    }

    function CheckPage(props: { nav: Nav }) {
      const nav = props.nav;
      const all = deps.discordCheck ? deps.discordCheck() : [];
      const share = deps.shareDiagnostics;
      const of = function (state: string): PartResult[] { return all.filter(function (p) { return p.state === state; }); };
      const row = function (p: PartResult, note: string): any {
        return k.row({
          key: "part:" + p.key, label: p.does, danger: p.state === "changed", icon: k.icon(p.state === "changed" ? "WarningIcon" : "CircleInformationIcon", p.state === "changed" ? "danger" : undefined),
          subLabel: [note, p.plugins.length ? "Used by " + p.plugins.join(", ") : "", p.key.slice(p.key.indexOf(":") + 1)].filter(Boolean).join("\n"),
        });
      };
      const changed = of("changed");
      const unseen = of("not seen");
      const found = of("found");
      return k.page([
        backRow(nav),
        k.block("intro", [k.text("Plugins hook into parts of Discord, and those change between Discord versions. This is what is there right now" + (deps.snapshot().discordVersion ? ", on Discord " + deps.snapshot().discordVersion : "") + ".", "muted", "t")]),
        k.group("sum", undefined, [
          k.row({ key: "check-again", label: found.length + " found, " + changed.length + " changed, " + unseen.length + " not seen yet", subLabel: "Tap to check again", icon: k.icon("RetryIcon"), onPress: nav.rerender }),
          share ? k.row({ key: "check-share", label: "Share the result", subLabel: "Share diagnostics has it, with versions and logs", icon: k.icon("FileIcon"), onPress: function () { share("share"); } }) : null,
        ].filter(Boolean)),
        changed.length ? k.group("changed", "Changed in this Discord", changed.map(function (p) { return row(p, "Missing: " + p.missing.join(", ")); }), "Plugins that need these do nothing, or only part of their work.") : null,
        unseen.length ? k.group("unseen", "Not seen yet", unseen.map(function (p) { return row(p, p.hint); }), "Discord loads many parts only when a screen first opens. If one stays here after that, this Discord version moved it.") : null,
        found.length ? k.group("found", "Found", [k.row({ key: "found", label: plural(found.length, "part"), subLabel: found.map(function (p) { return p.does; }).join(", "), icon: k.icon("CheckmarkLargeIcon") })]) : null,
      ].filter(Boolean));
    }

    function AboutPage(props: { nav: Nav }) {
      const nav = props.nav;
      const s = deps.snapshot();
      const info = function (key: string, label: string, value: string) {
        return k.row({ key: key, label: label, trailing: undefined, subLabel: value });
      };
      return k.page([
        backRow(nav),
        k.group("versions", "Versions", [
          info("core", "Fushicho core", s.version),
          info("loader", "Loader", s.loaderVersion || "unknown"),
          info("discord", "Discord", s.discordVersion || "unknown"),
        ]),
        k.group("folders", "Folders", [info("plugins-path", "Plugins folder", s.pluginsPath || "unknown")]),
        k.group("internals", "What Fushicho found", [
          info("modules", "Discord modules seen", String(s.moduleCount === undefined ? "?" : s.moduleCount) + (s.pathCount ? " (" + s.pathCount + " with paths)" : "")),
          info("ui", "Settings screens", k.native ? "Drawn with Discord's components" : "Drawn with plain views (Discord's components were not found)"),
          info("parts", "Discord parts", (k.found.length ? "Found: " + k.found.join(", ") : "None found") + (k.missing.length ? "\nMissing: " + k.missing.join(", ") : "")),
          info("icon", "Fushicho icon", k.flameRoute()),
        ]),
      ].filter(Boolean));
    }

    function ExtensionPage(props: { nav: Nav; name: string }) {
      const nav = props.nav;
      const ext = deps.extensions;
      const parts = ext && ext.pageTitle(props.name) ? ext.page(props.name, k, nav) : [k.group("missing", undefined, [k.row({ key: "missing", label: "This page doesn't exist" })])];
      return k.page([backRow(nav)].concat(parts).filter(Boolean));
    }

    return { ExtensionPage: ExtensionPage, MainPage: MainPage, PluginsPage: PluginsPage, PluginPage: PluginPage, TweaksPage: TweaksPage, TweakPage: TweakPage, LogsPage: LogsPage, CrashesPage: CrashesPage, AboutPage: AboutPage, CheckPage: CheckPage };
  }

  // ------------------------------------------------------------ the screen
  let Screen: any = null;

  function build(): any {
    const kit = getKit();
    if (!kit) return null;
    const k: Kit = kit;
    const React = k.React;
    const h = k.h;
    const pages = makePages(k);
    const N = k.NavigationNative;
    const useNavigation = N && typeof N.useNavigation === "function" ? N.useNavigation : null;

    function componentFor(id: string): { C: any; props: any } {
      const ref = parsePageId(id) || { kind: "main", pluginId: "", path: [] };
      switch (ref.kind) {
        case "plugins": return { C: pages.PluginsPage, props: {} };
        case "tweaks": return { C: pages.TweaksPage, props: {} };
        case "tweak": return { C: pages.TweakPage, props: { tweakId: ref.pluginId } };
        case "logs": return { C: pages.LogsPage, props: {} };
        case "crashes": return { C: pages.CrashesPage, props: {} };
        case "about": return { C: pages.AboutPage, props: {} };
        case "check": return { C: pages.CheckPage, props: {} };
        case "plugin": return { C: pages.PluginPage, props: { pluginId: ref.pluginId, path: ref.path } };
        case "compat": return { C: pages.ExtensionPage, props: { name: ref.pluginId } };
      }
      return { C: pages.MainPage, props: {} };
    }

    // React Navigation doesn't throw when a pushed route isn't registered (it
    // only logs that no navigator handled the action), so the tap would do
    // nothing. When the navigator lists its routes and ours isn't among them,
    // the in-screen stack is used instead.
    function hasPageRoute(navigation: any): boolean {
      let names: unknown;
      try {
        const state = typeof navigation.getState === "function" ? navigation.getState() : null;
        names = state && state.routeNames;
      } catch (_) {
        names = undefined;
      }
      if (!Array.isArray(names) || names.indexOf(routes.page) !== -1) return true;
      if (!routeWarned) log.warn("settings: Discord's navigator has no " + routes.page + " route; pages open inside the screen");
      routeWarned = true;
      return false;
    }

    function FushichoSettingsScreen(props: any) {
      // React Navigation passes `navigation` and `route` to screens; the hook is
      // the fallback. It is called on every render (when it exists) to keep the
      // hook order stable, and may throw outside a navigator.
      let hooked: any = null;
      if (useNavigation) {
        try {
          hooked = useNavigation();
        } catch (_) {
          hooked = null;
        }
      }
      const navigation = (props && props.navigation) || hooked;
      const params = props && props.route && props.route.params;
      const requested = params && typeof params.fushichoPage === "string" && parsePageId(params.fushichoPage) ? params.fushichoPage : "main";
      const st = React.useState(null);
      const tick = React.useState(0);
      let state: { base: string; stack: string[] } = st[0] && st[0].base === requested ? st[0] : { base: requested, stack: [requested] };
      const pageId = state.stack[state.stack.length - 1];
      const title = titleOf(pageId);

      const rerender = function () { tick[1](function (n: number) { return n + 1; }); };
      const setStack = function (stack: string[]) {
        state = { base: requested, stack: stack };
        st[1](state);
      };
      const back = function () { if (state.stack.length > 1) setStack(state.stack.slice(0, -1)); };
      const open = function (id: string) {
        if (!parsePageId(id)) {
          log.warn("settings: no page " + JSON.stringify(id));
          return;
        }
        if (navigation && typeof navigation.push === "function" && routes.canPush() && hasPageRoute(navigation)) {
          try {
            navigation.push(routes.page, { fushichoPage: id, title: titleOf(id) });
            return;
          } catch (e) {
            if (!pushWarned) log.warn("settings: opening a page on Discord's navigation failed, using the in-screen stack:", errorMessage(e));
            pushWarned = true;
          }
        }
        setStack(state.stack.concat([id]));
      };

      // Discord keeps the pages below the open one drawn as they were: what was changed on the
      // page above (a plugin turned off, a crash list cleared) shows once this one is back.
      React.useEffect(function () {
        if (!navigation || typeof navigation.addListener !== "function") return undefined;
        let left = false;
        const stops: any[] = [];
        try {
          stops.push(navigation.addListener("blur", function () { left = true; }));
          stops.push(navigation.addListener("focus", function () {
            if (left) rerender();
            left = false;
          }));
        } catch (_) {
          /* the page still redraws when something on it is tapped */
        }
        return function () {
          stops.forEach(function (stop) { if (typeof stop === "function") stop(); });
        };
      }, [navigation]);

      React.useEffect(function () {
        if (!navigation || typeof navigation.setOptions !== "function") return;
        try {
          navigation.setOptions({ title: title });
        } catch (_) {
          /* the header keeps Discord's title */
        }
      }, [navigation, title]);

      const depth = state.stack.length;
      React.useEffect(function () {
        const BH = k.BackHandler;
        if (depth < 2 || !BH || typeof BH.addEventListener !== "function") return undefined;
        let sub: any;
        const onBack = function () { back(); return true; };
        try {
          sub = BH.addEventListener("hardwareBackPress", onBack);
        } catch (_) {
          return undefined;
        }
        return function () {
          try {
            if (sub && typeof sub.remove === "function") sub.remove();
            else if (typeof BH.removeEventListener === "function") BH.removeEventListener("hardwareBackPress", onBack);
          } catch (_) {
            /* ignore */
          }
        };
      }, [depth]);

      const nav: Nav = { open: open, back: back, rerender: rerender, backTo: depth > 1 ? titleOf(state.stack[depth - 2]) : null };
      const target = componentFor(pageId);
      const pageProps: any = { nav: nav, tick: tick[0] };
      Object.keys(target.props).forEach(function (key) { pageProps[key] = target.props[key]; });
      return h(k.Boundary, { key: pageId, what: "The " + title + " page" }, h(target.C, pageProps));
    }
    return FushichoSettingsScreen;
  }

  return {
    getScreen: function (): any {
      if (!Screen) Screen = build();
      return Screen;
    },
    titleOf: titleOf,
  };
}
