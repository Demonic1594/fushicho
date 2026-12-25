typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-no-server-emojis",
  name: "No server emojis",
  description: "Leaves servers' emojis out of the suggestions while you type.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NoServerEmojis", by: ["UlyssesZhan"] },
  settings: {
    items: [{ type: "select", key: "show", title: "Suggest standard emojis", options: ["Only those", "And this server's"], default: "Only those" }],
  },
  start(api) {
    const d = api.discord;
    const MANY = 500;
    d.replace("store:EmojiStore", "searchWithoutFetchingLatest", (args, original) => {
      const o = args[0];
      if (!o || !("matchComparator" in o)) return original(args); // the emoji picker's own search
      const guildId = (o.channel || {}).guild_id;
      const here = api.settings.get("show") === "And this server's";
      const keep = (e) => !e.guildId || (here && e.guildId === guildId);
      const found = original([Object.assign({}, o, { count: MANY })].concat(args.slice(1)));
      const only = (list) => (list || []).filter(keep).slice(0, o.count || MANY);
      return Object.assign({}, found, { unlocked: only(found.unlocked), locked: only(found.locked) });
    });
  },
});
