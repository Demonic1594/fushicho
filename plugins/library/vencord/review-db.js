typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-review-db",
  name: "ReviewDB",
  description: "/reviews shows what people wrote about someone, or about a server, on ReviewDB.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ReviewDB", by: ["mantikafasi", "Ven"], differs: "Reading only: writing, voting and reporting need an account there. A command instead of a part of the profile." },
  settings: {
    items: [
      { type: "info", text: "The ID of whoever you look up goes to manti.vendicated.dev, the server of ReviewDB." },
      { type: "switch", key: "blocked", title: "Leave out people I blocked", default: true },
      { type: "switch", key: "dates", title: "Show dates", default: true },
      { type: "switch", key: "warning", title: "Show the site's reminder to be kind", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const LONGEST = 1800;
    const WITHOUT_WARNING = 2;
    const SYSTEM = 3;
    d.addCommand({
      name: "reviews", description: "What people wrote about someone",
      options: [{ name: "user", description: "Who. Left out: this server", type: "user" }],
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        const id = args.user || (guild && guild.id);
        if (!id) return { local: "Say who." };
        const name = args.user ? d.nameOf(d.user(id)) : guild.name;
        const warning = api.settings.get("warning");
        return d.fetchJson("https://manti.vendicated.dev/api/reviewdb/users/" + id + "/reviews" + (warning ? "" : "?flags=" + WITHOUT_WARNING)).then((r) => {
          const relations = d.store("RelationshipStore");
          const list = (r.reviews || []).filter((x) => x.sender && !(api.settings.get("blocked") && relations && relations.isBlocked(String(x.sender.discordID))));
          const written = list.filter((x) => x.type !== SYSTEM);
          let out = "**" + name + "** \u00b7 " + (r.reviewCount === 1 ? "1 review" : (r.reviewCount || 0) + " reviews");
          if (warning) list.filter((x) => x.type === SYSTEM).forEach((x) => { out += "\n-# " + String(x.comment).replace(/\s+/g, " "); });
          written.some((x) => {
            const text = "\n**" + x.sender.username + "**" + (api.settings.get("dates") && x.timestamp ? " <t:" + x.timestamp + ":d>" : "") + "\n> " + String(x.comment).trim().split("\n").join("\n> ");
            if (out.length + text.length > LONGEST) { out += "\n\u2026"; return true; }
            out += text;
            return false;
          });
          return { local: written.length ? out : "Nobody wrote anything about " + name + " yet." };
        }, (e) => ({ local: "ReviewDB didn't answer: " + e.message }));
      },
    });
  },
});
