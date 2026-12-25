typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-block-keywords",
  name: "Block keywords",
  description: "Hides messages that contain words you choose.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "BlockKeywords", by: ["catcraft", "secp192k1"], differs: "The messages are gone, without the \"blocked messages\" line. Your own always stay." },
  settings: {
    items: [
      { type: "text", key: "words", title: "Words", description: "With commas between them", default: "", multiline: true },
      { type: "switch", key: "regex", title: "They are regular expressions", default: false },
      { type: "switch", key: "caseSensitive", title: "Capitals matter", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    let made = "";
    let patterns = [];
    function wordsNow() {
      const regex = api.settings.get("regex");
      const flags = api.settings.get("caseSensitive") ? "" : "i";
      const text = String(api.settings.get("words"));
      const key = regex + flags + text;
      if (key === made) return patterns;
      made = key;
      // A comma in [a,b] or {2,3} belongs to the expression.
      const parts = regex ? text.replace(/\[[^\]]*\]|\{\d*,\d*\}/g, (s) => s.replace(/,/g, "\u0000")) : text;
      patterns = parts.split(",").map((s) => s.replace(/\u0000/g, ",").trim()).filter(Boolean).map((word) => {
        try {
          return regex ? new RegExp(word, flags) : new RegExp("(?:^|[^\\w])" + word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", flags);
        } catch (e) {
          api.log.warn(word + " isn't a valid regular expression");
          return null;
        }
      }).filter(Boolean);
      return patterns;
    }
    const has = (text) => !!text && wordsNow().some((p) => p.test(text));
    d.dropMessages((m) => m.author.id !== (d.me() || {}).id && (has(m.content) || (m.embeds || []).some((e) => has(e.rawTitle || e.title) || has(e.rawDescription || e.description))));
  },
});
