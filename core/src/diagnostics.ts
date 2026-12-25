import type { PartResult, PluginParts } from "./parts";
import { redactText } from "./redact";
import { speedNumbers, type HookTime } from "./speed";

/**
 * The text of "Share diagnostics" (Settings > Fushicho > Logs): what someone
 * helping with a problem asks for first, in one block, scrubbed by
 * redact.ts before it leaves (tokens, secrets, emails, link credentials and
 * queries, long IDs). Built from plain values, so it is easy to test.
 *
 * Idea from Unbound's diagnostics zip and Kettu's debug info (GPL-3.0 /
 * BSD-3-Clause, behaviour only).
 */

export const DIAGNOSTICS_MAX = 60000;
export const CORE_LINES = 150;
export const LOADER_LINES = 150;

export interface DiagnosticsInput {
  generatedAt: string;
  core: string;
  loader: string | null;
  discord: string | null;
  /** From vendetta.debug.getDebugInfo() where it has them. */
  react?: string;
  reactNative?: string;
  hermes?: string;
  bytecode?: string | number;
  android?: string | number;
  sdk?: string | number;
  safeMode: boolean;
  safeModeReason: string | null;
  bridgeProblem: string | null;
  moduleCount?: number;
  pathCount?: number;
  /** The theme that is on, and how much of it Discord shows. */
  theme?: string;
  /** Fonts and icon packs that are on. */
  looks?: string;
  /** Which core runs and whether a newer one waits. */
  update?: string;
  tweaks: Array<{ id: string; enabled: boolean; state: string; stateText: string; status?: string }>;
  tweakSummary?: string;
  plugins: Array<{ id: string; name: string; version: string; kind?: string; enabled: boolean; running: boolean; error: string | null; hookErrors?: number; parts?: PluginParts; times?: HookTime[] }>;
  /** The Discord check (parts.ts). */
  parts?: PartResult[];
  coreLog: string[];
  /** The loader's log text; a string starting "(" is a note that it couldn't be read. */
  loaderLog: string | null;
}

function v(x: unknown): string {
  return x === undefined || x === null || x === "" ? "unknown" : String(x);
}

function oneLine(s: string): string {
  return s.replace(/[\r\n\u2028\u2029]+/g, " ");
}

// Scrubbed before it is cut: half a token isn't recognised any more.
function pluginLine(p: DiagnosticsInput["plugins"][number]): string {
  const state: string[] = [p.enabled ? "on" : "off"];
  if (p.enabled) state.push(p.running ? "running" : "not running");
  if (p.error) state.push("error: " + redactText(oneLine(p.error)).slice(0, 300));
  if (p.hookErrors) state.push(p.hookErrors + " hook errors");
  if (p.times && p.times.length) state.push("speed: " + speedNumbers(p.times));
  if (p.parts && p.parts.waiting.length) state.push("waits for " + p.parts.waiting.join(" + "));
  if (p.parts && p.parts.missing.length) state.push("missing " + p.parts.missing.join(" + "));
  return "- " + p.id + " \"" + oneLine(p.name) + "\" " + (p.version || "?") + (p.kind ? " (" + p.kind + ")" : "") + ": " + state.join(", ");
}

function partLines(parts: PartResult[]): string[] {
  const of = function (state: string): PartResult[] { return parts.filter(function (p) { return p.state === state; }); };
  const states = ["changed", "not seen", "found"];
  return ["== Discord parts", ["found", "changed", "not seen"].map(function (s) { return s + " " + of(s).length; }).join(", ")].concat(
    states.filter(function (s) { return of(s).length > 0; }).map(function (s) {
      return s + ": " + of(s).map(function (p) { return p.key + (p.missing.length ? " (without " + p.missing.join(", ") + ")" : ""); }).join(" · ");
    }), "");
}

function tail(lines: string[], n: number): string[] {
  return lines.length > n ? lines.slice(lines.length - n) : lines.slice();
}

function sizeOf(lines: string[]): number {
  return lines.reduce(function (n, l) { return n + l.length + 1; }, 0);
}

