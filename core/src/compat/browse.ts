import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import type { Nav } from "../ui/screens";
import { errorMessage } from "../util";
import { normalizeSource, str, type FetchText } from "./install";

/**
 * "Browse plugins": the public list of Vendetta-format plugins that
 * https://plugins-list.pages.dev shows (Purple-EyeZ/Plugins-List, GPL-3.0;
 * only its data is read, when the page is opened, and none of it is part of
 * Fushicho). The idea is Kettu's plugin browser.
 *
 * The list only says where a plugin is: tapping one opens the same preview as
 * a pasted link, and installing stays the user's tap there.
 */

export const LIST_URLS = [
  "https://plugins-list.pages.dev/plugins-data.json",
  "https://raw.githubusercontent.com/Purple-EyeZ/Plugins-List/main/src/plugins-data.json",
];
const LIST_LIMIT = 1024 * 1024;
const MAX_ENTRIES = 2000;
/** How many rows are drawn at a time: Discord's rows are costly, and the page is a plain scroll view. */
const STEP = 40;

export interface ListedPlugin {
  name: string;
  description: string;
  authors: string;
  /** Checked and normalised like a pasted URL. */
  source: string;
  status: "working" | "warning" | "broken";
  note: string;
}

/** The entries of the list Fushicho can use. Everything in it is someone else's text: checked and cut. */
export function readList(text: string): ListedPlugin[] {
  const raw = JSON.parse(text);
  if (!Array.isArray(raw)) throw new Error("the list isn't in the expected form");
  const seen: Record<string, true> = Object.create(null);
  const out: ListedPlugin[] = [];
  raw.slice(0, MAX_ENTRIES).forEach(function (e: any) {
    if (e === null || typeof e !== "object") return;
    const name = str(e.name, 100);
    let source: string;
    try {
      source = normalizeSource(e.installUrl);
    } catch (_) {
      return;
    }
    if (!name || seen[source]) return;
    seen[source] = true;
    out.push({
      name: name,
      description: str(e.description, 300),
      authors: Array.isArray(e.authors) ? e.authors.slice(0, 8).map(function (a: unknown) { return str(a, 60); }).filter(Boolean).join(", ") : str(e.authors, 60),
      source: source,
      status: e.status === "broken" ? "broken" : e.status === "working" ? "working" : "warning",
      note: str(e.warningMessage, 200),
    });
  });
  // Those that work first, then by name.
  return out.sort(function (a, b) {
    if (a.status !== b.status) return a.status === "working" ? -1 : b.status === "working" ? 1 : 0;
    const x = a.name.toLowerCase();
    const y = b.name.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

export function matches(p: ListedPlugin, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || (p.name + "\n" + p.description + "\n" + p.authors).toLowerCase().indexOf(q) !== -1;
}

export interface BrowserDeps {
  fetchText: FetchText;
  /** The sources of the installed plugins. */
  installed(): string[];
  /** Opens the preview for this source. */
  preview(source: string, nav: Nav): void;
  log: Logger;
}

export function createPluginBrowser(deps: BrowserDeps) {
  let list: ListedPlugin[] | null = null; // kept for the session
  let error: string | null = null;
  let loading = false;
  // The page to draw again when the list arrives (the one opened last).
  let redraw: () => void = function () {};

  function load(): void {
    if (loading || list) return;
    loading = true;
    error = null;
    const from = function (i: number): Promise<ListedPlugin[]> {
      return deps.fetchText(LIST_URLS[i], LIST_LIMIT).then(readList).then(undefined, function (e: unknown) {
        deps.log.warn("vendetta: the plugin list at " + LIST_URLS[i] + " could not be read:", errorMessage(e));
        if (i + 1 < LIST_URLS.length) return from(i + 1);
        throw e;
      });
    };
    from(0).then(function (l) { list = l; }, function (e: unknown) { error = errorMessage(e); }).then(function () {
      loading = false;
      redraw();
    });
  }

  return function page(k: Kit, nav: Nav): any[] {
    const React = k.React;
    const queryState = React.useState("");
    const countState = React.useState(STEP);
    const query: string = queryState[0];
    redraw = nav.rerender;
    React.useEffect(function () { load(); }, []);

    const intro = k.block("intro", [k.text("Plugins made for Vendetta, Bunny, Revenge and Kettu, from the public list at plugins-list.pages.dev. " +
      "Fushicho neither makes nor checks them; you see what each one is before anything is installed.", "muted", "t")]);
    if (!list) {
      return error === null
        ? [intro, k.group("state", undefined, [k.row({ key: "loading", label: "Loading the list…" })])]
        : [intro, k.group("state", undefined, [
          k.row({ key: "error", label: "Couldn't load the list", subLabel: error, danger: true }),
          k.row({ key: "retry", label: "Try again", icon: k.icon("RetryIcon"), onPress: function () { load(); nav.rerender(); } }),
        ])];
    }
    const usable = list.filter(function (p) { return p.status !== "broken"; });
    const broken = list.length - usable.length;
    const hits = usable.filter(function (p) { return matches(p, query); });
    const installed = deps.installed();
    const rows = hits.slice(0, countState[0]).map(function (p) {
      const about: string[] = [];
      if (installed.indexOf(p.source) !== -1) about.push("Installed");
      if (p.description) about.push(p.description);
      if (p.authors) about.push("By " + p.authors);
      if (p.status === "warning" || p.note) about.push("Note: " + (p.note || "may have problems"));
      return k.row({
        key: "p:" + p.source, label: p.name, subLabel: about.join(" · "), arrow: true,
        onPress: function () { deps.preview(p.source, nav); },
      });
    });
    if (!rows.length) rows.push(k.row({ key: "none", label: "No plugin matches" }));
    if (hits.length > countState[0]) {
      rows.push(k.row({
        key: "more", label: "Show more", subLabel: (hits.length - countState[0]) + " left",
        onPress: function () { countState[1](countState[0] + STEP); nav.rerender(); },
      }));
    }
    return [
      intro,
      k.field({
        key: "search", label: "Search plugins", value: query, placeholder: "Name, author or description", search: true,
        onChange: function (v) { queryState[1](typeof v === "string" ? v : ""); countState[1](STEP); },
      }),
      k.group("list", hits.length === 1 ? "1 plugin" : hits.length + " plugins", rows,
        broken ? broken + " marked as broken " + (broken === 1 ? "is" : "are") + " not shown." : undefined),
    ];
  };
}
