typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-friends-exporter",
  name: "Friends exporter",
  description: "/friendsexport copies your friends list as text.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "FriendsExporter", by: ["rushii"], differs: "The list goes to the clipboard instead of a file." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "friendsexport", description: "Copy your friends list",
      run() {
        const relations = d.store("RelationshipStore");
        const ids = relations ? relations.getFriendIDs() : [];
        const names = ids.map((id) => ((d.user(id) || {}).username || "unknown") + " (" + id + ")").sort();
        if (!names.length) return { local: "Your friends list is empty." };
        d.copy(names.join("\n"));
        return { local: "Copied " + names.length + (names.length === 1 ? " friend." : " friends.") };
      },
    });
  },
});
