typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-normalize-names",
  name: "Normalize names",
  description: "Shows names written in fancy letters with ordinary ones.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "NormalizeNames", by: ["rushii"], differs: "In the chat; the member list and profiles keep the fancy letters." },
  settings: {
    items: [
      { type: "switch", key: "accents", title: "Take accents off too", description: "José becomes Jose", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const cache = new Map();
    function normalize(name) {
      const accents = api.settings.get("accents");
      const key = (accents ? "1" : "0") + name;
      if (cache.has(key)) return cache.get(key);
      // Three or more marks on one letter, or the lines through letters, are decoration, not spelling.
      let out = name.normalize("NFKC").replace(/[\u0334-\u0338\u0489]/g, "").replace(/([\u0300-\u036f]{2})[\u0300-\u036f]+/g, "").replace(/[\u0321\u0322\u0327\u0328](?=[\u0300-\u036f]|$)|[\u0321\u0322]/g, "");
      if (accents) out = out.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
      if (!out.replace(/[\s\u200b-\u200f\u2060-\u206f\ufeff]/g, "")) out = name;
      if (cache.size > 2000) cache.clear();
      cache.set(key, out);
      return out;
    }
    d.onRow((row) => {
      if (typeof row.username === "string") row.username = normalize(row.username);
      const answered = row.referencedMessage && row.referencedMessage.message;
      if (answered && typeof answered.username === "string") answered.username = normalize(answered.username);
    });
  },
});
