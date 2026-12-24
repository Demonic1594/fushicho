/**
 * Scrubbing text before it leaves the phone (Share diagnostics).
 *
 * Regex based, so it is a safety net, not a guarantee: it removes what has a
 * recognisable shape. In this order:
 *  1. Links: a user name and password (`https://user:pass@host`) and the
 *     query and fragment are replaced; a path segment that looks like a
 *     secret (a long random string, as in a webhook link) is too. The scheme,
 *     host and the rest of the path stay, so a link still says where it went.
 *     A webhook's token goes also without a scheme (`discord.com/api/webhooks/<id>/<token>`).
 *  2. Discord tokens (`<user id in base64>.<timestamp>.<hmac>` and the old
 *     `mfa.` form), also when the log cut the line off in the last part, with or without `Bearer` / `Bot` in front; any other
 *     `Bearer <long value>` (an OAuth token).
 *  3. Values of keys that hold secrets (`token`, `password`, `authorization`,
 *     `secret`, `api_key`, ..., also with words in front: `authToken`,
 *     `my_bot_token`), as `key=value`, `key: value` or JSON. A value in quotes
 *     goes whole, with the spaces and escaped quotes in it, also when the JSON
 *     is itself inside a string (`\"token\":\"...\"`); so does a list or object.
 *     A `Cookie` header goes to the end of its line or string. A value without
 *     quotes ends at the first space, comma, `;` or `&`: what follows can't be
 *     told from ordinary words.
 *  4. Email addresses.
 *  5. Long numbers (16 to 21 digits): Discord user, channel, server and
 *     message IDs. Shorter numbers (versions, times, counts) stay.
 * Placeholders are `<...>` words none of the rules matches again, so
 * scrubbing twice gives the same text.
 *
 * Idea from Unbound's diagnostics redaction (GPL-3.0, behaviour only); the
 * patterns and placeholders are Fushicho's own.
 */

