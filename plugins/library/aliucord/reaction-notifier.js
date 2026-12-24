typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-reaction-notifier",
  name: "Reaction notifier",
  description: "Tells you when someone reacts to a message of yours.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "ReactionNotifier", by: ["Nyako"], differs: "For messages Discord has loaded, and as a short note you can't tap." },
  settings: {
    items: [
      { type: "switch", key: "added", title: "New reactions", default: true },
      { type: "switch", key: "removed", title: "Reactions taken back", default: false },
      { type: "switch", key: "ignoreBots", title: "Leave out bots", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const tell = (removed) => (event) => {
      const me = d.me() || {};
      const message = d.message(event.channelId, event.messageId);
      if (!message || message.author.id !== me.id || event.userId === me.id || event.channelId === d.channelId()) return;
      const user = d.user(event.userId);
      if ((user && user.bot && api.settings.get("ignoreBots")) || !api.settings.get(removed ? "removed" : "added")) return;
      const text = (message.content || "a message without text").replace(/\s+/g, " ");
      const emoji = (event.emoji || {}).name || "an emoji";
      api.ui.toast((user ? d.nameOf(user) : "Someone") + (removed ? " took back " + emoji + " from: " : " reacted with " + emoji + " to: ") + (text.length > 60 ? text.slice(0, 59) + "…" : text));
    };
    d.on("MESSAGE_REACTION_ADD", tell(false));
    d.on("MESSAGE_REACTION_REMOVE", tell(true));
  },
});
