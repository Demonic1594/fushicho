// Removes tracking parameters from the links in messages you send or edit.
// The names are widely documented ones, kept here; nothing is downloaded.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-clear-urls",
  name: "Clear URLs",
  description: "Removes tracking from links you send.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ClearURLs", by: ["adryd", "thororen"], differs: "The original downloads the ClearURLs rule list at each start. This one has a short list of its own that you can add to, and it cleans edits too." },
  settings: {
    items: [{ type: "text", key: "more", title: "Also remove", description: "Parameter names, on every site", default: "", placeholder: "ref, source", maxLength: 500 }],
  },
  start(api) {
    const d = api.discord;
    const everywhere = "fbclid gclid gclsrc dclid gbraid wbraid msclkid yclid twclid ttclid igshid igsh mc_cid mc_eid _hsenc _hsmi mkt_tok vero_id wickedid oly_anon_id oly_enc_id".split(" ");
    // Only on these sites and their subdomains: elsewhere the same names mean something.
    const sites = [
      [/(^|\.)(youtube\.com|youtu\.be)$/, ["si", "feature", "pp"]],
      [/(^|\.)spotify\.com$/, ["si", "context", "nd"]],
      [/(^|\.)(twitter|x)\.com$/, ["s", "t", "ref_src", "ref_url"]],
      [/(^|\.)reddit\.com$/, ["share_id", "rdt", "ref", "ref_source"]],
      [/(^|\.)tiktok\.com$/, ["_t", "_r", "is_from_webapp", "sender_device"]],
      [/(^|\.)amazon\.[a-z.]{2,6}$/, ["tag", "ref", "ref_", "pf_rd_p", "pf_rd_r", "pd_rd_w", "pd_rd_r", "pd_rd_wg", "qid", "sr", "sprefix", "crid", "dib", "dib_tag", "linkCode", "ascsubtag"]],
      [/(^|\.)aliexpress\.[a-z.]{2,6}$/, ["spm", "scm", "algo_pvid", "algo_exp_id", "pdp_npi", "aff_fcid", "aff_fsk", "aff_platform", "sk", "terminal_id"]],
      [/(^|\.)ebay\.[a-z.]{2,6}$/, ["_trkparms", "_trksid", "mkcid", "mkrid", "mkevt", "campid", "toolid"]],
    ];
    function clean(url) {
      const hash = url.indexOf("#");
      const end = hash === -1 ? url.length : hash;
      const start = url.indexOf("?");
      if (start === -1 || start > end) return url;
      const host = url.slice(url.indexOf("//") + 2, start).split("/")[0].replace(/^.*@/, "").replace(/:\d+$/, "").toLowerCase();
      const names = sites.reduce((all, site) => (site[0].test(host) ? all.concat(site[1]) : all), everywhere.concat(d.ids(api.settings.get("more"))));
      const all = url.slice(start + 1, end).split("&");
      const kept = all.filter((part) => {
        const name = part.split("=")[0];
        return names.indexOf(name) === -1 && name.indexOf("utm_") !== 0;
      });
      if (kept.length === all.length) return url;
      return url.slice(0, start) + (kept.length ? "?" + kept.join("&") : "") + url.slice(end);
    }
    // Whether a sign such as ** before a link is still open there. An _ within a word is none.
    function isOpen(sign, before) {
      const parts = before.replace(/https?:\S+/g, " ").split(/(\*+|_+|~~|\|\|)/);
      let open = false;
      for (let i = 1; i < parts.length; i += 2) {
        if (parts[i] === sign && !(sign.charAt(0) === "_" && /\w$/.test(parts[i - 1]) && /^\w/.test(parts[i + 1]))) open = !open;
      }
      return open;
    }
    // What ends the sentence isn't part of the link, nor a sign that closes there. Any other sign is.
    function linkEnd(link, before) {
      let end = link.length;
      for (;;) {
        while (")]}.,;:!'\"".indexOf(link.charAt(end - 1)) !== -1) end--;
        const sign = /(?:\*+|_+|~~|\|\|)$/.exec(link.slice(Math.max(0, end - 8), end));
        if (!sign || !isOpen(sign[0], before)) return end;
        end -= sign[0].length;
      }
    }
    function cleanText(message) {
      if (message.content.indexOf("?") === -1) return;
      message.content = d.outsideCode(message.content, (text) => text.replace(/https?:\/\/[^\s<>]+/g, (link, at) => {
        const end = linkEnd(link, text.slice(0, at));
        return clean(link.slice(0, end)) + link.slice(end);
      }));
    }
    d.onSend((message) => cleanText(message));
    d.onEdit(cleanText);
  },
});
