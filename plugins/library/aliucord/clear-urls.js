// The rules are the ClearURLs project's own data file, downloaded at start as
// the original does; nothing of it is kept here. A rule that isn't a valid
// pattern is left out.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-clear-urls",
  name: "Clear URLs (full rules)",
  description: "Removes tracking from links you send, by the ClearURLs project's rules for hundreds of sites.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "ClearURLs", by: ["Ushie"], differs: "Links in code stay as they are, and edits are cleaned too." },
  start(api) {
    const d = api.discord;
    let rules = [];
    function pattern(source, whole) {
      try {
        return new RegExp(whole ? "^(?:" + source + ")$" : source, whole ? "i" : "gi");
      } catch (_) {
        return null;
      }
    }
    const patterns = (list, whole) => (list || []).map((s) => pattern(s, whole)).filter(Boolean);
    const matches = (re, text) => { re.lastIndex = 0; return re.test(text); };
    d.fetchJson("https://raw.githubusercontent.com/ClearURLs/Rules/master/data.min.json", { limit: 2 * 1024 * 1024 }).then((data) => {
      rules = Object.keys(data.providers).map((name) => {
        const p = data.providers[name];
        return { url: pattern(p.urlPattern), params: patterns(p.rules, true), raw: patterns(p.rawRules), except: patterns(p.exceptions) };
      }).filter((r) => r.url);
      api.log.info(rules.length + " rule sets loaded");
    }, (e) => api.log.warn("the ClearURLs rules couldn't be loaded; links are sent as they are:", e.message));

    function clean(url) {
      return rules.reduce((link, rule) => {
        if (!matches(rule.url, link) || rule.except.some((re) => matches(re, link))) return link;
        const hash = link.indexOf("#");
        const end = hash === -1 ? link.length : hash;
        const start = link.indexOf("?");
        let base = link.slice(0, start === -1 || start > end ? end : start);
        const kept = start === -1 || start > end ? [] : link.slice(start + 1, end).split("&").filter((part) => !rule.params.some((re) => re.test(part.split("=")[0])));
        base = rule.raw.reduce((s, re) => s.replace(re, ""), base);
        return base + (kept.length ? "?" + kept.join("&") : "") + link.slice(end);
      }, url);
    }
    function cleanText(message) {
      if (!rules.length || message.content.indexOf("http") === -1) return;
      message.content = d.outsideCode(message.content, (text) => text.replace(/https?:\/\/[^\s<>]+/g, (link) => {
        let end = link.length;
        while (")]}.,;:!'\"*_~|".indexOf(link.charAt(end - 1)) !== -1) end--;
        return clean(link.slice(0, end)) + link.slice(end);
      }));
    }
    d.onSend((message) => cleanText(message));
    d.onEdit(cleanText);
  },
});