/** Builds the diagnostics text, scrubbed, at most `max` characters (the oldest log lines go first). */
export function buildDiagnostics(input: DiagnosticsInput, max?: number): string {
  const limit = typeof max === "number" && max > 1000 ? max : DIAGNOSTICS_MAX;
  const head: string[] = [];
  head.push("Fushicho diagnostics, " + input.generatedAt);
  head.push("Scrubbed before sharing: tokens, passwords, emails, link user names, queries and long IDs are replaced by <...>.");
  head.push("");
  head.push("== Versions");
  head.push("Fushicho core " + v(input.core) + ", loader " + v(input.loader));
  head.push("Discord " + v(input.discord));
  head.push("React " + v(input.react) + ", React Native " + v(input.reactNative) + ", Hermes " + v(input.hermes) + " (bytecode " + v(input.bytecode) + ")");
  head.push("Android " + v(input.android) + " (SDK " + v(input.sdk) + ")");
  head.push("");
  head.push("== State");
  head.push("Safe mode: " + (input.safeMode ? "on (" + v(input.safeModeReason) + ")" : "off"));
  head.push("Link to the loader: " + (input.bridgeProblem ? "not working: " + oneLine(input.bridgeProblem) : "ok"));
  head.push("Discord modules seen: " + v(input.moduleCount) + (input.pathCount ? " (" + input.pathCount + " with paths)" : ""));
  if (input.theme) head.push("Theme: " + oneLine(input.theme));
  if (input.looks) head.push("Looks: " + oneLine(input.looks));
  if (input.update) head.push("Updates: " + oneLine(input.update));
  head.push("");
  head.push("== Tweaks");
  if (input.tweakSummary) head.push(input.tweakSummary);
  for (let i = 0; i < input.tweaks.length; i++) {
    const t = input.tweaks[i];
    head.push("- " + t.id + ": " + t.state + " (" + oneLine(t.stateText) + ")" + (t.status ? "; " + oneLine(t.status) : ""));
  }
  head.push("");
  head.push("== Plugins (" + input.plugins.length + ")");
  for (let i = 0; i < input.plugins.length; i++) head.push(pluginLine(input.plugins[i]));
  if (!input.plugins.length) head.push("none");
  head.push("");
  if (input.parts) head.push.apply(head, partLines(input.parts));

  let core = tail(input.coreLog, CORE_LINES);
  let loader: string[] = [];
  let loaderNote: string | null = null;
  if (typeof input.loaderLog === "string" && input.loaderLog.charAt(0) === "(") loaderNote = input.loaderLog;
  else if (typeof input.loaderLog === "string" && input.loaderLog) loader = tail(input.loaderLog.replace(/\s+$/, "").split("\n"), LOADER_LINES);
  else loaderNote = "(no loader log)";

  function assemble(): string {
    const parts = head.slice();
    parts.push("== Loader log (last " + loader.length + " lines of logs/loader.log)");
    if (loaderNote) parts.push(loaderNote);
    else parts.push.apply(parts, loader);
    parts.push("");
    parts.push("== Core log (last " + core.length + " lines)");
    parts.push.apply(parts, core.length ? core : ["none"]);
    return redactText(parts.join("\n")) + "\n";
  }

  // Over the limit: drop the oldest lines of the longer log (the loader's on a tie: it repeats
  // the core's lines), at most half of it per step, so both keep their newest lines.
  function trim(over: number): void {
    const fromLoader = loader.length >= core.length;
    const lines = fromLoader ? loader : core;
    const drop = Math.min(Math.max(1, Math.floor(over * lines.length / sizeOf(lines))), Math.ceil(lines.length / 2));
    if (fromLoader) loader = lines.slice(drop);
    else core = lines.slice(drop);
  }
  // Scrubbing takes most of the time and rarely makes the text longer: what is far too
  // long goes before it.
  while (sizeOf(loader) + sizeOf(core) > limit * 2) trim(sizeOf(loader) + sizeOf(core) - limit * 2);
  let text = assemble();
  while (text.length > limit && (loader.length || core.length)) {
    trim(text.length - limit);
    text = assemble();
  }
  if (text.length > limit) text = text.slice(0, limit) + "\n[cut]\n";
  return text;
}
