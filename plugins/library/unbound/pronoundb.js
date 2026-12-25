typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-pronoundb",
  name: "PronounDB",
  description: "Shows the pronouns people set at pronoundb.org or in their profile next to the time of their messages.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "PronounDB", by: ["Tyman", "TheKodeToad", "V", "Elvyra", "adrian", "eternal"] },
  settings: {
    items: [
      { type: "select", key: "first", title: "Show first", options: ["PronounDB", "Discord"], default: "PronounDB" },
      { type: "select", key: "style", title: "Where", options: [{ label: "After the time", value: "time" }, { label: "As a label next to the name", value: "label" }], default: "time" },
      { type: "switch", key: "capital", title: "With capital letters", description: "He/Him in place of he/him", default: false },
      { type: "switch", key: "own", title: "On your own messages too", default: true },
      { type: "info", title: "What is sent", description: "The user IDs of people whose messages you see go to pronoundb.org, up to 50 at once." },
    ],
  },
  start(api) {
    const d = api.discord;
    const AT_ONCE = 50;
    const PAUSE_MS = 2000;
    const RETRY_MS = 60000;
    const LONGEST = 12;
    const PAIRS = { he: "He/Him", she: "She/Her", they: "They/Them", it: "It/Its" };
    const SENTENCES = { any: "Any pronouns", ask: "Ask me my pronouns", avoid: "Avoid pronouns, use my name", other: "Other pronouns" };
    const known = new Map(); // user ID -> what PronounDB has, or null
    const queue = new Set();
    let busy = false;
    let quietUntil = 0; // after the site couldn't be reached
    function next() {
      busy = queue.size > 0;
      if (!busy) return;
      const ids = Array.from(queue).slice(0, AT_ONCE);
      ids.forEach((id) => { queue.delete(id); known.set(id, null); });
      d.fetchJson("https://pronoundb.org/api/v2/lookup?platform=discord&ids=" + ids.join(",")).then((all) => {
        const found = ids.filter((id) => {
          const codes = ((all[id] || {}).sets || {}).en;
          if (Array.isArray(codes) && codes.length) known.set(id, codes);
          return known.get(id);
        });
        const channelId = d.channelId();
        if (channelId && found.length) d.loaded(channelId).forEach((m) => { if (m.author && found.indexOf(m.author.id) !== -1) d.redraw(channelId, m.id); });
      }).then(undefined, (e) => {
        api.log.warn("PronounDB could not be asked:", e.message);
        quietUntil = Date.now() + RETRY_MS;
        ids.forEach((id) => known.delete(id));
      }).then(() => d.later(PAUSE_MS, next));
    }
    function look(id) {
      if (known.has(id)) return known.get(id);
      if (Date.now() < quietUntil) return null;
      queue.add(id);
      if (!busy) { busy = true; d.later(0, next); }
      return null;
    }
    const capital = (word) => word[0].toUpperCase() + word.slice(1);
    function written(codes) {
      if (!codes) return "";
      if (codes.length === 1 && SENTENCES[codes[0]]) return SENTENCES[codes[0]];
      const text = codes.length === 1 ? PAIRS[codes[0]] || codes[0] : codes.map((c) => capital(String(c))).join("/");
      return api.settings.get("capital") ? text : text.toLowerCase();
    }
    function fromProfile(m) {
      const profiles = d.store("UserProfileStore");
      if (!profiles) return "";
      const guildId = (d.channel(m.channel_id) || {}).guild_id;
      const here = guildId && typeof profiles.getGuildMemberProfile === "function" ? profiles.getGuildMemberProfile(m.author.id, guildId) : null;
      const text = (here && here.pronouns) || (profiles.getUserProfile(m.author.id) || {}).pronouns || "";
      return text.replace(/\s+/g, " ").trim();
    }
    d.on("USER_PROFILE_FETCH_SUCCESS", (event) => {
      const id = ((event.userProfile || {}).user || {}).id;
      const channelId = d.channelId();
      if (id && channelId) d.loaded(channelId).forEach((m) => { if (m.author && m.author.id === id) d.redraw(channelId, m.id); });
    });
    d.onRow((row, message) => {
      const author = message.author;
      const me = d.me();
      if (!row.timestamp || !row.username || !author || author.bot || author.system || message.webhookId || (message.type !== 0 && message.type !== 19)) return;
      if (!api.settings.get("own") && me && author.id === me.id) return;
      const theirs = written(look(author.id));
      const text = api.settings.get("first") === "Discord" ? fromProfile(message) || theirs : theirs || fromProfile(message);
      if (!text) return;
      const first = text.split(/\s[|•]\s/)[0].trim();
      const label = first.length <= LONGEST ? first : first.slice(0, LONGEST - 1).trim() + "…";
      if (api.settings.get("style") === "label") d.addTag(row, label, "#4e5058");
      else row.timestamp += " • " + label;
      if (row.timestampAccessibilityLabel) row.timestampAccessibilityLabel += " • " + text;
    });
  },
});
