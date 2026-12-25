typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-friends-since",
  name: "Friends since",
  description: "Shows the date you became friends with somebody.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Friends Since", by: ["Elvyra", "adrian"], differs: "In the menu of a friend's message and with /friends-since, in place of the profile." },
  start(api) {
    const d = api.discord;
    function since(id) {
      const relations = d.store("RelationshipStore");
      const at = relations && relations.isFriend(id) && typeof relations.getSince === "function" ? relations.getSince(id) : null;
      return at ? d.formatDate(at, "D MMM YYYY") : "";
    }
    d.addMessageAction({ label: (m) => "Friends since " + since(m.author.id), icon: "FriendsIcon", show: (m) => !!m.author && !!since(m.author.id), run: (m) => { d.copy(since(m.author.id), "Copied the date"); } });
    d.addCommand({
      name: "friends-since", description: "When you became friends", options: [{ name: "user", description: "Your friend", type: "user", required: true }],
      run(args) {
        const at = since(args.user);
        const name = d.nameOf(d.user(args.user));
        return { local: at ? "You and " + name + " are friends since " + at + "." : "You and " + name + " aren't friends, or Discord doesn't know since when." };
      },
    });
  },
});
