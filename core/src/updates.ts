import type { ConfigStore } from "./config";
import type { Logger } from "./logger";
import type { Storage } from "./storage";
import type { Kit } from "./ui/kit";
import type { Nav, ScreenExtensions } from "./ui/screens";
import { errorMessage, isPlainObject, later } from "./util";

/**
 * Newer versions of this core (Settings > Fushicho > Updates).
 *
 * The loader does all of it: it asks GitHub now and then, checks the signature,
 * keeps the download for the next start and goes back to the core in the app
 * when Discord doesn't start with it (docs/architecture.md section 9). It has
 * to be there and not here, or a broken core could never be repaired. This is
 * the page that shows it, the switch, and a word when something changed.
 */
const PAGE = "updates";
/** Where the apps are, for what a new core can't bring. */
export const APP_URL = "https://github.com/Demonic1594/fushicho/releases/tag/dev";
/** While the loader checks: how often to look, and for how long. */
const POLL_MS = 1000;
const POLL_MAX = 90;
/** After the loader's own first check (30 s after the start). */
const TELL_AFTER_MS = 60000;

interface CoreVersion { version: string; build: number; source: string }
export interface UpdateState {
  supported: boolean;
  note: string | null;
  builtIn: CoreVersion | null;
  running: CoreVersion | null;
  ready: CoreVersion | null;
  checking: boolean;
  checkedAt: number | null;
  newApp: boolean;
  appBuild: number;
  error: string | null;
}

export interface UpdatesDeps {
  bridge: { readonly available: boolean; call(method: string, ...args: any[]): Promise<any> };
  config: ConfigStore;
  storage: Storage;
  reload(): void;
  toast(text: string): void;
  log: Logger;
}

function core(v: unknown): CoreVersion | null {
  if (!isPlainObject(v)) return null;
  const c = v as Record<string, unknown>;
  return typeof c.version === "string" && typeof c.build === "number" ? { version: c.version, build: c.build, source: String(c.source) } : null;
}
const text = function (v: unknown): string | null { return typeof v === "string" && v ? v : null; };

function readState(v: unknown): UpdateState {
  const s = (isPlainObject(v) ? v : {}) as Record<string, unknown>;
  return {
    supported: s.supported === true, note: text(s.note), error: text(s.error),
    builtIn: core(s.builtIn), running: core(s.running), ready: core(s.ready),
    checking: s.checking === true, checkedAt: typeof s.checkedAt === "number" ? s.checkedAt : null,
    newApp: s.newApp === true, appBuild: typeof s.appBuild === "number" ? s.appBuild : 0,
  };
}

/** "3 hours ago" */
export function ago(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const say = function (n: number, unit: string): string { return n + " " + unit + (n === 1 ? "" : "s") + " ago"; };
  if (minutes < 1) return "just now";
  if (minutes < 60) return say(minutes, "minute");
  if (minutes < 48 * 60) return say(Math.floor(minutes / 60), "hour");
  return say(Math.floor(minutes / 1440), "day");
}

