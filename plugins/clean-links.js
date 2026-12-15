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
 * Settings (Settings > Fushicho > Plugins > Clean links): turn it off for
 * sent or edited messages, add your own parameter names, and turn the
 * per-site rules off one by one (a page, a sub page and a sub sub page).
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
  // names mean something else elsewhere. Each can be turned off in settings.
  var SITE_PARAMS = [
    { id: "youtube", name: "YouTube", hosts: ["youtube.com", "youtu.be"], params: ["si"] },
    { id: "spotify", name: "Spotify", hosts: ["open.spotify.com"], params: ["si"] },
    { id: "x", name: "X (Twitter)", hosts: ["twitter.com", "x.com"], params: ["s", "t"] },
    { id: "reddit", name: "Reddit", hosts: ["reddit.com"], params: ["share_id"] },
  ];

  // Defaults for when nothing is stored (and for cores without api.settings).
  var DEFAULTS = { cleanSent: true, cleanEdited: true, mode: "standard", extraParams: "" };

  // The settings page: Settings > Fushicho > Plugins > Clean links, with a
  // "Rules" sub page and a "Per-site rules" page inside that.
  var SETTINGS = {
    title: "Clean links",
    items: [
      { type: "section", title: "Messages" },
      { type: "switch", key: "cleanSent", title: "Messages you send", description: "Clean links before a message is sent", default: DEFAULTS.cleanSent },
      { type: "switch", key: "cleanEdited", title: "Messages you edit", description: "Clean links when you save an edit", default: DEFAULTS.cleanEdited },
      { type: "section", title: "What is removed" },
      {
        type: "page", id: "rules", title: "Rules", description: "Which link parameters are removed",
        items: [
          {
            type: "select", key: "mode", title: "Mode", default: DEFAULTS.mode,
            options: [
              { label: "Standard", value: "standard", description: "Common tracking parameters everywhere, plus the per-site rules" },
              { label: "Everywhere only", value: "global", description: "Skip the per-site rules" },
            ],
          },
          {
            type: "text", key: "extraParams", title: "Also remove", default: DEFAULTS.extraParams, placeholder: "ref, source",
            description: "Parameter names separated by commas, removed on every site", maxLength: 500,
          },
          {
            type: "page", id: "sites", title: "Per-site rules", description: "Parameters that only mean tracking on some sites",
            visible: function (get) { return get("mode") !== "global"; },
            items: [{ type: "info", text: "These names mean something else on other sites, so they are only removed on the site named." }]
              .concat(SITE_PARAMS.map(function (site) {
                return { type: "switch", key: "site." + site.id, title: site.name, description: "Removes " + site.params.join(", "), default: true };
              })),
          },
        ],
      },
      { type: "section", title: "Good to know" },
      { type: "info", title: "Code is left alone", text: "Links inside `code` and ```code blocks``` are never changed." },
    ],
  };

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

  // opts: { extra: [lower-case names], sites: [SITE_PARAMS entries in use] }
  function isTracking(key, host, opts) {
    var k = key.toLowerCase();
    if (GLOBAL_PARAMS.indexOf(k) !== -1 || opts.extra.indexOf(k) !== -1) return true;
    for (var i = 0; i < GLOBAL_PREFIXES.length; i++) {
      if (k.indexOf(GLOBAL_PREFIXES[i]) === 0 && k.length > GLOBAL_PREFIXES[i].length) return true;
    }
    for (var j = 0; j < opts.sites.length; j++) {
      if (opts.sites[j].params.indexOf(k) !== -1 && hostMatches(host, opts.sites[j].hosts)) return true;
    }
    return false;
  }

  // Reads a setting: through api.settings (defaults from SETTINGS) when the
  // core has it, else straight from storage.
  function setting(api, key) {
    var v;
    try {
      v = api.settings && typeof api.settings.get === "function" ? api.settings.get(key) : api.storage.get(key);
    } catch (_) {
      v = undefined;
    }
    if (v === undefined) return Object.prototype.hasOwnProperty.call(DEFAULTS, key) ? DEFAULTS[key] : true;
    return v;
  }

  function options(api) {
    var extra = String(setting(api, "extraParams") || "").split(",")
      .map(function (p) { return p.trim().toLowerCase(); })
      .filter(function (p) { return p.length > 0; });
    var sites = setting(api, "mode") === "global" ? [] : SITE_PARAMS.filter(function (site) { return setting(api, "site." + site.id) !== false; });
    return { extra: extra, sites: sites };
  }

  // Cleans one link (without trailing punctuation). Returns it unchanged
  // when nothing needs removing.
  function cleanUrl(url, opts) {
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
      if (!isTracking(key, host, opts)) kept.push(part);
    }
    if (kept.length === parts.length) return url; // nothing removed: keep it byte for byte
    return base + (kept.length ? "?" + kept.join("&") : "") + fragment;
  }

  function cleanPlain(text, opts) {
    return text.replace(URL_RE, function (match) {
      var trail = TRAILING_RE.exec(match);
      var tail = trail ? trail[0] : "";
      var link = match.slice(0, match.length - tail.length);
      return cleanUrl(link, opts) + tail;
    });
  }

  function cleanText(text, opts) {
    if (typeof text !== "string" || text.indexOf("http") === -1) return text;
    var pieces = text.split(CODE_RE);
    for (var i = 0; i < pieces.length; i += 2) pieces[i] = cleanPlain(pieces[i], opts);
    return pieces.join("");
  }

  function cleanMessage(message, api) {
    if (!message || typeof message.content !== "string" || message.content.indexOf("http") === -1) return;
    var cleaned = cleanText(message.content, options(api));
    if (cleaned !== message.content) message.content = cleaned;
  }

  fushicho.plugins.register({
    id: "clean-links",
    name: "Clean links",
    description: "Removes tracking parameters from links in messages you send.",
    version: "0.2.0",
    authors: ["Fushicho"],
    settings: SETTINGS,

    start: function (api) {
      var filter = api.metro.filters.byProps("sendMessage", "editMessage");

      api.metro.waitFor(filter, function (messages) {
        var patched = 0;
        if (typeof messages.sendMessage === "function") {
          api.patcher.before(messages, "sendMessage", function (args) {
            if (setting(api, "cleanSent") !== false) cleanMessage(args[1], api);
          });
          patched++;
        }
        if (typeof messages.editMessage === "function") {
          api.patcher.before(messages, "editMessage", function (args) {
            if (setting(api, "cleanEdited") !== false) cleanMessage(args[2], api);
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
