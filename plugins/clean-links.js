/*
 * Clean links — removes tracking parameters (utm_*, fbclid, gclid, …) from
 * links in messages you send or edit. The rest of the message, and links
 * inside `code` or ```code blocks```, are left alone.
 *
 * How: before Discord's sendMessage(channelId, message) and
 * editMessage(channelId, messageId, message) run, the plugin rewrites
 * message.content. Only the query part of each link changes; the address,
 * other parameters and the #fragment stay as written.
 *
 * Target module: the export with `sendMessage` and `editMessage`.
 * Public plugins that patch the same module on Discord's React Native app:
 *   - clean-urls (Vendetta/Bunny) by nexpid — before-patches sendMessage
 *     (args[1].content) and editMessage (args[2].content) on
 *     findByProps("sendMessage", "editMessage").
 *     https://github.com/nexpid/BunnyPlugins
 * The parameter list below is our own short list of widely documented
 * tracking parameters; nothing is downloaded.
 *
 * UNVERIFIED ON THE CURRENT DISCORD BUILD: property names and argument
 * order change between Discord versions. If the module never appears, this
 * plugin does nothing.
 */
(function () {
  "use strict";

  if (typeof fushicho === "undefined" || !fushicho.plugins) return;

  // Removed on every site (compared in lower case).
  var GLOBAL_PARAMS = [
    "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid",
    "yclid", "twclid", "ttclid", "igshid", "igsh", "mc_cid", "mc_eid",
    "_hsenc", "_hsmi", "mkt_tok",
  ];
  var GLOBAL_PREFIXES = ["utm_"];

  // Removed only on these sites (and their subdomains), because the same
  // names mean something else elsewhere.
  var SITE_PARAMS = [
    { hosts: ["youtube.com", "youtu.be"], params: ["si"] },
    { hosts: ["open.spotify.com"], params: ["si"] },
    { hosts: ["twitter.com", "x.com"], params: ["s", "t"] },
    { hosts: ["reddit.com"], params: ["share_id"] },
  ];

  var URL_RE = /\bhttps?:\/\/[^\s<>]+/gi;
  // Punctuation that usually ends a sentence or closes markdown, not the link.
  var TRAILING_RE = /[)\]}.,;:!?'"*_~]+$/;
  // Inline code and code blocks are copied unchanged.
  var CODE_RE = /(```[\s\S]*?```|`[^`]+`)/;

  function hostMatches(host, domains) {
    for (var i = 0; i < domains.length; i++) {
      var d = domains[i];
      if (host === d || host.slice(-(d.length + 1)) === "." + d) return true;
    }
    return false;
  }

  function isTracking(key, host) {
    var k = key.toLowerCase();
    if (GLOBAL_PARAMS.indexOf(k) !== -1) return true;
    for (var i = 0; i < GLOBAL_PREFIXES.length; i++) {
      if (k.indexOf(GLOBAL_PREFIXES[i]) === 0 && k.length > GLOBAL_PREFIXES[i].length) return true;
    }
    for (var j = 0; j < SITE_PARAMS.length; j++) {
      if (SITE_PARAMS[j].params.indexOf(k) !== -1 && hostMatches(host, SITE_PARAMS[j].hosts)) return true;
    }
    return false;
  }

  // Cleans one link (without trailing punctuation). Returns it unchanged
  // when nothing needs removing.
  function cleanUrl(url) {
    // The #fragment starts at the first "#"; a "?" after it belongs to the
    // fragment (for example "#/page?x=1"), not to the query.
    var hashAt = url.indexOf("#");
    var end = hashAt === -1 ? url.length : hashAt;
    var q = url.indexOf("?");
    if (q === -1 || q > end) return url;
    var base = url.slice(0, q);
    var query = url.slice(q + 1, end);
    var fragment = url.slice(end);

    // The host sits between "//" and the next "/" (or the "?").
    var afterScheme = base.indexOf("//") + 2;
    var slash = base.indexOf("/", afterScheme);
    var host = base.slice(afterScheme, slash === -1 ? base.length : slash).toLowerCase();
    host = host.replace(/^[^@]*@/, "").replace(/:\d+$/, "").replace(/^www\./, "");

    var parts = query.split("&");
    var kept = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (part === "") continue;
      var eq = part.indexOf("=");
      var key = eq === -1 ? part : part.slice(0, eq);
      if (!isTracking(key, host)) kept.push(part);
    }
    if (kept.length === parts.length) return url; // nothing removed: keep it byte for byte
    return base + (kept.length ? "?" + kept.join("&") : "") + fragment;
  }

  function cleanPlain(text) {
    return text.replace(URL_RE, function (match) {
      var trail = TRAILING_RE.exec(match);
      var tail = trail ? trail[0] : "";
      var link = match.slice(0, match.length - tail.length);
      return cleanUrl(link) + tail;
    });
  }

  function cleanText(text) {
    if (typeof text !== "string" || text.indexOf("http") === -1) return text;
    var pieces = text.split(CODE_RE);
    for (var i = 0; i < pieces.length; i += 2) pieces[i] = cleanPlain(pieces[i]);
    return pieces.join("");
  }

  function cleanMessage(message) {
    if (!message || typeof message.content !== "string") return;
    var cleaned = cleanText(message.content);
    if (cleaned !== message.content) message.content = cleaned;
  }

  fushicho.plugins.register({
    id: "clean-links",
    name: "Clean links",
    description: "Removes tracking parameters from links in messages you send.",
    version: "0.1.0",
    authors: ["Fushicho"],

    start: function (api) {
      var filter = api.metro.filters.byProps("sendMessage", "editMessage");

      api.metro.waitFor(filter, function (messages) {
        var patched = 0;
        if (typeof messages.sendMessage === "function") {
          api.patcher.before(messages, "sendMessage", function (args) {
            cleanMessage(args[1]);
          });
          patched++;
        }
        if (typeof messages.editMessage === "function") {
          api.patcher.before(messages, "editMessage", function (args) {
            cleanMessage(args[2]);
          });
          patched++;
        }
        if (patched) api.log.info("cleaning links in sent and edited messages");
        else api.log.warn("sendMessage/editMessage are not functions on this Discord version; nothing patched");
      });
    },

    stop: function () {
      // The patches and the pending wait are undone by the core.
    },
  });
})();
