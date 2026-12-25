typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-new-member-sprout",
  name: "New member sprout",
  description: "Shows 🌱 next to people who joined the server in the last week.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "New Member Sprout", by: ["adrian"], differs: "The sprout is an emoji. A tap on it doesn't explain it." },
  settings: { items: [{ type: "switch", key: "over", title: "In place of role icons", description: "Discord has room for one of them", default: false }] },
  start(api) {
    const d = api.discord;
    const WEEK_MS = 7 * 86400000;
    const CAME_BACK = 1; // a member's flag
    d.onRow((row, message) => {
      const author = message.author;
      const guildId = (d.channel(message.channel_id) || {}).guild_id;
      if (!row.username || !guildId || !author || author.bot || (row.roleIcon && !api.settings.get("over"))) return;
      const member = d.member(guildId, author.id);
      const age = member && member.joinedAt ? Date.now() - new Date(member.joinedAt) : -1;
      if (!(age >= 0 && age <= WEEK_MS) || (member.flags & CAME_BACK) || Date.now() - d.idTime(guildId) < WEEK_MS) return; // everybody is new in a new server
      row.roleIcon = { name: "New here", size: 18, unicodeEmoji: "🌱", alt: "New here" };
    });
  },
});
