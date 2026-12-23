typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-no-blocked-messages",
  name: "No blocked messages",
  description: "Messages of people you blocked are gone, without the \"blocked messages\" line.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NoBlockedMessages", by: ["rushii", "Samu", "jamesbt365"], differs: "The messages are left out as they load. After you unblock someone, theirs come back when the channel is loaded again." },
  settings: {
    items: [
      { type: "switch", key: "ignored", title: "Also people you ignore", default: true },
      { type: "switch", key: "replies", title: "Also replies to them", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    function isHidden(author) {
      const relations = author && d.store("RelationshipStore");
      return !!relations && (relations.isBlocked(author.id) || (api.settings.get("ignored") && typeof relations.isIgnored === "function" && relations.isIgnored(author.id)));
    }
    d.dropMessages((message) => {
      if (isHidden(message.author)) return true;
      const answered = message.referenced_message;
      return !!answered && api.settings.get("replies") && isHidden(answered.author);
    });
  },
});
