typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-keyword-notify",
  name: "Keyword notify",
  description: "Tells you when someone writes one of your words, and keeps a list.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Keyword Notify", by: ["camila314", "x3rt", "benjas333", "adrian"], differs: "A short note and the list of /keywords, instead of an entry among your notifications. The channel you have open doesn't count." },
  settings: {
    items: [
      { type: "text", key: "keywords", title: "Words", description: "One word or phrase per line", default: "", multiline: true },
      { type: "switch", key: "whole", title: "Whole words only", default: false },
      { type: "switch", key: "exact", title: "Capital letters matter", default: false },
      { type: "switch", key: "regex", title: "They are regular expressions", default: false },
      { type: "switch", key: "ignoreBots", title: "Leave out bots", default: false },
      { type: "text", key: "ignored", title: "Leave out these", description: "IDs of people, channels and servers", default: "", placeholder: "123, 456" },
    ],
  },
  start(api) {
    const d = api.discord;
    const MOST = 50;
    // Latin, Greek, Cyrillic, Armenian, Hebrew, Arabic, Indian and Georgian letters; the languages after them put no spaces between words.
    const LETTER = "\\w\\u00c0-\\u024f\\u0386\\u0388-\\u0588\\u05d0-\\u05f2\\u0620-\\u065f\\u066e-\\u06d3\\u0900-\\u0963\\u0966-\\u0dff\\u10a0-\\u10fa\\u1e00-\\u1fff";
    let read = null;
    let patterns = [];
    // One pattern per line of the settings, made again when they change.
    function words() {
      const get = api.settings.get;
      const key = [get("keywords"), get("regex"), get("exact"), get("whole")].join("\0");
      if (key === read) return patterns;
      read = key;
      patterns = String(get("keywords")).split("\n").map((w) => w.trim()).filter(Boolean).map((word) => {
        const source = get("regex") ? word : word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        try {
          return { word: word, find: new RegExp(get("whole") ? "(?<![" + LETTER + "])(?:" + source + ")(?![" + LETTER + "])" : source, get("exact") ? "" : "i") };
        } catch (e) {
          api.log.warn("the keyword " + word + " isn't a valid regular expression");
          return null;
        }
      }).filter(Boolean);
      return patterns;
    }
    d.on("MESSAGE_CREATE", (event) => {
      const m = event.message;
      if (event.optimistic || !m || !m.author || !m.content || !words().length) return;
      const me = d.me();
      if ((me && m.author.id === me.id) || (m.author.bot && api.settings.get("ignoreBots")) || m.channel_id === d.channelId()) return;
      const channel = d.channel(m.channel_id) || {};
      const ignored = d.ids(api.settings.get("ignored"));
      if ([m.author.id, m.channel_id, channel.guild_id].some((id) => ignored.indexOf(id) !== -1)) return;
      const relations = d.store("RelationshipStore");
      if (relations && relations.isBlocked(m.author.id)) return;
      const hit = words().filter((w) => w.find.test(m.content))[0];
      if (!hit) return;
      const who = d.nameOf(m.author);
      const where = channel.guild_id ? "#" + channel.name : "a direct message";
      api.ui.toast(who + " wrote “" + hit.word + "” in " + where);
      const link = "https://discord.com/channels/" + (channel.guild_id || "@me") + "/" + m.channel_id + "/" + m.id;
      api.storage.set("hits", (api.storage.get("hits") || []).concat({ who: who, where: where, text: m.content.replace(/\s+/g, " ").slice(0, 150), link: link }).slice(-MOST));
    });
    d.addCommand({
      name: "keywords", description: "Where your words were written",
      options: [{ name: "clear", description: "Empty the list", type: "switch" }],
      run(args) {
        if (args.clear) {
          api.storage.set("hits", []);
          return { local: "The list is empty now." };
        }
        const hits = (api.storage.get("hits") || []).slice(-8).reverse();
        return { local: hits.map((h) => "**" + h.who + "** in " + h.where + ": " + h.text + "\n" + h.link).join("\n\n") || "Nobody wrote one of your words yet." };
      },
    });
  },
});
