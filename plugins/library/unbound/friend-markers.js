typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-friend-markers",
  name: "Friend markers",
  description: "Marks messages of your friends with a small label next to their name.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Friend Markers", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    ["RELATIONSHIP_ADD", "RELATIONSHIP_REMOVE"].forEach((type) => d.on(type, () => d.redrawChat()));
    d.onRow((row, message) => {
      const relations = d.store("RelationshipStore");
      if (row.username && relations && relations.isFriend(message.author.id)) d.addTag(row, "Friend");
    });
  },
});
