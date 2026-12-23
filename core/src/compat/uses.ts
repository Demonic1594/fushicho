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

// The part of a link that says where it goes: user name, host and port.
const AUTHORITY_RE = /\b(?:https?|wss?):\/\/([A-Za-z0-9._~%:@\[\]-]+)/gi;
const NAME_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/;
const IPV6_RE = /^\[(?=.*:.*:)[0-9a-f:]+(?:\d{1,3}(?:\.\d{1,3}){3})?\]$/;
export const MAX_HOSTS = 8;

/** Where the code's links go (lower case, each once, in order of first mention), if `wanted` takes it. */
function targetsIn(code: string, wanted: RegExp[]): string[] {
  const seen: Record<string, true> = {};
  const out: string[] = [];
  AUTHORITY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = AUTHORITY_RE.exec(code)) !== null) {
    // "https://discord.com@203.0.113.5/" goes to 203.0.113.5: what stands before the @ is a user name.
    const host = m[1].slice(m[1].lastIndexOf("@") + 1).replace(/:\d*$/, "").replace(/\.$/, "").toLowerCase();
    if (host.length > 253 || seen[host] || !wanted.some(function (re) { return re.test(host); })) continue;
    seen[host] = true;
    out.push(host);
  }
  return out;
}

/** The web hosts the code's text names. */
export function hostsIn(code: string): string[] {
  return targetsIn(code, [NAME_RE]);
}

/** The IP addresses the code's text has links to. */
export function addressesIn(code: string): string[] {
  return targetsIn(code, [IPV4_RE, IPV6_RE]);
}

/** Says what an address that isn't out on the internet is. */
function withPlace(address: string): string {
  if (/^127\.|^0\.0\.0\.0$|^\[::1?\]$/.test(address)) return address + " (the phone itself)";
  if (/^10\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\.|^169\.254\.|^\[f[cd]|^\[fe[89ab]/.test(address)) return address + " (local network)";
  return address;
}

function listed(all: string[]): string {
  return all.slice(0, MAX_HOSTS).join(", ") + (all.length > MAX_HOSTS ? " and " + (all.length - MAX_HOSTS) + " more" : "");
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
  const addresses = addressesIn(code);
  if (addresses.length) lines.push("Names these IP addresses instead of a web host: " + listed(addresses.map(withPlace)));
  const hosts = hostsIn(code);
  if (hosts.length) lines.push("Names these web hosts: " + listed(hosts));
  lines.push(lines.length
    ? "Found by searching the code's text. Hidden or obfuscated code doesn't show here, so this list can't tell you a plugin is safe."
    : "A search of the code's text found no login token use, network requests, web hosts, native modules or run-time code. Hidden or obfuscated code doesn't show here, so this doesn't mean the plugin is safe.");
  return lines;
}
