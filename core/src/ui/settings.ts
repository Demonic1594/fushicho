import type { Logger } from "../logger";
import type { Metro } from "../metro";
import type { PluginInfo } from "../plugins";
import type { Scope } from "../scope";
import type { TweakInfo } from "../tweaks/index";
import { later } from "../util";

/**
 * "Fushicho" entry in Discord's settings, plus `openSettings()`.
 *
 * UNVERIFIED ON A DEVICE: everything below depends on Discord internals that
 * change between versions. The approach follows what open-source mods for
 * Discord's React Native app have used (ideas only, no code):
 *  - A module exports `SETTING_RENDERER_CONFIG`, a map of setting keys to row
 *    configs. A row `{ type: "route", title, screen: { route, getComponent } }`
 *    opens a screen. We add our row by turning that export into a getter that
 *    returns Discord's map plus our key.
 *  - `SettingsOverviewScreen` (a module's default export) renders an element
 *    tree holding `sections: [{ label, settings: [keys] }]`. We add a section
 *    with our key after the one that contains "ACCOUNT".
 *  - `getRootNavigationRef()` (found by that prop) can navigate to our route.
 * Every step is optional and checked: if a step doesn't match this Discord
 * build we log it and leave Discord's UI as it is. The section is only added
 * when our row config is in place, so Discord never sees an unknown key.
 * If the entry can't be added, `fushicho.ui.openSettings()` falls back to a
 * plain React Native Alert with the most important actions.
 */

export const ROUTE = "FUSHICHO_SETTINGS";
const RENDERER_KEY = "SETTING_RENDERER_CONFIG";
const TITLE = "Fushicho";
// Source paths Discord's modules report (see metro.waitForPath).
const OVERVIEW_PATH = "modules/user_settings/overview/native/SettingsOverviewScreen.tsx";

const COLORS = {
  bg: "#1e1f22",
  card: "#2b2d31",
  text: "#f2f3f5",
  muted: "#b5bac1",
  danger: "#f23f43",
  accent: "#5865f2",
  ok: "#23a55a",
};

export interface SettingsSnapshot {
  version: string;
  loaderVersion: string | null;
  discordVersion: string | null;
  safeMode: boolean;
  safeModeReason: string | null;
  bridgeProblem: string | null;
  pluginsPath: string | null;
  plugins: PluginInfo[];
  tweaks: TweakInfo[];
}

export interface SettingsDeps {
  metro: Metro;
  log: Logger;
  scope: Scope;
  snapshot(): SettingsSnapshot;
  setSafeMode(on: boolean): void;
  setTweak(id: string, on: boolean): void;
  setPlugin(id: string, on: boolean): void;
  restart(): void;
  /** Shares (or copies) one of Fushicho's log files: "loader" or "core". */
  shareLog?(which: "loader" | "core"): void;
}

