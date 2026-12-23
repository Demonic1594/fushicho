import { hinted, type Metro } from "../metro";
import type { Scope } from "../scope";
import { later } from "../util";
import { createKit } from "./kit";
import { createScreens, inUse, parsePageId, TITLE, type ScreenDeps, type SettingsSnapshot } from "./screens";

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
 *  - The row's `IconComponent` returns `<TableRow.Icon .../>` with the flame
 *    (Discord's own fire icon if this build has one, else ours; see kit.ts).
 *  - A second route, PAGE_ROUTE, carries every sub page; screens push it
 *    with React Navigation's `navigation.push` (see screens.ts).
 * Every step is optional and checked: if a step doesn't match this Discord
 * build we log it and leave Discord's UI as it is. The section is only added
 * when our row config is in place, so Discord never sees an unknown key.
 * If the entry can't be added, `fushicho.ui.openSettings()` falls back to a
 * plain React Native Alert with the most important actions.
 */

export const ROUTE = "FUSHICHO_SETTINGS";
/** Route of every sub page (Plugins, a plugin's page, ...); the page id is a route param. */
export const PAGE_ROUTE = "FUSHICHO_SETTINGS_PAGE";
const RENDERER_KEY = "SETTING_RENDERER_CONFIG";
// Source paths Discord's modules report (see metro.waitForPath).
const OVERVIEW_PATH = "modules/user_settings/overview/native/SettingsOverviewScreen.tsx";

export type { SettingsSnapshot };

/** A route registered next to Fushicho's own, with no row of its own (compat/pages.ts: VendettaCustomPage). */
export interface HiddenRoute {
  route: string;
  title: string;
  /** The screen component, or null when it can't be made yet. */
  getComponent(): any;
}

export interface SettingsDeps extends ScreenDeps {
  metro: Metro;
  scope: Scope;
  hiddenRoutes?: HiddenRoute[];
}

export function createSettingsUi(deps: SettingsDeps) {
  const { metro, log, scope } = deps;
  let rowInstalled = false;
  let sectionWarned = false;
  let overviewPatched = false;
  let createListPatched = false;
  let sectionShown = false;
  let installed = false;

  function react(): any {
    return metro.find(metro.filters.byProps("createElement", "useState", "Component"));
  }

  const getKit = createKit(metro, log);
  const screens = createScreens(deps, getKit, {
    page: PAGE_ROUTE,
    canPush: function () { return rowInstalled; },
  });
  function getScreen(): any {
    return screens.getScreen();
  }

  // The row's icon: Discord renders IconComponent in the row's icon slot.
  // A failing icon renders nothing instead of breaking Discord's list.
  let iconFailed = false;
  function FushichoIcon(): any {
    if (iconFailed) return null;
    try {
      const k = getKit();
      if (!k) return null;
      return k.h(k.Boundary, { quiet: true, what: "Fushicho's settings icon" }, k.flameRowIcon());
    } catch (e) {
      iconFailed = true;
      log.warn("settings: the row icon failed, showing none:", e);
      return null;
    }
  }

  // ------------------------------------------------------------ the row
  const row = {
    type: "route",
    parent: null,
    // Discord renamed title to useTitle (a hook) in 2026; both are given.
    title: function () { return TITLE; },
    useTitle: function () { return TITLE; },
    IconComponent: FushichoIcon,
    // How many plugins are installed, at the row's end like Discord's own values.
    useTrailing: function () {
      try {
        const n = inUse(deps.snapshot().plugins).length;
        return n ? n + (n === 1 ? " plugin" : " plugins") : undefined;
      } catch (_) {
        return undefined;
      }
    },
    screen: { route: ROUTE, getComponent: function () { return getScreen(); } },
  };
  // Sub pages are pushed on this route; it is never shown in a list or search.
  const pageRow = {
    type: "route",
    parent: ROUTE,
    unsearchable: true,
    title: function () { return TITLE; },
    useTitle: function () { return TITLE; },
    screen: { route: PAGE_ROUTE, getComponent: function () { return getScreen(); } },
  };
  // Other hidden routes, built the same way as pageRow.
  const hidden = (deps.hiddenRoutes || []).filter(function (r) { return r && typeof r.route === "string" && r.route !== ROUTE && r.route !== PAGE_ROUTE; });
  const hiddenRows = hidden.map(function (r) {
    const title = function () { return r.title; };
    return {
      type: "route",
      parent: ROUTE,
      unsearchable: true,
      title: title,
      useTitle: title,
      screen: { route: r.route, getComponent: function () { return r.getComponent(); } },
    };
  });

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
      out[PAGE_ROUTE] = pageRow;
      for (let i = 0; i < hidden.length; i++) if (out[hidden[i].route] === undefined) out[hidden[i].route] = hiddenRows[i];
      return out;
    };
    if (!original.configurable) {
      if ("value" in original && original.writable) {
        const before = mod[RENDERER_KEY];
        mod[RENDERER_KEY] = merge(before);
        scope.onDispose(function () { if (mod[RENDERER_KEY] && mod[RENDERER_KEY][ROUTE] === row) mod[RENDERER_KEY] = before; });
        rowInstalled = true;
        log.info("settings: row added (static copy)");
        noteHidden();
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
    noteHidden();
  }

  function noteHidden(): void {
    if (hidden.length) log.info("settings: hidden " + (hidden.length === 1 ? "route" : "routes") + " added: " + hidden.map(function (r) { return r.route; }).join(", "));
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

  const isOverviewModule = hinted({ needs: "default" }, function (e: any): boolean {
    if (typeof e !== "object" && typeof e !== "function") return false;
    const d = e.default;
    if (!d) return false;
    const fn = typeof d === "function" ? d : d.type;
    return typeof fn === "function" && (fn.name === "SettingsOverviewScreen" || fn.displayName === "SettingsOverviewScreen");
  });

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
        if (hidden.length) {
          log.warn("settings: " + hidden.map(function (r) { return r.route; }).join(", ") + " not registered either; Vendetta plugin pages open inside the plugin's settings page instead");
        }
      }
    }, 30000);
  }

  // ------------------------------------------------------------ open
  /** Opens Settings > Fushicho, or one of its pages (see screens.ts for page ids). */
  function openSettings(page?: unknown): boolean {
    if (page !== undefined && page !== null && !parsePageId(page)) {
      throw new TypeError("openSettings: unknown page " + JSON.stringify(page) + " (use \"plugins\", \"plugin:<id>\", \"tweaks\", \"tweak:<id>\", \"logs\" or \"about\")");
    }
    if (rowInstalled) {
      try {
        const nav = metro.find(metro.filters.byProps("getRootNavigationRef"));
        const ref = nav && nav.getRootNavigationRef();
        if (ref && typeof ref.navigate === "function" && (typeof ref.isReady !== "function" || ref.isReady())) {
          if (typeof page === "string" && page !== "main") ref.navigate(ROUTE, { fushichoPage: page });
          else ref.navigate(ROUTE);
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
          "Plugins running: " + running + " of " + inUse(s.plugins).length,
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
    getKit: getKit,
    reportLater: reportLater,
    openSettings: openSettings,
    get rowInstalled() { return rowInstalled; },
    /** True when `route` is one of the routes Settings registered (its own and the hidden ones). */
    hasRoute: function (route: string): boolean {
      if (!rowInstalled) return false;
      if (route === ROUTE || route === PAGE_ROUTE) return true;
      for (let i = 0; i < hidden.length; i++) if (hidden[i].route === route) return true;
      return false;
    },
    get sectionShown() { return sectionShown; },
  };
}