const URL_RE = /\b([A-Za-z][A-Za-z0-9+.-]{1,15}):\/\/([^\s\/?#"'<>`]*)([^\s?#"'<>`]*)(\?[^\s#"'<>`]*)?(#[^\s"'<>`]*)?/g;
// A segment's own characters, then any punctuation the link ends with in a sentence ("…/<token>).").
const SECRET_SEGMENT_RE = /^([A-Za-z0-9_-]{30,})([.,;:!)\]}]*)$/;
const WEBHOOK_RE = /\b(webhooks\/(?:\d{16,21}|<id>)\/)[A-Za-z0-9_-]{20,}/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+\/-]{16,}=*/g;
const HEX_RE = /^[0-9a-fA-F]+$/;
const TOKEN_RE = /\b(?:(?:Bearer|Bot)\s+)?(?:mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6,7}\.(?:[A-Za-z0-9_-]{25,}|[A-Za-z0-9_-]*(?=…| \[cut\])))/g;
// Up to four words in front ("my_app_bot_token"), then the name; then `=` or `:`, after the key's own closing quote if it has one.
const SECRET_KEY_RE = /\b((?:[A-Za-z0-9]{1,30}[_-]){0,4}[A-Za-z0-9]{0,30}(?:authorization|x-super-properties|token|password|passwd|passphrase|secret|api[_-]?key|private[_-]?key|captcha[_-]?key|session[_-]?id|ticket|cookies?))(\\*["']?\s*[:=]\s*)/gi;
const SCHEME_RE = /^(?:Bearer|Bot|Basic)\s+/i;
// A value without quotes; a backslash ends it only in front of a quote (the end of a string it stands in).
const PLAIN_VALUE_RE = /(?:(?:Bearer|Bot|Basic)\s+)?(?:[^\s"',;&}\]\\]|\\(?!\\{0,8}["']))+/iy;
// Authorization schemes whose value is a list of parameters (`Digest username="...", response="..."`).
const PARAMETER_SCHEME_RE = /(?:Digest|OAuth|Hawk|Signature|AWS4-HMAC-SHA256)\s/iy;
/** A list or object under a secret key that doesn't end within this many characters is cut at the end of its line. */
const CONTAINER_MAX = 4096;
// Bounded parts (the limits of real addresses), so a long run of letters can't make it slow.
const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g;
// Also next to an underscore ("guild_<id>"), which \b takes for a letter.
const LONG_ID_RE = /(?<![A-Za-z0-9])\d{16,21}(?![A-Za-z0-9])/g;

function scrubSegment(seg: string): string {
  // A long random-looking segment (upper and lower case letters and digits, as in a webhook
  // token) is a secret; a hex string is a hash and a lower-case slug is a name.
  const m = SECRET_SEGMENT_RE.exec(seg);
  if (!m || HEX_RE.test(m[1])) return seg;
  const s = m[1];
  return /[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s) ? "<secret>" + m[2] : seg;
}

function scrubUrl(_m: string, scheme: string, authority: string, path: string, query: string | undefined, fragment: string | undefined): string {
  let host = authority;
  const at = authority.lastIndexOf("@");
  if (at !== -1) host = "<credentials>@" + authority.slice(at + 1);
  const cleanPath = path ? path.split("/").map(scrubSegment).join("/") : "";
  // A bare "?" or "#" stays as it is (also what a scrubbed link starts with, so scrubbing twice changes nothing).
  return scheme + "://" + host + cleanPath + (query ? (query.length > 1 ? "?<query>" : query) : "") + (fragment ? (fragment.length > 1 ? "#<fragment>" : fragment) : "");
}

function endOfLine(text: string, from: number): number {
  const at = text.indexOf("\n", from);
  return at === -1 ? text.length : at;
}

function isQuote(c: string): boolean {
  return c === '"' || c === "'";
}

/**
 * Where the string ends whose content starts at `from`: at its closing quote
 * (at the first backslash in front of it), or at the end of the line when it
 * was cut off. `esc` is how many backslashes stand in front of its opening
 * quote: 0, or 1, 3, 7... for JSON inside JSON strings. More of them in front
 * of a quote mean the quote is part of the content.
 */
function endOfString(text: string, from: number, quote: string, esc: number): number {
  let run = 0;
  for (let i = from; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === "\\") {
      run++;
      continue;
    }
    if (c === "\n") return i;
    // An apostrophe inside a word ('it's mine') doesn't end the string.
    if (c === quote && (run < esc || (run - esc) % (2 * (esc + 1)) === 0) && !/\w/.test(text.charAt(i + 1))) return i - Math.min(run, esc);
    run = 0;
  }
  return text.length;
}

/** Where the list or object that starts at `from` ends (after its last bracket and what is stuck to it). */
function endOfContainer(text: string, from: number): number {
  const limit = Math.min(text.length, from + CONTAINER_MAX);
  let depth = 0;
  let run = 0;
  for (let i = from; i < limit; i++) {
    const c = text.charAt(i);
    if (c === "\\") {
      run++;
      continue;
    }
    if (isQuote(c)) {
      i = endOfString(text, i + 1, c, run);
      while (text.charAt(i) === "\\") i++; // on its closing quote
    } else if (c === "{" || c === "[") {
      depth++;
    } else if ((c === "}" || c === "]") && --depth === 0) {
      PLAIN_VALUE_RE.lastIndex = i + 1;
      const rest = PLAIN_VALUE_RE.exec(text);
      return i + 1 + (rest ? rest[0].length : 0);
    }
    run = 0;
  }
  return endOfLine(text, from);
}

/** Where a header's value ends: with the string the header stands in when that opens right before it, else with the line. */
function endOfHeader(text: string, key: number, from: number): number {
  const quote = text.charAt(key - 1);
  if (!isQuote(quote)) return endOfLine(text, from);
  let esc = 0;
  while (text.charAt(key - 2 - esc) === "\\") esc++;
  return endOfString(text, from, quote, esc);
}

/** Replaces the value of every key that holds a secret (rule 3 above). */
function scrubValues(text: string): string {
  let out = "";
  let done = 0;
  let m: RegExpExecArray | null;
  SECRET_KEY_RE.lastIndex = 0;
  while ((m = SECRET_KEY_RE.exec(text)) !== null) {
    let from = m.index + m[0].length;
    let end: number;
    let open = from;
    while (text.charAt(open) === "\\") open++;
    const c = text.charAt(open);
    if (isQuote(c)) {
      end = endOfString(text, open + 1, c, open - from);
      from = open + 1;
    } else {
      PARAMETER_SCHEME_RE.lastIndex = from;
      const header = /cookies?$/i.test(m[1]) || (/authorization$/i.test(m[1]) && PARAMETER_SCHEME_RE.test(text));
      if (c === "{" || c === "[") {
        end = endOfContainer(text, from);
      } else if (header) {
        end = from;
      } else {
        PLAIN_VALUE_RE.lastIndex = from;
        const plain = PLAIN_VALUE_RE.exec(text);
        end = plain ? from + plain[0].length : from;
      }
      // The key's own quotes don't hold the value.
      if (header) end = /["'\\]/.test(m[2]) ? endOfLine(text, end) : endOfHeader(text, m.index, end);
    }
    if (end > from) {
      const known = text.slice(from, end).replace(SCHEME_RE, "") === "<token>";
      out += text.slice(done, from) + (known ? "<token>" : "<redacted>");
      done = end;
      SECRET_KEY_RE.lastIndex = end;
    }
  }
  return out + text.slice(done);
}

/** The text with tokens, secrets, emails, link credentials and queries and long IDs replaced (see above). */
export function redactText(text: string): string {
  if (typeof text !== "string" || !text) return typeof text === "string" ? text : "";
  let out = text.replace(URL_RE, scrubUrl);
  out = out.replace(WEBHOOK_RE, "$1<secret>");
  out = out.replace(TOKEN_RE, "<token>");
  out = out.replace(BEARER_RE, "Bearer <redacted>");
  out = scrubValues(out);
  out = out.replace(EMAIL_RE, "<email>");
  out = out.replace(LONG_ID_RE, "<id>");
  return out;
}