export function createSettingsUi(deps: SettingsDeps) {
  const { metro, log, scope } = deps;
  let rowInstalled = false;
  let sectionWarned = false;
  let overviewPatched = false;
  let createListPatched = false;
  let sectionShown = false;
  let installed = false;
  let Screen: any = null;

  function react(): any {
    return metro.find(metro.filters.byProps("createElement", "useState", "Component"));
  }

  function rn(): any {
    return metro.find(metro.filters.byProps("View", "Text", "ScrollView", "Switch"));
  }

  // ------------------------------------------------------------ the screen
  function buildScreen(): any {
    const React = react();
    const RN = rn();
    if (!React || !RN) {
      log.warn("settings: React or React Native not found; can't build the screen");
      return null;
    }
    const h = React.createElement;
    const Touchable = RN.Pressable || RN.TouchableOpacity;

    function Boundary(this: any, props: any) {
      React.Component.call(this, props);
      this.state = { error: null };
    }
    Boundary.prototype = Object.create(React.Component.prototype);
    Boundary.prototype.constructor = Boundary;
    (Boundary as any).getDerivedStateFromError = function (error: unknown) { return { error: error }; };
    Boundary.prototype.componentDidCatch = function (error: unknown) { log.error("settings screen crashed:", error); };
    Boundary.prototype.render = function () {
      if (!this.state.error) return this.props.children;
      return h(RN.View, { style: { flex: 1, padding: 16, backgroundColor: COLORS.bg } },
        h(RN.Text, { style: { color: COLORS.danger } }, "The Fushicho screen failed to render: " + String(this.state.error)));
    };

    function label(text: string, style?: any) {
      return h(RN.Text, { style: [{ color: COLORS.text, fontSize: 16 }, style] }, text);
    }
    function sub(text: string, color?: string) {
      return text ? h(RN.Text, { style: { color: color || COLORS.muted, fontSize: 13, marginTop: 2 } }, text) : null;
    }
    function card(title: string, children: any[]) {
      return h(RN.View, { key: title, style: { marginBottom: 20 } },
        h(RN.Text, { style: { color: COLORS.muted, fontSize: 12, fontWeight: "bold", marginBottom: 6 } }, title.toUpperCase()),
        h(RN.View, { style: { backgroundColor: COLORS.card, borderRadius: 12, overflow: "hidden" } }, children));
    }
    function switchRow(key: string, title: string, note: string, value: boolean, onChange: (v: boolean) => void, noteColor?: string, disabled?: boolean) {
      return h(RN.View, { key: key, style: { flexDirection: "row", alignItems: "center", padding: 14 } },
        h(RN.View, { style: { flex: 1, paddingRight: 12 } }, label(title), sub(note, noteColor)),
        h(RN.Switch, { value: value, onValueChange: onChange, disabled: !!disabled }));
    }
    function button(key: string, text: string, onPress: () => void, color?: string) {
      return h(Touchable, { key: key, onPress: onPress, accessibilityRole: "button", style: { padding: 14 } },
        label(text, { color: color || COLORS.accent, fontWeight: "bold" }));
    }

    function Content() {
      const state = React.useState(0);
      const rerender = function () { state[1](function (n: number) { return n + 1; }); };
      const s = deps.snapshot();
      const status = [
        "Core " + s.version + (s.loaderVersion ? " · loader " + s.loaderVersion : ""),
        s.discordVersion ? "Discord " + s.discordVersion : "",
        s.bridgeProblem ? "Settings can't be saved: " + s.bridgeProblem : "",
      ].filter(Boolean).join("\n");

      const safeNote = s.safeMode
        ? (s.safeModeReason === "crash-loop" ? "On because Discord kept crashing. "
          : s.safeModeReason === "config-unreadable" ? "On for this start because Fushicho's config file could not be read; restart Discord to try again. "
          : "On. ") + "Plugins and tweaks are off."
        : "Turns plugins and tweaks off.";

      const tweakRows = s.tweaks.length ? s.tweaks.map(function (t) {
        const note = t.error ? "Error: " + t.error : [t.description, t.status].filter(Boolean).join("\n");
        return switchRow("t:" + t.id, t.name, note, t.enabled, function (v) { deps.setTweak(t.id, v); rerender(); }, t.error ? COLORS.danger : undefined);
      }) : [h(RN.View, { key: "none", style: { padding: 14 } }, sub("No tweaks."))];

      const pluginRows = s.plugins.length ? s.plugins.map(function (p) {
        const note = p.error ? "Error: " + p.error : [p.description, p.version ? "v" + p.version : ""].filter(Boolean).join(" · ");
        return switchRow("p:" + p.id, p.name, note, p.enabled, function (v) { deps.setPlugin(p.id, v); rerender(); }, p.error ? COLORS.danger : undefined);
      }) : [h(RN.View, { key: "none", style: { padding: 14 } },
        sub("No plugins yet. Put .js files in " + (s.pluginsPath || "Discord's files/fushicho/plugins folder") + " and restart Discord."))];

      return h(RN.ScrollView, { style: { flex: 1, backgroundColor: COLORS.bg }, contentContainerStyle: { padding: 16 } },
        h(RN.View, { style: { marginBottom: 20 } }, label(TITLE, { fontSize: 22, fontWeight: "bold" }), sub(status, s.bridgeProblem ? COLORS.danger : undefined)),
        card("Safe mode", [switchRow("safe", "Safe mode", safeNote, s.safeMode, function (v) { deps.setSafeMode(v); rerender(); }, s.safeMode ? COLORS.danger : undefined)]),
        card("Tweaks", tweakRows),
        card("Plugins", pluginRows),
        card("Logs", deps.shareLog ? [
          button("log-loader", "Share loader log", function () { deps.shareLog!("loader"); }),
          button("log-core", "Share core log", function () { deps.shareLog!("core"); }),
        ] : [h(RN.View, { key: "none", style: { padding: 14 } }, sub("Not available."))]),
        card("App", [button("restart", "Restart Discord", deps.restart)]));
    }

    return function FushichoSettingsScreen() {
      return h(Boundary, null, h(Content, null));
    };
  }

  function getScreen(): any {
    if (!Screen) Screen = buildScreen();
    return Screen;
  }

  // ------------------------------------------------------------ the row
  const row = {
    type: "route",
    parent: null,
    // Discord renamed title to useTitle (a hook) in 2026; both are given.
    title: function () { return TITLE; },
    useTitle: function () { return TITLE; },
    screen: { route: ROUTE, getComponent: function () { return getScreen(); } },
  };

  function installRow(mod: any): void {
    let desc: PropertyDescriptor | undefined;
    try {
      desc = Object.getOwnPropertyDescriptor(mod, RENDERER_KEY);
    } catch (_) {
      desc = undefined;
    }
    if (!desc) {
      log.warn("settings: " + RENDERER_KEY + " is not an own property; entry not added");
      return;
    }
    const original = desc;
    const merge = function (base: any): any {
      if (base == null || typeof base !== "object") return base;
      const out: any = {};
      Object.keys(base).forEach(function (k) { out[k] = base[k]; });
      out[ROUTE] = row;
      return out;
    };
    if (!original.configurable) {
      if ("value" in original && original.writable) {
        const before = mod[RENDERER_KEY];
        mod[RENDERER_KEY] = merge(before);
        scope.onDispose(function () { if (mod[RENDERER_KEY] && mod[RENDERER_KEY][ROUTE] === row) mod[RENDERER_KEY] = before; });
        rowInstalled = true;
        log.info("settings: row added (static copy)");
      } else {
        log.warn("settings: " + RENDERER_KEY + " can't be changed; entry not added");
      }
      return;
    }
    let stored = "value" in original ? original.value : undefined;
    let lastBase: any = {};
    let lastMerged: any;
    Object.defineProperty(mod, RENDERER_KEY, {
      configurable: true,
      enumerable: !!original.enumerable,
      get: function () {
        const base = original.get ? original.get.call(mod) : stored;
        if (base !== lastBase) {
          lastBase = base;
          lastMerged = merge(base);
        }
        return lastMerged;
      },
      set: function (v) {
        if (original.set) original.set.call(mod, v);
        else stored = v;
      },
    });
    scope.onDispose(function () {
      if (!original.get) original.value = stored;
      Object.defineProperty(mod, RENDERER_KEY, original);
    });
    rowInstalled = true;
    log.info("settings: row added");
  }

  // ------------------------------------------------------------ the section
  function findSectionsHolder(root: any): any {
    const seen: any[] = [];
    let budget = 400;
    function visit(node: any, depth: number): any {
      if (node == null || typeof node !== "object" || depth > 12 || budget-- <= 0) return null;
      if (seen.indexOf(node) !== -1) return null;
      seen.push(node);
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const r = visit(node[i], depth + 1);
          if (r) return r;
        }
        return null;
      }
      const sections = node.sections;
      if (Array.isArray(sections) && sections.length && sections.every(function (s: any) { return s && Array.isArray(s.settings); })) return node;
      const props = node.props;
      if (props && typeof props === "object") {
        const keys = Object.keys(props);
        for (let i = 0; i < keys.length; i++) {
          const v = props[keys[i]];
          if (v && typeof v === "object") {
            const r = visit(v, depth + 1);
            if (r) return r;
          }
        }
      }
      return null;
    }
    return visit(root, 0);
  }

  /** A copy of `sections` with Fushicho's section after the account section, or null when it is there already. */
  function withSection(sections: any[]): any[] | null {
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      if (sec && Array.isArray(sec.settings) && sec.settings.indexOf(ROUTE) !== -1) return null;
    }
    const copy = sections.slice();
    let at = -1;
    for (let i = 0; i < copy.length; i++) {
      const sec = copy[i];
      if (sec && Array.isArray(sec.settings) && sec.settings.indexOf("ACCOUNT") !== -1) { at = i + 1; break; }
    }
    if (at < 0) at = Math.min(1, copy.length);
    copy.splice(at, 0, { label: TITLE, title: TITLE, settings: [ROUTE] });
    return copy;
  }

  function hasAccountSection(sections: any): boolean {
    if (!Array.isArray(sections)) return false;
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      if (sec && Array.isArray(sec.settings) && sec.settings.indexOf("ACCOUNT") !== -1) return true;
    }
    return false;
  }

  function noteShown(how: string): void {
    if (sectionShown) return;
    sectionShown = true;
    log.info("settings: section added (" + how + ")");
  }

  // Discord 350+: the screen returns <List node={node} />, with node memoized.
  // Clone the element with a new node instead of changing Discord's node.
  let lastNode: any;
  let lastPatchedNode: any;
  function cloneWithSection(ret: any): any {
    if (!ret || typeof ret !== "object" || !ret.props || typeof ret.props !== "object") return undefined;
    const React = react();
    if (!React || typeof React.cloneElement !== "function") return undefined;
    const keys = Object.keys(ret.props);
    for (let i = 0; i < keys.length; i++) {
      const node = ret.props[keys[i]];
      if (!node || typeof node !== "object" || !Array.isArray(node.sections)) continue;
      if (node !== lastNode) {
        const sections = withSection(node.sections);
        lastNode = node;
        if (!sections) {
          lastPatchedNode = node;
        } else {
          const copy: any = {};
          Object.keys(node).forEach(function (k) { copy[k] = node[k]; });
          copy.sections = sections;
          lastPatchedNode = copy;
        }
      }
      const extra: any = {};
      extra[keys[i]] = lastPatchedNode;
      noteShown("overview screen");
      return React.cloneElement(ret, extra);
    }
    return undefined;
  }

  function injectSection(tree: any): void {
    if (!rowInstalled) return;
    const holder = findSectionsHolder(tree);
    if (!holder) {
      if (!sectionWarned) log.warn("settings: SettingsOverviewScreen layout not recognised; section not added");
      sectionWarned = true;
      return;
    }
    const copy = withSection(holder.sections);
    if (!copy) return;
    try {
      holder.sections = copy;
      noteShown("overview tree");
    } catch (e) {
      if (!sectionWarned) log.warn("settings: could not add the section:", e);
      sectionWarned = true;
    }
  }

  function overviewAfter(_args: any[], ret: any): any {
    if (!rowInstalled) return ret;
    try {
      const cloned = cloneWithSection(ret);
      if (cloned) return cloned;
    } catch (e) {
      log.warn("settings: adding the section by copy failed, trying in place:", e);
    }
    injectSection(ret);
    return ret;
  }

  function patchOverview(mod: any, how: string): void {
    if (overviewPatched) return;
    const def = mod && mod.default;
    if (typeof def === "function") {
      scope.patcher.after(mod, "default", overviewAfter);
    } else if (def && typeof def === "object" && typeof def.type === "function") {
      scope.patcher.after(def, "type", overviewAfter);
    } else {
      log.warn("settings: SettingsOverviewScreen has an unknown shape; section not added");
      return;
    }
    overviewPatched = true;
    log.info("settings: overview screen patched (found " + how + ")");
  }

  // Discord's settings lists are built with createList({ sections, ... }).
  // Adding the section to the overview's sections there works even when the
  // overview screen itself isn't found.
  function patchCreateList(mod: any): void {
    if (createListPatched || !mod || typeof mod.createList !== "function") return;
    scope.patcher.before(mod, "createList", function (args: any[]) {
      if (!rowInstalled) return;
      const config = args[0];
      if (!config || typeof config !== "object" || !hasAccountSection(config.sections)) return;
      const sections = withSection(config.sections);
      if (!sections) return;
      const copy: any = {};
      Object.keys(config).forEach(function (k) { copy[k] = config[k]; });
      copy.sections = sections;
      args[0] = copy;
      noteShown("createList");
    });
    createListPatched = true;
    log.info("settings: createList patched");
  }

  const isOverviewModule = function (e: any): boolean {
    if (e == null || (typeof e !== "object" && typeof e !== "function")) return false;
    const d = e.default;
    if (!d) return false;
    const fn = typeof d === "function" ? d : d.type;
    return typeof fn === "function" && (fn.name === "SettingsOverviewScreen" || fn.displayName === "SettingsOverviewScreen");
  };

  function install(): void {
    if (installed) return;
    installed = true;
    try {
      // onEach, not waitFor: if one match can't take the row, the next one still gets a try.
      let stopRowWatch: (() => void) | null = null;
      let rowDoneEarly = false;
      stopRowWatch = scope.onEach(metro.filters.byProps(RENDERER_KEY), function (mod) {
        if (rowInstalled) return;
        try {
          installRow(mod);
        } catch (e) {
          log.error("settings: adding the row failed:", e);
        }
        if (rowInstalled) {
          if (stopRowWatch) stopRowWatch();
          else rowDoneEarly = true;
        }
      });
      if (rowDoneEarly) stopRowWatch();
      const overview = function (how: string) {
        return function (mod: any) {
          try {
            patchOverview(mod, how);
          } catch (e) {
            log.error("settings: patching the overview failed:", e);
          }
        };
      };
      scope.waitForPath(OVERVIEW_PATH, overview("by path"));
      scope.waitFor(isOverviewModule, overview("by name"));
      scope.waitFor(metro.filters.byProps("createList"), function (mod) {
        try {
          patchCreateList(mod);
        } catch (e) {
          log.error("settings: patching createList failed:", e);
        }
      });
    } catch (e) {
      log.error("settings: setup failed:", e);
    }
  }

  function reportLater(): void {
    later(function () {
      log.info("settings: row " + (rowInstalled ? "added" : "missing") + ", overview " + (overviewPatched ? "patched" : "not found") +
        ", createList " + (createListPatched ? "patched" : "not found") + ", section " + (sectionShown ? "shown" : "not shown yet") +
        "; " + metro.moduleCount + " modules seen, " + metro.pathCount + " with paths");
      if (!rowInstalled) {
        log.warn("settings: Discord's settings modules not seen yet (" + RENDERER_KEY + "); the Fushicho entry appears only if this Discord version matches. fushicho.ui.openSettings() still works.");
      }
    }, 30000);
  }

  // ------------------------------------------------------------ open
  function openSettings(): boolean {
    if (rowInstalled) {
      try {
        const nav = metro.find(metro.filters.byProps("getRootNavigationRef"));
        const ref = nav && nav.getRootNavigationRef();
        if (ref && typeof ref.navigate === "function" && (typeof ref.isReady !== "function" || ref.isReady())) {
          ref.navigate(ROUTE);
          return true;
        }
      } catch (e) {
        log.warn("settings: navigating to the screen failed, using the fallback:", e);
      }
    }
    try {
      const RN = metro.find(metro.filters.byProps("Alert"));
      const Alert = RN && RN.Alert;
      if (Alert && typeof Alert.alert === "function") {
        const s = deps.snapshot();
        const running = s.plugins.filter(function (p) { return p.running; }).length;
        const on = s.tweaks.filter(function (t) { return t.enabled; }).map(function (t) { return t.name; });
        const message = [
          "Safe mode: " + (s.safeMode ? "on" + (s.safeModeReason ? " (" + s.safeModeReason + ")" : "") : "off"),
          "Plugins running: " + running + " of " + s.plugins.length,
          "Tweaks on: " + (on.length ? on.join(", ") : "none"),
        ].join("\n");
        Alert.alert(TITLE + " " + s.version, message, [
          { text: s.safeMode ? "Safe mode off" : "Safe mode on", onPress: function () { deps.setSafeMode(!s.safeMode); } },
          { text: "Restart", onPress: deps.restart },
          { text: "Close", style: "cancel" },
        ]);
        return true;
      }
    } catch (e) {
      log.error("settings: the fallback dialog failed:", e);
    }
    log.warn("settings: no way to open settings in this Discord version");
    return false;
  }

  return {
    install: install,
    reportLater: reportLater,
    openSettings: openSettings,
    get rowInstalled() { return rowInstalled; },
    get sectionShown() { return sectionShown; },
  };
}
