typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-message-notifier",
  name: "Message notifier",
  description: "Tells you when people you choose write somewhere else.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "MessageNotifier", by: ["cassie", "mochienya"], differs: "A short note at the bottom of the screen that shows the start of the message; tapping it does nothing. You choose people in a message's menu." },
  settings: {
    items: [{ type: "text", key: "users", title: "People", description: "User IDs with commas between them; a message's menu adds and removes them", default: "" }],
  },
  start(api) {
    const d = api.discord;
    const chosen = (id) => d.ids(api.settings.get("users")).indexOf(id) !== -1;
    d.on("MESSAGE_CREATE", (event) => {
      const m = event.message;
      if (event.optimistic || !m || !m.author || (m.type !== 0 && m.type !== 19) || m.channel_id === d.channelId() || !chosen(m.author.id)) return;
      const relations = d.store("RelationshipStore");
      const name = (relations && relations.getNickname && relations.getNickname(m.author.id)) || d.nameOf(d.user(m.author.id) || m.author);
      const channel = d.channel(m.channel_id) || {};
      const guild = channel.guild_id && d.guild(channel.guild_id);
      const place = guild ? " in " + guild.name + " #" + channel.name : channel.type === 1 ? " to you" : channel.name ? " in " + channel.name : "";
      const text = String(m.content || "").replace(/\s+/g, " ");
      api.ui.toast(name + " wrote" + place + (text ? ": " + (text.length > 100 ? text.slice(0, 100) + "\u2026" : text) : ""));
    });
    d.addMessageAction({
      label: (m) => (chosen(m.author.id) ? "Stop telling me when they write" : "Tell me when they write"), icon: "BellIcon",
      show: (m) => m.author && m.author.id !== (d.me() || {}).id && !m.webhookId,
      run(m) {
        const list = d.ids(api.settings.get("users"));
        const on = !chosen(m.author.id);
        api.settings.set("users", (on ? list.concat(m.author.id) : list.filter((id) => id !== m.author.id)).join(", "));
        api.ui.toast(on ? "You will be told when " + d.nameOf(m.author) + " writes in another chat" : "You won't be told any more");
      },
    });
  },
});
