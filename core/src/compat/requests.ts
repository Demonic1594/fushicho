import type { Logger } from "../logger";
import type { Candidate } from "./install";
import type { VdPluginSummary, VdUpdate } from "./index";
import { kib, WARNING } from "./screens";

/**
 * vendetta.plugins.installPlugin, fetchPlugin and removePlugin: what plugin
 * browsers and sync plugins call. In Vendetta they act at once; here each one
 * is a question to the user, with the same facts as the Add plugin page, and
 * goes on only after a tap on its button. So what runs is still only code the
 * user chose, and a "no" (or closing the question) rejects the plugin's call.
 *
 * Asked with React Native's own Alert: Android draws it, it scrolls, and it
 * says when it was closed without a button. One question at a time. After
 * REFUSALS refusals in a row a plugin isn't heard until Discord restarts, so
 * one that asks in a loop can't block the app or wear the user down.
 */

const REFUSALS = 3;
const USES_SHOWN = 8;

export interface RequestDeps {
  check(url: unknown): Promise<Candidate & { installed: boolean }>;
  install(c: Candidate, on: boolean): Promise<VdPluginSummary>;
  checkUpdate(id: string): Promise<VdUpdate | null>;
  update(id: string, hash: string): Promise<VdPluginSummary>;
  uninstall(id: string): Promise<boolean>;
  /** The installed plugin (also one installed this session) with this source or id. */
  find(source: unknown): { id: string; name: string } | null;
  ReactNative(): any;
  toast(text: string): void;
  log: Logger;
}

export interface PluginRequests {
  installPlugin(source: unknown, enabled?: unknown): Promise<void>;
  fetchPlugin(source: unknown): Promise<void>;
  removePlugin(source: unknown): Promise<void>;
}

function noop(): void {}

function installText(asker: string, c: Candidate): string {
  const authors = c.manifest.authors.map(function (a) { return a.name; }).join(", ");
  const parts = [asker + " wants to add this plugin."];
  if (c.manifest.description) parts.push(c.manifest.description);
  parts.push("By " + (authors || "unknown") + "\nFrom " + c.source + "\n" + kib(c.size) + " · version " + c.version);
  // Every line but the last is a finding; the last says how they were found.
  const found = c.uses.slice(0, -1);
  if (found.length) {
    const more = found.length - USES_SHOWN;
    parts.push("What the code uses:\n" + found.slice(0, USES_SHOWN).map(function (l) { return "• " + l; }).join("\n") + (more > 0 ? "\n• and " + more + " more (see Add Vendetta plugin)" : ""));
  }
  if (c.warnings.length) parts.push(c.warnings.join("\n"));
  parts.push(WARNING);
  return parts.join("\n\n");
}

export function createPluginRequests(deps: RequestDeps) {
  let turn: Promise<unknown> = Promise.resolve();

  const refusals: Record<string, number> = Object.create(null); // in a row, by plugin id: a restarted plugin keeps its count

  /** The three calls for one plugin; `asker` is its name in the questions. */
  return function forPlugin(id: string, asker: string): PluginRequests {

    function whenAllowed(run: () => Promise<void>): Promise<void> {
      const mine = turn.then(function () {
        if (refusals[id] >= REFUSALS) throw new Error("The user said no " + REFUSALS + " times; " + asker + " can ask again after Discord restarts.");
        return run();
      });
      turn = mine.then(noop, noop);
      return mine;
    }

    /** Resolves when the user taps `action`; rejects with `no` otherwise. */
    function ask(title: string, message: string, action: string, danger: boolean, no: string): Promise<void> {
      const RN = deps.ReactNative();
      const Alert = RN && RN.Alert;
      if (!Alert || typeof Alert.alert !== "function") {
        return Promise.reject(new Error("Fushicho can't ask you about this here. Install and remove plugins in Settings > Fushicho > Plugins."));
      }
      return new Promise<void>(function (resolve, reject) {
        let answered = false;
        const yes = function () {
          if (answered) return;
          answered = true;
          refusals[id] = 0;
          resolve();
        };
        const refuse = function () {
          if (answered) return;
          answered = true;
          refusals[id] = (refusals[id] || 0) + 1;
          if (refusals[id] === REFUSALS) deps.log.warn("vendetta: " + asker + " asked to change plugins and was refused " + REFUSALS + " times in a row; its next requests are refused without a question");
          reject(new Error(no + ": you said no."));
        };
        Alert.alert(title, message, [
          { text: "Cancel", style: "cancel", onPress: refuse },
          { text: action, style: danger ? "destructive" : "default", onPress: yes },
        ], { cancelable: true, onDismiss: refuse });
      });
    }

    function add(source: unknown, on: boolean): Promise<void> {
      const there = deps.find(source);
      if (there) return Promise.reject(new Error(there.name + " is already installed."));
      return deps.check(source).then(function (c) {
        const name = c.manifest.name;
        if (c.installed) throw new Error(name + " is already installed.");
        return ask("Install " + name + "?", installText(asker, c), "Install", false, name + " was not installed").then(function () {
          return deps.install(c, on);
        }).then(function () {
          deps.log.info("vendetta: " + asker + " asked for " + name + "; the user said yes");
          deps.toast("Installed " + name + "." + (on ? " Reload Discord to start it." : " It is off."));
        });
      });
    }

    return {
      installPlugin: function (source, enabled) {
        return whenAllowed(function () { return add(source, enabled !== false); });
      },
      fetchPlugin: function (source) {
        return whenAllowed(function () {
          const p = deps.find(source);
          if (!p) return add(source, false);
          return deps.checkUpdate(p.id).then(function (u) {
            if (!u) return undefined;
            return ask("Update " + p.name + "?", asker + " wants to update it.\n\nVersion " + u.oldVersion + " → " + u.newVersion + " (" + kib(u.newSize) + ")\nFrom " + u.source + "\n\n" + WARNING,
              "Update", false, p.name + " was not updated").then(function () {
              return deps.update(p.id, u.newHash);
            }).then(function () {
              deps.toast(p.name + " updated. Reload Discord to run the new version.");
            });
          });
        });
      },
      removePlugin: function (source) {
        return whenAllowed(function () {
          const p = deps.find(source);
          if (!p) return Promise.reject(new Error("No Vendetta plugin " + String(source)));
          return ask("Uninstall " + p.name + "?", asker + " wants to uninstall it. Its file and its saved settings are deleted.", "Uninstall", true, p.name + " was not uninstalled").then(function () {
            return deps.uninstall(p.id);
          }).then(function () {
            deps.toast(p.name + " uninstalled.");
          });
        });
      },
    };
  };
}
