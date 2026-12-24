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
  /** What to look for, what to call it, and a word the code must have for it (a quick no for most code). */
  patterns: Pattern[];
}
type Pattern = [RegExp, string, string?];

// Ways minified code writes a global it uses other than by calling it by name.
const OWNER = "(?:window|globalThis|global|self)\\s*(?:\\?\\.|\\.)\\s*";
/** `=name;`, `(0,x.name)`, `f(name)`, `=window` taking `{name:x}` apart, `window["name"]`: the function itself is taken. */
function taken(name: string): RegExp[] {
  return [
    new RegExp("(?:[=,({&|?:]|\\breturn\\s)\\s*(?:[\\w$]+\\s*\\.\\s*)?" + name + "\\s*(?:[,;)}\\]|&\\r\\n]|$)"),
    new RegExp("[{,]\\s*" + name + "\\s*:\\s*[\\w$]+[^{}]*\\}\\s*=[^=]"),
    new RegExp("\\[\\s*([\"'`])" + name + "\\1\\s*\\]"),
  ];
}
function named(patterns: RegExp[], what: string, word: string): Pattern[] {
  return patterns.map(function (p): Pattern { return [p, what, word]; });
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
      [/\bfetch\s*(?:\(|\?\.|\.\s*(?:call|apply|bind)\s*\()/, "fetch"],
      ...named(taken("fetch"), "fetch", "fetch"),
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
      ...named([new RegExp("\\b" + OWNER + "eval\\b")].concat(taken("eval")), "eval", "eval"),
      // Function("...") builds a function with and without `new`.
      ...named([
        /(^|[^.\w$])Function\s*\(/,
        new RegExp("\\b" + OWNER + "Function\\s*\\("),
        /=\s*Function\s*[,;\r\n]/,
      ], "new Function", "Function"),
    ],
  },
  {
    // The global `fushicho`: its install calls and its bridge don't ask the user.
    label: "Uses Fushicho itself, which can add plugins and change files without asking you",
    patterns: named([
      new RegExp("(?:^|[^\\/.\\w$-]|\\b" + OWNER + ")fushicho\\s*(?:\\?\\.|\\.|\\[)"),
      /=\s*fushicho\s*(?:[,;)}\]\r\n]|$)/,
      /\[\s*(["'`])fushicho\1\s*\]/,
    ], "fushicho", "fushicho"),
  },
];

// The part of a link that says where it goes: user name, host and port. A "/"
// may be written "\/" in a string, and "\n" may stand right before the link.
const AUTHORITY_RE = /(?:https?|(?:\b|\\[nrt])wss?):(?:\\?\/){2}([^\s\/?#\\"'`<>]+)/gi;
/** The host at the start of what follows the user name. */
const HOST_RE = /^(?:\[[^\]]*\]|[^:,;()!$&*+=|{}\[\]^@]+)/;
const NAME_RE = /^(?:[a-z0-9_\u0080-\uffff-]+\.)+(?:[a-z\u0080-\uffff]{2,}|xn--[a-z0-9-]+)$/;
const LOCAL_RE = /^(?:[a-z0-9-]+\.)*localhost$/;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/;
const IPV6_RE = /^\[(?=.*:.*:)[0-9a-f:]+(?:\d{1,3}(?:\.\d{1,3}){3})?\]$/;
export const MAX_HOSTS = 8;

/** "%65vil.example" is evil.example to whatever opens the link. */
function decoded(host: string): string {
  if (host.indexOf("%") === -1) return host;
  try {
    return decodeURIComponent(host);
  } catch (_) {
    return host;
  }
}

/** Where the code's links go (lower case, each once, in order of first mention), if `wanted` takes it. */
function targetsIn(code: string, wanted: RegExp[]): string[] {
  const seen: Record<string, true> = {};
  const out: string[] = [];
  AUTHORITY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = AUTHORITY_RE.exec(code)) !== null) {
    // "https://discord.com@203.0.113.5/" goes to 203.0.113.5: what stands before the @ is a user name,
    // whatever characters it has.
    const at = m[1].lastIndexOf("@") + 1;
    const h = HOST_RE.exec(m[1].slice(at));
    // Another link may start right behind this host ("https://a.example,https://b.example").
    AUTHORITY_RE.lastIndex = m.index + m[0].length - m[1].length + at + (h ? h[0].length : 0);
    if (!h || h[0].length > 1000) continue;
    const host = decoded(h[0]).replace(/[\u3002\uff0e\uff61]/g, ".").replace(/\.$/, "").toLowerCase();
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

/** The IP addresses (and "localhost") the code's text has links to. */
export function addressesIn(code: string): string[] {
  return targetsIn(code, [IPV4_RE, IPV6_RE, LOCAL_RE]);
}

/** Says what an address that isn't out on the internet is. */
function withPlace(address: string): string {
  if (/^127\.|^0\.0\.0\.0$|^\[::1?\]$|localhost$/.test(address)) return address + " (the phone itself)";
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
      const what = c.patterns[j][1];
      const word = c.patterns[j][2];
      if (found.indexOf(what) !== -1 || (word && code.indexOf(word) === -1)) continue;
      if (c.patterns[j][0].test(code)) found.push(what);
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
