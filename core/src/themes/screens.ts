import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import type { Nav, ScreenExtensions } from "../ui/screens";
import { errorMessage } from "../util";
import type { Base, Theme } from "./colors";
import type { Preview, ThemeCandidate, ThemeInfo, Themes } from "./index";
import type { LookLists } from "../looks/list";
import { makeTheme, PALETTES, readMade } from "./make";
import { readTheme } from "./colors";

/**
 * Settings > Fushicho > Themes: the themes that are kept, adding one from a
 * link, as text or from the list (looked at first), making one, and a page per
 * theme. Fonts and icon packs (looks/screens.ts) stand next to it.
 */
const PAGE = "themes";
const LIST_PAGE = "theme-list";
const MAKE_PAGE = "theme-make";
const THEME_PAGE = "theme-";
const OWN_LOOK = "Discord's own look";

export interface ThemeScreenDeps {
  themes: Themes;
  safeMode(): boolean;
  restart(): void;
  toast(text: string): void;
  lists: LookLists;
  /** Opens Discord's own colour picker; false when this Discord has none that is known. */
  pickColor(color: string, onPick: (color: string) => void): boolean;
  /** More rows for the group on the main page. */
  more(k: Kit, nav: Nav): any[];
  log: Logger;
}

export function createThemeScreens(deps: ThemeScreenDeps): ScreenExtensions {
  const themes = deps.themes;
  /** The theme that was looked at last and isn't kept yet. */
  let candidate: ThemeCandidate | null = null;
  let busy = "";
  let error = "";
  /** The theme that is being made; `key` is the one it changes, "" for a new one. */
  let draft = { key: "", name: "", background: PALETTES[1][1], text: PALETTES[1][2], accent: PALETTES[1][3] };
  let listProblem = "";
  /** Themes read for their pages, by key; a text is why it couldn't be read. */
  const read: Record<string, Theme | string> = Object.create(null);

  const pageOf = function (t: ThemeInfo): string { return THEME_PAGE + t.key.slice(-6); };
  const byPage = function (page: string): ThemeInfo | undefined { return themes.list().filter(function (t) { return pageOf(t) === page; })[0]; };
  const active = function (): ThemeInfo | undefined { return themes.list().filter(function (t) { return t.on; })[0]; };

  function work(what: string, job: () => Promise<any>, done: string, nav: Nav): Promise<void> {
    if (busy) return Promise.resolve();
    busy = what;
    error = "";
    nav.rerender();
    return job().then(function () {
      if (done) deps.toast(done);
    }, function (e: unknown) {
      error = errorMessage(e);
      deps.log.warn("themes:", error);
    }).then(function () {
      busy = "";
      nav.rerender();
    });
  }
  const use = function (key: string, name: string, nav: Nav): Promise<void> {
    return work("Working on it…", function () { return themes.use(key); }, (key ? name : OWN_LOOK) + " shows after a restart", nav);
  };

  function sides(dark: boolean, light: boolean): string {
    return dark && light ? "" : "It only has colours for Discord's " + (dark ? "dark looks: in the light one" : "light look: in the dark ones") + ", Discord keeps its own.";
  }

  /** A message in the theme's colours. */
  function sample(k: Kit, key: string, title: string, p: Preview): any {
    const line = function (id: string, text: string, color: string, bold?: boolean): any {
      return k.h(k.RN.Text, { key: id, style: { color: color, fontSize: 14, lineHeight: 20, fontWeight: bold ? "700" : "400" } }, text);
    };
    return k.h(k.RN.View, { key: key, style: { backgroundColor: p.background, borderRadius: 12, padding: 12, marginTop: 8 } },
      line("title", title, p.accent, true),
      line("text", "This is how a message looks.", p.text),
      line("link", "And a link in it.", p.link),
      k.h(k.RN.View, { key: "card", style: { backgroundColor: p.raised, borderRadius: 8, padding: 8, marginTop: 6 } }, line("muted", "Less important text on a card", p.muted)));
  }
  function samples(k: Kit, theme: Theme): any[] {
    const looks: Array<[Base, string]> = [["darker", "Dark"], ["light", "Light"]];
    return looks.map(function (l) {
      const p = themes.preview(theme, l[0]);
      return p && sample(k, "sample-" + l[0], l[1], p);
    }).filter(Boolean);
  }

  /** What stands above the lists: a restart that is due, and why a theme doesn't show. */
  function notes(k: Kit): any[] {
    const out: any[] = [];
    const on = active();
    if (deps.safeMode() && on) out.push(k.block("theme-safe", [k.text("Safe mode is on, so Discord shows its own colours for now.", "muted", "t")]));
    else if (themes.restartNeeded()) {
      out.push(k.group("theme-restart-group", undefined, [k.row({
        key: "theme-restart", label: "Restart Discord", subLabel: "Shows " + (on ? on.name : OWN_LOOK), icon: k.icon("RetryIcon"), onPress: deps.restart,
      })]));
    }
    const why = themes.problem();
    if (why) out.push(k.block("theme-problem", [k.text("The theme can't be shown: " + why, "danger", "t")]));
    if (error) out.push(k.block("theme-error", [k.text(error, "danger", "t")]));
    if (busy) out.push(k.block("theme-busy", [k.text(busy, "muted", "t")]));
    return out;
  }

  function themesPage(k: Kit, nav: Nav): any[] {
    const input = k.React.useState("");
    const list = themes.list();
    const on = active();
    const parts: any[] = [k.block("intro", [k.text("A theme changes Discord's colours. Themes made for Vendetta, Bunny, Revenge, Kettu and Unbound work too.", "muted", "t")])].concat(notes(k));
    const mark = function (yes: boolean): any { return k.icon(yes ? "CheckmarkLargeIcon" : "PaintPaletteIcon"); };
    parts.push(k.group("theme-list", "Your themes", [k.row({
      key: "theme-none", label: OWN_LOOK, subLabel: on ? undefined : "On", icon: mark(!on), disabled: !!busy,
      onPress: function () { if (on) use("", "", nav); },
    })].concat(list.map(function (t) {
      return k.row({
        key: "theme:" + t.key, label: t.name, subLabel: t.on ? (themes.restartNeeded() ? "On after a restart" : "On") : undefined, icon: mark(t.on), arrow: true,
        onPress: function () { nav.open("compat:" + pageOf(t)); },
      });
    }))));

    parts.push(k.group("theme-more", undefined, [
      k.row({ key: "theme-browse", label: "Themes to pick from", subLabel: "Made by others, such as Catppuccin and Rosé Pine", icon: k.icon("MagnifyingGlassIcon"), arrow: true, onPress: function () { candidate = null; nav.open("compat:" + LIST_PAGE); } }),
      k.row({ key: "theme-new", label: "Make your own", subLabel: "From three colours", icon: k.icon("PencilIcon"), arrow: true, onPress: function () { draft = { key: "", name: "", background: draft.background, text: draft.text, accent: draft.accent }; nav.open("compat:" + MAKE_PAGE); } }),
    ]));

    const text: string = typeof input[0] === "string" ? input[0] : "";
    parts.push(k.field({
      key: "theme-input", label: "Add a theme", description: "The link of its .json file, or the text of the file itself", value: text, placeholder: "https://",
      onChange: function (v) { input[1](v); },
    }));
    parts.push(k.group("theme-look-group", undefined, [k.row({
      key: "theme-look", label: "Look at it", subLabel: "Shows its colours; nothing is kept yet", icon: k.icon("EyeIcon"), disabled: !!busy,
      onPress: function () {
        candidate = null;
        work("Reading the theme…", function () { return themes.check(text).then(function (c) { candidate = c; }); }, "", nav);
      },
    })]));
    return parts.concat(candidateParts(k, nav, function () { input[1](""); }));
  }

  /** Keeps a theme, and uses it if `use` says so. */
  function keep(c: ThemeCandidate, use: boolean, after: () => void, nav: Nav): void {
    work("Adding it…", function () {
      return themes.add(c).then(function (key) {
        delete read[key];
        candidate = null;
        after();
        return use ? themes.use(key) : undefined;
      });
    }, c.name + (use ? " shows after a restart" : " is added"), nav);
  }

  /** The theme that was looked at, with its colours and the rows to add it. */
  function candidateParts(k: Kit, nav: Nav, after: () => void): any[] {
    const c = candidate;
    if (!c) return [];
    const parts: any[] = [];
    const about = [
      c.by ? "by " + c.by : "",
      c.skipped ? c.skipped + (c.skipped === 1 ? " colour" : " colours") + " can't be read and " + (c.skipped === 1 ? "stays" : "stay") + " Discord's own." : "",
      sides(c.dark, c.light),
    ].filter(Boolean).join("\n");
    parts.push(k.block("theme-candidate", [k.text(c.name, "title", "name"), about ? k.text(about, "muted", "about") : null].concat(samples(k, c.theme)).filter(Boolean)));
    parts.push(k.group("theme-add-group", undefined, [
      k.row({ key: "theme-add-use", label: "Add and use it", icon: k.icon("CheckmarkLargeIcon"), disabled: !!busy, onPress: function () { keep(c, true, after, nav); } }),
      k.row({ key: "theme-add", label: "Only add it", icon: k.icon("PlusLargeIcon"), disabled: !!busy, onPress: function () { keep(c, false, after, nav); } }),
    ]));
    return parts;
  }

  const dot = function (k: Kit, color: string): any {
    return k.h(k.RN.View, { key: color, style: { width: 24, height: 24, borderRadius: 12, marginLeft: 4, borderWidth: 1, borderColor: k.color("border"), backgroundColor: color } });
  };
  function listPage(k: Kit, nav: Nav): any[] {
    const load = function (): void {
      listProblem = "";
      deps.lists.load().then(function () {}, function (e: unknown) { listProblem = errorMessage(e); }).then(nav.rerender);
    };
    k.React.useEffect(load, []);
    const lists = deps.lists.now();
    const parts: any[] = [k.block("intro", [k.text("Tap one to look at its colours. The files come from their authors' own pages.", "muted", "t")])].concat(notes(k), candidateParts(k, nav, function () {}));
    if (!lists) {
      parts.push(listProblem ? k.group("look-retry-group", undefined, [k.row({ key: "look-retry", label: "Try again", subLabel: listProblem, icon: k.icon("RetryIcon"), onPress: load })])
        : k.block("look-loading", [k.text("Loading the list…", "muted", "t")]));
      return parts;
    }
    const kept = themes.list().map(function (t) { return t.source; });
    parts.push(k.group("theme-listed", undefined, lists.themes.map(function (t) {
      return k.row({
        key: "listed:" + t.url, label: t.name, subLabel: "by " + t.by + (kept.indexOf(t.url) >= 0 ? " · added" : ""), icon: k.icon("PaintPaletteIcon"), disabled: !!busy,
        trailing: k.h.apply(null, [k.RN.View, { style: { flexDirection: "row" } }].concat(t.colors.map(function (c) { return dot(k, c); })) as any),
        onPress: function () {
          candidate = null;
          work("Reading the theme…", function () { return themes.check(t.url).then(function (c) { candidate = c; }); }, "", nav);
        },
      });
    })));
    return parts;
  }

  function makePage(k: Kit, nav: Nav): any[] {
    const colors = readMade(draft);
    const parts: any[] = [k.block("intro", [k.text("Everything else gets its colour from these three.", "muted", "t")])].concat(notes(k));
    parts.push(k.field({ key: "make-name", label: "Name", value: draft.name, placeholder: "My theme", maxLength: 40, onChange: function (v) { draft.name = v; nav.rerender(); } }));
    const pickers: any[] = [];
    (["background", "text", "accent"] as const).forEach(function (part) {
      const label = part === "background" ? "Background" : part === "text" ? "Text" : "Accent: buttons and links";
      const set = function (v: string): void { draft[part] = v; nav.rerender(); };
      pickers.push(k.row({
        key: "make-pick-" + part, label: label, subLabel: draft[part], icon: dot(k, typeof colors === "object" ? colors[part] : draft[part]),
        onPress: function () { if (!deps.pickColor(draft[part], set)) deps.toast("Discord's colour picker wasn't found. Type the colour below."); },
      }));
      parts.push(k.field({ key: "make-" + part, label: label, value: draft[part], placeholder: "#1a2b3c", maxLength: 9, onChange: set }));
    });
    parts.splice(parts.length - 3, 0, k.group("make-pickers", "Pick with Discord's colour picker", pickers));
    if (typeof colors === "string") parts.push(k.block("make-problem", [k.text(colors, "danger", "t")]));
    else {
      const p = themes.preview(readTheme(makeTheme("x", colors)), "darker");
      if (p) parts.push(k.block("make-sample", [sample(k, "sample", draft.name || "My theme", p)]));
      const save = function (use: boolean): void {
        const c = themes.make(draft.name, colors, draft.key);
        keep(c, use, function () { draft.key = c.key; }, nav);
      };
      parts.push(k.group("make-save", undefined, [
        k.row({ key: "make-use", label: "Save and use it", icon: k.icon("CheckmarkLargeIcon"), disabled: !!busy, onPress: function () { save(true); } }),
        k.row({ key: "make-keep", label: "Only save it", icon: k.icon("PlusLargeIcon"), disabled: !!busy, onPress: function () { save(false); } }),
      ]));
    }
    parts.push(k.group("make-palettes", "Start from", PALETTES.map(function (p) {
      return k.row({ key: "palette:" + p[0], label: p[0], subLabel: p.slice(1).join("  "), icon: dot(k, p[1]), trailing: dot(k, p[3]), onPress: function () { draft.background = p[1]; draft.text = p[2]; draft.accent = p[3]; nav.rerender(); } });
    })));
    return parts;
  }

  function themePage(page: string, k: Kit, nav: Nav): any[] {
    const t = byPage(page);
    k.React.useEffect(function () {
      if (!t || typeof read[t.key] === "object") return;
      themes.read(t.key).then(function (theme) { read[t.key] = theme; }, function (e: unknown) { read[t.key] = errorMessage(e); }).then(nav.rerender);
    }, []);
    if (!t) return [k.block("theme-gone", [k.text("This theme isn't here any more.", "muted", "t")])];
    const theme = read[t.key];
    const parts = notes(k);
    if (typeof theme === "string") parts.push(k.block("theme-unread", [k.text(theme, "danger", "t")]));
    if (typeof theme === "object") {
      const only = sides(!!theme.dark, !!theme.light);
      parts.push(k.block("theme-samples", (only ? [k.text(only, "muted", "only")] : []).concat(samples(k, theme))));
    }
    parts.push(k.group("theme-actions", undefined, [
      t.on ? k.row({ key: "theme-stop", label: "Go back to " + OWN_LOOK, icon: k.icon("RetryIcon"), disabled: !!busy, onPress: function () { use("", "", nav); } })
        : k.row({ key: "theme-use", label: "Use this theme", icon: k.icon("CheckmarkLargeIcon"), disabled: !!busy, onPress: function () { use(t.key, t.name, nav); } }),
      t.made ? k.row({
        key: "theme-change", label: "Change its colours", icon: k.icon("PencilIcon"), arrow: true,
        onPress: function () {
          draft = { key: t.key, name: t.name, background: t.made!.background, text: t.made!.text, accent: t.made!.accent };
          nav.open("compat:" + MAKE_PAGE);
        },
      }) : null,
      k.row({
        key: "theme-remove", label: "Remove", danger: true, icon: k.icon("TrashIcon", "danger"), disabled: !!busy,
        onPress: function () {
          const run = function (): void { work("Removing it…", function () { return themes.remove(t.key); }, t.name + " is removed", nav); };
          if (!k.Alert || typeof k.Alert.alert !== "function") return run();
          k.Alert.alert("Remove " + t.name + "?", t.source ? "You can add it again from its link." : t.made ? "Its colours are gone then." : "It was added as text: without that text you can't add it again.",
            [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: run }], { cancelable: true });
        },
      }),
    ].filter(Boolean), t.source ? "From " + t.source : undefined));
    return parts;
  }

  return {
    pageTitle: function (name) {
      if (name === PAGE) return "Themes";
      if (name === LIST_PAGE) return "Themes to pick from";
      if (name === MAKE_PAGE) return "Make a theme";
      if (!/^theme-[0-9a-f]{6}$/.test(name)) return null;
      const t = byPage(name);
      return t ? t.name : "Theme";
    },
    page: function (name, k, nav) { return name === PAGE ? themesPage(k, nav) : name === LIST_PAGE ? listPage(k, nav) : name === MAKE_PAGE ? makePage(k, nav) : themePage(name, k, nav); },
    mainPage: function (k, nav) {
      const on = active();
      return [k.group("themes-group", "Looks", [k.row({
        key: "themes", label: "Themes", subLabel: on ? on.name : OWN_LOOK, icon: k.icon("PaintPaletteIcon"), arrow: true, onPress: function () { nav.open("compat:" + PAGE); },
      })].concat(deps.more(k, nav)))];
    },
  };
}
