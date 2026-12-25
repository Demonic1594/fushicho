import type { Logger } from "../logger";
import type { Kit } from "../ui/kit";
import type { Nav, ScreenExtensions } from "../ui/screens";
import { errorMessage } from "../util";
import type { Fonts, Use } from "./fonts";
import type { Icons } from "./icons";
import type { ListedFont, LookLists } from "./list";

/**
 * Settings > Fushicho > Fonts and Icons: the ones to pick from, and a font from
 * a link. Their rows stand under Themes on the main page (rows).
 */
const FONTS = "fonts";
const ICONS = "icons";

export interface LookScreenDeps {
  lists: LookLists;
  fonts: Fonts;
  icons: Icons;
  safeMode(): boolean;
  restart(): void;
  reload(): void;
  toast(text: string): void;
  log: Logger;
}

export function createLookScreens(deps: LookScreenDeps): { screens: ScreenExtensions; rows(k: Kit, nav: Nav): any[] } {
  const fonts = deps.fonts;
  const icons = deps.icons;
  let busy = "";
  let error = "";
  let listProblem = "";
  let link = "";
  /** The pack was changed since Discord's pictures were drawn. */
  let iconsChanged = false;

  function work(what: string, job: () => Promise<any>, done: string, nav: Nav): void {
    if (busy) return;
    busy = what;
    error = "";
    nav.rerender();
    job().then(function () { deps.toast(done); }, function (e: unknown) {
      error = errorMessage(e);
      deps.log.warn("looks:", error);
    }).then(function () {
      busy = "";
      nav.rerender();
    });
  }

  /** The list, or what stands in its place while it isn't there. */
  function list(k: Kit, nav: Nav, more?: () => Promise<any>): any[] | null {
    const load = function (): void {
      listProblem = "";
      Promise.all([deps.lists.load(), more ? more() : undefined]).then(function () {}, function (e: unknown) { listProblem = errorMessage(e); }).then(nav.rerender);
    };
    k.React.useEffect(load, []);
    if (listProblem) return [k.group("look-retry-group", undefined, [k.row({ key: "look-retry", label: "Try again", subLabel: listProblem, icon: k.icon("RetryIcon"), onPress: load })])];
    return deps.lists.now() ? null : [k.block("look-loading", [k.text("Loading the list…", "muted", "t")])];
  }
  function notes(k: Kit, picked: boolean): any[] {
    const out: any[] = [];
    if (deps.safeMode() && picked) out.push(k.block("look-safe", [k.text("Safe mode is on, so Discord shows its own for now.", "muted", "t")]));
    if (error) out.push(k.block("look-error", [k.text(error, "danger", "t")]));
    if (busy) out.push(k.block("look-busy", [k.text(busy, "muted", "t")]));
    return out;
  }
  const mark = function (k: Kit, on: boolean, name: string): any { return k.icon(on ? "CheckmarkLargeIcon" : name); };
  const size = function (f: ListedFont): string {
    const kb = f.faces.reduce(function (n, x) { return n + x.size; }, 0) / 1024;
    return kb < 1000 ? Math.round(kb) + " KB" : (kb / 1024).toFixed(1) + " MB";
  };

  function fontsPage(k: Kit, nav: Nav): any[] {
    const wait = list(k, nav, fonts.load);
    const on = fonts.now();
    const parts: any[] = [k.block("intro", [k.text("The letters of Discord's text and of code in messages. Letters a font doesn't have stay Discord's.", "muted", "t")])].concat(notes(k, !!on && !!(on.text || on.code)));
    if (fonts.restartNeeded() && !deps.safeMode()) {
      parts.push(k.group("font-restart-group", undefined, [k.row({ key: "font-restart", label: "Restart Discord", subLabel: "Shows the fonts you chose", icon: k.icon("RetryIcon"), onPress: deps.restart })]));
    }
    if (wait || !on) return parts.concat(wait || []);
    const uses: Array<[Use, string]> = [["text", "Text"], ["code", "Code"]];
    uses.forEach(function (u) {
      const now = on[u[0]];
      const own = k.row({
        key: "font-own:" + u[0], label: "Discord's own", icon: mark(k, !now, "LettersIcon"), disabled: !!busy,
        onPress: function () { if (now) work("Working on it…", function () { return fonts.useOwn(u[0]); }, "Discord's own font shows after a restart", nav); },
      });
      const rows = deps.lists.now()!.fonts.filter(function (f) { return f.use === u[0]; }).map(function (f) {
        return k.row({
          key: "font:" + f.id, label: f.name, subLabel: f.about + " · " + size(f), icon: mark(k, !!now && now.id === f.id, "LettersIcon"), disabled: !!busy,
          onPress: function () { work("Downloading " + f.name + "…", function () { return fonts.use(f); }, f.name + " shows after a restart", nav); },
        });
      });
      const yours = now && now.source ? [k.row({ key: "font-yours:" + u[0], label: now.name, subLabel: now.source, icon: mark(k, true, "") })] : [];
      parts.push(k.group("fonts-" + u[0], u[1], [own].concat(yours, rows)));
    });
    parts.push(k.field({
      key: "font-link", label: "A font of your own", description: "The link of a .ttf or .otf file, or of a font made for Bunny (.json)", value: link, placeholder: "https://",
      onChange: function (v) { link = v; nav.rerender(); },
    }));
    parts.push(k.group("font-link-group", undefined, uses.map(function (u) {
      return k.row({
        key: "font-link-use" + (u[0] === "code" ? "-code" : ""), label: "Use it for " + u[0], icon: k.icon("DownloadIcon"), disabled: !!busy || !link,
        onPress: function () {
          work("Downloading the font…", function () { return fonts.useLink(u[0], link).then(function () { link = ""; }); }, "It shows after a restart", nav);
        },
      });
    }), "The fonts in the list come from Google Fonts and OpenDyslexic, under the Open Font License."));
    return parts;
  }

  /** A few of a pack's pictures, in the colour Discord gives its own. */
  const samples = function (k: Kit, urls: string[]): any {
    return k.h.apply(null, [k.RN.View, { style: { flexDirection: "row" } }].concat(urls.map(function (u) {
      return k.h(k.RN.Image, { key: u, source: { uri: u }, style: { width: 22, height: 22, marginLeft: 8, tintColor: k.color("text") } });
    })) as any);
  };

  function iconsPage(k: Kit, nav: Nav): any[] {
    const wait = list(k, nav);
    const now = icons.chosen();
    const parts: any[] = [k.block("intro", [k.text("Other pictures for Discord's icons. They come from their authors' pages the first time they are shown, then from the phone. What a pack doesn't have stays Discord's.", "muted", "t")])].concat(notes(k, !!now));
    const why = icons.problem();
    if (why) parts.push(k.block("icons-problem", [k.text("The icons can't be shown: " + why, "danger", "t")]));
    if (iconsChanged) {
      parts.push(k.group("icons-reload-group", undefined, [k.row({ key: "icons-reload", label: "Reload Discord", subLabel: "Changes the icons that are on screen already", icon: k.icon("RetryIcon"), onPress: deps.reload })]));
    }
    if (wait) return parts.concat(wait);
    const changed = function (): void { iconsChanged = true; };
    parts.push(k.group("icon-packs", undefined, [k.row({
      key: "pack-own", label: "Discord's own", icon: mark(k, !now, "ImageIcon"), disabled: !!busy,
      onPress: function () { if (now) work("Working on it…", function () { return icons.useOwn().then(changed); }, "Discord shows its own icons again", nav); },
    })].concat(deps.lists.now()!.icons.map(function (p) {
      return k.row({
        key: "pack:" + p.id, trailing: samples(k, p.samples), label: p.name, subLabel: p.about + " · by " + p.by, icon: mark(k, !!now && now.id === p.id, "ImageIcon"), disabled: !!busy,
        onPress: function () { work("Getting " + p.name + "…", function () { return icons.use(p).then(changed); }, p.name + " is on", nav); },
      });
    }))));
    return parts;
  }

  return {
    screens: {
      pageTitle: function (name) { return name === FONTS ? "Fonts" : name === ICONS ? "Icons" : null; },
      page: function (name, k, nav) { return name === FONTS ? fontsPage(k, nav) : iconsPage(k, nav); },
    },
    rows: function (k, nav) {
      k.React.useEffect(function () { fonts.load().then(nav.rerender, function () {}); }, []);
      const on = fonts.now();
      const names = on ? [on.text, on.code].filter(Boolean).map(function (f) { return f!.name; }).join(", ") : "";
      const pack = icons.chosen();
      return [
        k.row({ key: "fonts", label: "Fonts", subLabel: names || undefined, icon: k.icon("LettersIcon"), arrow: true, onPress: function () { nav.open("compat:" + FONTS); } }),
        k.row({ key: "icons", label: "Icons", subLabel: pack ? pack.name : undefined, icon: k.icon("ImageIcon"), arrow: true, onPress: function () { nav.open("compat:" + ICONS); } }),
      ];
    },
  };
}
