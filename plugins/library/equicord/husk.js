typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-husk",
  name: "Husk",
  description: "Adds \"Husk\" to a message's menu: reacts with one emoji of your choice.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "Husk", by: ["nin0dev"], differs: "The menu row has the name of the emoji you set." },
  settings: {
    items: [
      { type: "switch", key: "inServer", title: "Look for it in the server first", description: "Without Nitro, only emojis of the same server work", default: true },
      { type: "text", key: "name", title: "Emoji's name", default: "husk", maxLength: 32 },
      { type: "text", key: "emoji", title: "Emoji's ID", default: "1026532993923293184", maxLength: 20 },
    ],
  },
  start(api) {
    const d = api.discord;
    d.addMessageAction({
      label: () => { const n = String(api.settings.get("name")) || "husk"; return n[0].toUpperCase() + n.slice(1); }, icon: "ReactionIcon",
      run(m) {
        const channel = d.channel(m.channel_id) || {};
        const emojis = d.store("EmojiStore");
        const reactions = d.props("addReaction", "removeReaction");
        const name = String(api.settings.get("name"));
        const own = api.settings.get("inServer") && channel.guild_id && emojis && emojis.getGuildEmoji ? (emojis.getGuildEmoji(channel.guild_id) || []).filter((e) => e.name === name)[0] : null;
        if (!reactions) return api.ui.toast("Can't react: Discord's reactions were not found");
        return reactions.addReaction(m.channel_id, m.id, { id: own ? own.id : String(api.settings.get("emoji")).trim(), name: name, animated: !!(own && own.animated) });
      },
    });
  },
});
