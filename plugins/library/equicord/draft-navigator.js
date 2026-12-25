typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-draft-navigator",
  name: "Draft navigator",
  description: "/drafts lists the messages you began and didn't send, with a link to each chat.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "DraftNavigator", by: ["rot"], differs: "A command instead of a list behind a button." },
  start(api) {
    const d = api.discord;
    const MOST = 15;
    const LONGEST = 1900;
    function place(id) {
      const c = d.channel(id);
      if (!c) return "a chat you can't see any more";
      if (c.guild_id) return "<#" + id + "> in " + ((d.guild(c.guild_id) || {}).name || "a server");
      return c.name || (c.recipients || []).map((u) => d.nameOf(d.user(u))).join(", ");
    }
    d.addCommand({
      name: "drafts", description: "Messages you began and didn't send",
      options: [{ name: "search", description: "Only those with this text" }],
      run(args) {
        const store = d.store("DraftStore");
        const mine = ((store && store.getState && store.getState()) || {})[d.me().id] || {};
        const search = (args.search || "").toLowerCase();
        const all = [];
        Object.keys(mine).forEach((id) => {
          const draft = mine[id] && mine[id][0]; // 0: an ordinary message
          if (draft && String(draft.draft || "").trim()) all.push({ id: id, text: String(draft.draft), at: draft.timestamp || 0 });
        });
        const hits = all.filter((x) => !search || (x.text + " " + place(x.id)).toLowerCase().indexOf(search) !== -1).sort((a, b) => b.at - a.at);
        if (!hits.length) return { local: search ? "No draft has that text." : "You have no unsent messages." };
        let out = hits.length === 1 ? "1 unsent message" : hits.length + " unsent messages";
        hits.slice(0, MOST).some((x) => {
          const c = d.channel(x.id);
          const text = x.text.replace(/\s+/g, " ").trim();
          const line = "\n**" + place(x.id) + "**" + (c ? " https://discord.com/channels/" + (c.guild_id || "@me") + "/" + x.id : "") + "\n> " + (text.length > 150 ? text.slice(0, 150) + "\u2026" : text);
          if (out.length + line.length > LONGEST) return true;
          out += line;
          return false;
        });
        return { local: out };
      },
    });
  },
});