export function createUpdates(deps: UpdatesDeps): { screens: ScreenExtensions; start(): void; describe(): string } {
  /** null: not asked yet, or this app is from before updates (then `old`). */
  let state: UpdateState | null = null;
  let old = false;
  let polling = false;

  function ask(method: string): Promise<void> {
    return deps.bridge.call(method).then(function (v) {
      state = readState(v);
    }, function (e: unknown) {
      if (/unknown method/.test(errorMessage(e))) old = true;
      else deps.log.warn("updates: " + method + ":", errorMessage(e));
    });
  }

  function poll(nav: Nav): void {
    if (polling) return;
    polling = true;
    let left = POLL_MAX;
    const step = function (): void {
      ask("update.state").then(function () {
        nav.rerender();
        if (state && state.checking && --left > 0) later(step, POLL_MS);
        else polling = false;
      });
    };
    later(step, POLL_MS);
  }

  const auto = function (): boolean {
    const u = deps.config.data.updates;
    return !(isPlainObject(u) && (u as Record<string, unknown>).auto === false);
  };
  function setAuto(on: boolean): void {
    deps.config.data.updates = { auto: on };
    deps.config.save();
  }

  function goBack(k: Kit, nav: Nav, to: CoreVersion): void {
    const run = function (): void {
      ask("update.useBuiltIn").then(function () {
        deps.toast("Reload Discord to use " + to.version);
        nav.rerender();
      });
    };
    if (!k.Alert || typeof k.Alert.alert !== "function") return run();
    k.Alert.alert("Go back to the built-in core?", "The downloaded one is removed. From the next start on, Discord uses " + to.version + ", the one in the app, until a newer one than now comes out.",
      [{ text: "Cancel", style: "cancel" }, { text: "Go back", style: "destructive", onPress: run }], { cancelable: true });
  }

  function appRow(k: Kit): any {
    return k.row({
      key: "update-app", label: "There is a new Fushicho app", icon: k.icon("DownloadIcon"),
      subLabel: "It has changes that can't come by themselves. Install the new manager over the old one and patch Discord again.",
      onPress: function () {
        if (!k.Linking || typeof k.Linking.openURL !== "function") return deps.toast(APP_URL);
        Promise.resolve(k.Linking.openURL(APP_URL)).then(undefined, function (e: unknown) { deps.toast("Couldn't open " + APP_URL + ": " + errorMessage(e)); });
      },
    });
  }

  function page(k: Kit, nav: Nav): any[] {
    k.React.useEffect(function () {
      ask("update.state").then(function () {
        nav.rerender();
        if (state && state.checking) poll(nav);
      });
    }, []);
    const parts: any[] = [k.block("intro", [k.text("Fushicho's core is the part that runs inside Discord. A newer one is downloaded from GitHub, checked, and used from the next start on. " +
      "If Discord doesn't start with it, the one in the app is used again.", "muted", "t")])];
    if (old) {
      parts.push(k.group("update-old", undefined, [k.row({ key: "update-old", label: "Your Fushicho app is older than this page", subLabel: "Install the new Fushicho app once; from then on the core updates itself." }), appRow(k)]));
      return parts;
    }
    const s = state;
    if (!s) return parts.concat([k.group("update-wait", undefined, [k.row({ key: "update-wait", label: "Asking the loader…" })])]);

    const now: any[] = [k.row({
      key: "update-now", label: s.ready ? "An update is ready" : s.supported && s.checkedAt !== null && !s.error ? "Up to date" : "Fushicho's core",
      subLabel: s.running ? "Discord runs " + s.running.version + (s.running.source === "update" ? ", an update" : ", the one in the app") : undefined, icon: k.icon("CircleInformationIcon"),
    })];
    if (s.ready) now.push(k.row({ key: "update-reload", label: "Reload Discord", subLabel: "Starts " + s.ready.version + "; Discord stays open", icon: k.icon("RetryIcon"), onPress: deps.reload }));
    if (s.newApp) now.push(appRow(k));
    parts.push(k.group("update-now-group", undefined, now));
    if (s.note) parts.push(k.block("update-note", [k.text(s.note.charAt(0).toUpperCase() + s.note.slice(1) + ".", "muted", "t")]));
    if (s.error && !s.checking) parts.push(k.block("update-error", [k.text("The last check failed: " + s.error, "danger", "t")]));
    if (!s.supported) return parts;

    const rows: any[] = [
      k.switchRow({
        key: "update-auto", label: "Update by itself", subLabel: "Asks GitHub every few hours while Discord is open", icon: k.icon("DownloadIcon"), value: auto(),
        onValueChange: function (v) { setAuto(v); nav.rerender(); },
      }),
      k.row({
        key: "update-check", label: s.checking ? "Checking…" : "Check now", icon: k.icon("RetryIcon"), disabled: s.checking,
        subLabel: s.checkedAt === null ? "Not checked yet" : "Last checked " + ago(Date.now() - s.checkedAt),
        onPress: function () {
          ask("update.check").then(function () {
            nav.rerender();
            poll(nav);
          });
        },
      }),
    ];
    const builtIn = s.builtIn;
    if (builtIn && (s.ready || s.running && s.running.source === "update")) {
      rows.push(k.row({ key: "update-back", label: "Go back to the built-in core", subLabel: builtIn.version, icon: k.icon("ArrowLargeLeftIcon"), danger: true, onPress: function () { goBack(k, nav, builtIn); } }));
    }
    parts.push(k.group("update-settings", undefined, rows));
    return parts;
  }

  function summary(): string {
    if (old) return "Needs the new Fushicho app";
    if (!state) return "Newer versions of Fushicho";
    return state.newApp ? "There is a new Fushicho app" : state.ready ? state.ready.version + " is ready: reload Discord" : state.supported ? (auto() ? "By itself" : "Only when you ask") : "Not for this build";
  }

  /** Once per version: a toast that the core is new, or that the app should be. */
  function tell(): void {
    const s = state;
    if (!s) return;
    if (s.running && s.running.source === "update" && deps.storage.get("core") !== s.running.build) {
      deps.storage.set("core", s.running.build);
      deps.toast("Fushicho was updated to " + s.running.version);
    } else if (s.newApp && deps.storage.get("app") !== s.appBuild) {
      deps.storage.set("app", s.appBuild);
      deps.toast("There is a new Fushicho app: see Settings > Fushicho > Updates");
    }
  }

  return {
    /** Called once Discord has finished booting. */
    start: function () {
      if (!deps.bridge.available) return;
      later(function () { ask("update.state").then(tell); }, TELL_AFTER_MS);
    },
    /** One line for the diagnostics. */
    describe: function () {
      const s = state;
      if (!s) return old ? "the app is from before updates" : "not asked yet";
      return [
        s.running ? "runs the " + s.running.source + " core " + s.running.version : "", s.ready ? s.ready.version + " is ready" : "",
        s.newApp ? "a newer app is out" : "", s.supported ? (auto() ? "" : "automatic checks are off") : "off", s.note || "", s.error ? "last check failed: " + s.error : "",
      ].filter(Boolean).join("; ");
    },
    screens: {
      pageTitle: function (name) { return name === PAGE ? "Updates" : null; },
      page: function (_name, k, nav) { return page(k, nav); },
      mainPage: function (k, nav) {
        return [k.group("updates-group", "Updates", [k.row({
          key: "updates", label: "Updates", subLabel: summary(), icon: k.icon("DownloadIcon"), arrow: true, onPress: function () { nav.open("compat:" + PAGE); },
        })])];
      },
    },
  };
}
