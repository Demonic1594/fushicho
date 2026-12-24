// The rules are the ClearURLs project's own data file, downloaded at start as
// the original does; nothing of it is kept here. A rule that isn't a valid
// pattern is left out.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-clear-urls",
  name: "Clear URLs (full rules)",
  description: "Removes tracking from links you send, by the ClearURLs project's rules for hundreds of sites.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "ClearURLs", by: ["Ushie"], differs: "Links in code stay as they are, and edits are cleaned too." },
  start(api) {
    const d = api.discord;
    let rules = [];
    function pattern(source, whole) {
      if (typeof source !== "string") return null;
      try {
        return new RegExp(whole ? "^(?:" + source + ")$" : source, whole ? "i" : "gi");
      } catch (_) {
        return null;
      }
    }
    const patterns = (list, whole) => (Array.isArray(list) ? list : []).map((s) => pattern(s, whole)).filter(Boolean);
    const matches = (re, text) => { re.lastIndex = 0; return re.test(text); };
    // Without a connection at the start they are asked for again later, but not all the time.
    const AFTER_CONNECTING = 10000;
    const AFTER_SENDING = 5 * 60000;
    let loading = false;
    let asked = 0;
    function load(pause) {
      if (rules.length || loading || Date.now() - asked < pause) return;
      loading = true;
      asked = Date.now();
      d.fetchJson("https://raw.githubusercontent.com/ClearURLs/Rules/master/data.min.json", { limit: 2 * 1024 * 1024 }).then((data) => {
        if (!data || !data.providers) throw new Error("the answer has no rules in it");
        rules = Object.keys(data.providers).map((name) => {
          const p = data.providers[name] || {};
          return { url: pattern(p.urlPattern), params: patterns(p.rules, true), raw: patterns(p.rawRules), except: patterns(p.exceptions) };
        }).filter((r) => r.url);
        api.log.info(rules.length + " rule sets loaded");
      }).then(undefined, (e) => api.log.warn("the ClearURLs rules couldn't be loaded; links are sent as they are:", e.message)).then(() => { loading = false; });
    }
    load(0);
    d.on("CONNECTION_OPEN", () => load(AFTER_CONNECTING));

    function clean(url) {
      return rules.reduce((link, rule) => {
        if (!matches(rule.url, link) || rule.except.some((re) => matches(re, link))) return link;
        link = rule.raw.reduce((s, re) => s.replace(re, ""), link);
        const hash = link.indexOf("#");
        const end = hash === -1 ? link.length : hash;
        const start = link.indexOf("?");
        const base = link.slice(0, start === -1 || start > end ? end : start);
        const kept = start === -1 || start > end ? [] : link.slice(start + 1, end).split("&").filter((part) => !rule.params.some((re) => re.test(part.split("=")[0])));
        return base + (kept.length ? "?" + kept.join("&") : "") + link.slice(end);
      }, url);
    }
    // Whether a sign like ** in front of a link is still open. An _ inside a word is no sign.
    const isOpen = (mark, before) => before.replace(/https?:\S+/g, " ").split(/(\*+|_+|~~|\|\|)/)
      .filter((s, i, parts) => i % 2 && s === mark && (mark.charAt(0) !== "_" || !/\w$/.test(parts[i - 1]) || !/^\w/.test(parts[i + 1]))).length % 2 === 1;
    // Where a link ends: before punctuation and a sign that closes here. Any other sign belongs to
    // the link: tokens such as the one in YouTube's si= can end in _.
    function linkEnd(link, before) {
      let end = link.length;
      for (;;) {
        while (")]}.,;:!'\"".indexOf(link.charAt(end - 1)) !== -1) end--;
        const mark = /(?:\*+|_+|~~|\|\|)$/.exec(link.slice(0, end));
        if (!mark || !isOpen(mark[0], before)) return end;
        end = mark.index;
      }
    }
    function cleanText(message) {
      if (message.content.indexOf("http") === -1) return;
      load(AFTER_SENDING); // for the next message; this one isn't held back
      if (!rules.length) return;
      message.content = d.outsideCode(message.content, (text) => text.replace(/https?:\/\/[^\s<>]+/g, (link, at) => {
        const end = linkEnd(link, text.slice(0, at));
        return clean(link.slice(0, end)) + link.slice(end);
      }));
    }
    d.onSend((message) => cleanText(message));
    d.onEdit(cleanText);
  },
});
