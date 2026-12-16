/**
 * What a Vendetta plugin's code mentions, for the install preview: a search of
 * the code's text (never run), so it finds names and strings, not behaviour.
 * Minified code keeps property names and strings, so most of it survives; code
 * that hides them (obfuscation, names built at run time) does not show here.
 * The preview words it as "found", never as "safe".
 *
 * Idea from Unbound's install review (GPL-3.0, behaviour only); the checks and
 * wording are Fushicho's own.
 */

interface Check {
  label: string;
  patterns: Array<[RegExp, string]>;
}

const CHECKS: Check[] = [
  {
    label: "Reads your Discord login token",
    patterns: [
      [/\bgetToken\b/, "getToken"],
      [/\bAuthenticationStore\b/, "AuthenticationStore"],
      [/\bUserAuthTokenStore\b/, "UserAuthTokenStore"],
    ],
  },
  {
    label: "Makes its own network requests",
    patterns: [
      [/\bfetch\s*\(/, "fetch"],
      [/\bsafeFetch\b/, "safeFetch"],
      [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
      [/\bWebSocket\b/, "WebSocket"],
    ],
  },
  {
    label: "Uses Android native modules directly",
    patterns: [
      [/\bNativeModules\b/, "NativeModules"],
      [/\bTurboModuleRegistry\b/, "TurboModuleRegistry"],
      [/\b__turboModuleProxy\b/, "__turboModuleProxy"],
      [/\bnativeModuleProxy\b/, "nativeModuleProxy"],
      [/\b(?:DCDFileManager|RTNFileManager|NativeFileModule)\b/, "file manager module"],
      [/\bfushicho\.bridge\b|\b__fushicho_native\b/, "Fushicho's bridge"],
    ],
  },
  {
    label: "Builds and runs code at run time",
    patterns: [
      [/(^|[^.\w$])eval\s*\(/, "eval"],
      [/\bnew\s+Function\s*\(/, "new Function"],
    ],
  },
];

const HOST_RE = /\b(?:https?|wss?):\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?::\d{1,5})?(?![A-Za-z0-9.-])/g;
export const MAX_HOSTS = 8;

/** The web hosts the code's text names (lower case, in order of first mention). */
export function hostsIn(code: string): string[] {
  const seen: Record<string, true> = {};
  const out: string[] = [];
  HOST_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HOST_RE.exec(code)) !== null) {
    const host = m[1].toLowerCase();
    if (!seen[host]) {
      seen[host] = true;
      out.push(host);
    }
  }
  return out;
}

/** The preview's lines: one per kind of use found, then a line saying how this was found. */
export function scanUses(code: string): string[] {
  if (typeof code !== "string" || !code) return [];
  const lines: string[] = [];
  for (let i = 0; i < CHECKS.length; i++) {
    const c = CHECKS[i];
    const found: string[] = [];
    for (let j = 0; j < c.patterns.length; j++) {
      if (c.patterns[j][0].test(code) && found.indexOf(c.patterns[j][1]) === -1) found.push(c.patterns[j][1]);
    }
    if (found.length) lines.push(c.label + " (" + found.join(", ") + ")");
  }
  const hosts = hostsIn(code);
  if (hosts.length) {
    lines.push("Names these web hosts: " + hosts.slice(0, MAX_HOSTS).join(", ") + (hosts.length > MAX_HOSTS ? " and " + (hosts.length - MAX_HOSTS) + " more" : ""));
  }
  lines.push(lines.length
    ? "Found by searching the code's text. Hidden or obfuscated code doesn't show here, so this list can't tell you a plugin is safe."
    : "A search of the code's text found no login token use, network requests, web hosts, native modules or run-time code. Hidden or obfuscated code doesn't show here, so this doesn't mean the plugin is safe.");
  return lines;
}
