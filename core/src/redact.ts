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
 *     `mfa.` form), with or without `Bearer` / `Bot` in front; any other
 *     `Bearer <long value>` (an OAuth token).
 *  3. Values of keys that hold secrets (`token`, `password`, `authorization`,
 *     `secret`, `api_key`, ..., also with a word in front: `authToken`,
 *     `csrf_token`), as `key=value`, `key: value` or JSON.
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
const TOKEN_RE = /\b(?:(?:Bearer|Bot)\s+)?(?:mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{25,})/g;
const SECRET_KEY_RE = /\b((?:[A-Za-z0-9]{1,30}[_-]?)?(?:authorization|x-super-properties|token|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret|api[_-]?key|apikey|session[_-]?id|cookie))(["']?\s*[:=]\s*["']?)(?:(?:Bearer|Bot|Basic)\s+)?([^\s"',;&}\]]+)/gi;
// Bounded parts (the limits of real addresses), so a long run of letters can't make it slow.
const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g;
const LONG_ID_RE = /\b\d{16,21}\b/g;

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

/** The text with tokens, secrets, emails, link credentials and queries and long IDs replaced (see above). */
export function redactText(text: string): string {
  if (typeof text !== "string" || !text) return typeof text === "string" ? text : "";
  let out = text.replace(URL_RE, scrubUrl);
  out = out.replace(WEBHOOK_RE, "$1<secret>");
  out = out.replace(TOKEN_RE, "<token>");
  out = out.replace(BEARER_RE, "Bearer <redacted>");
  out = out.replace(SECRET_KEY_RE, function (_m: string, key: string, sep: string, value: string) {
    if (value === "<token>" || value === "<redacted>") return key + sep + value;
    return key + sep + "<redacted>";
  });
  out = out.replace(EMAIL_RE, "<email>");
  out = out.replace(LONG_ID_RE, "<id>");
  return out;
}
