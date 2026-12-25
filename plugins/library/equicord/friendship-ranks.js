typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-friendship-ranks",
  name: "Friendship ranks",
  description: "Shows a rank for how long you have been friends.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "FriendshipRanks", by: ["Samwich", "lucabeyer"], differs: "Next to the name in the chat and with /friendship, instead of a badge on the profile." },
  settings: {
    items: [{ type: "switch", key: "chat", title: "Show it in the chat", default: true }],
  },
  start(api) {
    const d = api.discord;
    const DAY = 86400000;
    const RANKS = [["Sprout", 0], ["Blooming", 30], ["Burning", 90], ["Fighter", 182.5], ["Star", 365], ["Royal", 730], ["Besties", 1826.25]];
    /** For how many days, or -1 for someone who is no friend. */
    function days(id) {
      const relations = d.store("RelationshipStore");
      const since = relations && relations.isFriend(id) ? relations.getSince(id) : null;
      const time = since ? +new Date(since) : NaN;
      return isNaN(time) ? -1 : Math.max(0, (Date.now() - time) / DAY);
    }
    const rank = (n) => RANKS.filter((r) => n >= r[1]).pop();
    d.onRow((row, message) => {
      if (!api.settings.get("chat")) return;
      const n = days(message.author.id);
      if (n >= 0) d.addTag(row, rank(n)[0], "#3ba55c");
    });
    d.addCommand({
      name: "friendship", description: "How long you and someone have been friends",
      options: [{ name: "user", description: "Who", type: "user", required: true }],
      run(args) {
        const n = days(args.user);
        const name = d.nameOf(d.user(args.user));
        if (n < 0) return { local: "You and " + name + " are not friends on Discord." };
        const own = rank(n);
        const next = RANKS[RANKS.indexOf(own) + 1];
        return { local: "You and " + name + " have the rank **" + own[0] + "**: friends for " + Math.floor(n) + (Math.floor(n) === 1 ? " day." : " days.") + (next ? "\n" + Math.ceil(next[1] - n) + " days to " + next[0] + "." : "") };
      },
    });
  },
});
