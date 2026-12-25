typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-role-color-everywhere",
  name: "Role color everywhere",
  description: "Shows people's role colours on mentions, and on their messages if you like.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "RoleColorEverywhere", by: ["KingFish", "lewisakura", "AutumnVN", "Kyuuhachi", "jamesbt365"], differs: "In the chat; not in lists of members, voice channels, reactions and polls." },
  settings: {
    items: [
      { type: "switch", key: "mentions", title: "On mentions", default: true },
      { type: "switch", key: "messages", title: "On the text of messages", default: false },
      { type: "number", key: "strength", title: "How strong on messages", description: "Percent", min: 10, max: 100, step: 10, default: 30, visible: (get) => get("messages") },
    ],
  },
  start(api) {
    const d = api.discord;
    const DEEPEST = 6;
    const colorOf = (guildId, id) => (id && (d.member(guildId, id) || {}).colorString) || null;
    function mix(hex) {
      const theme = d.store("ThemeStore");
      const text = theme && theme.theme === "light" ? [49, 51, 56] : [219, 222, 225];
      const part = api.settings.get("strength") / 100;
      const n = parseInt(hex.slice(1), 16);
      const one = (value, i) => ("0" + Math.round(value * part + text[i] * (1 - part)).toString(16)).slice(-2);
      return "#" + one(n >> 16, 0) + one((n >> 8) & 255, 1) + one(n & 255, 2);
    }
    // Copies: the parts of a text are Discord's own.
    function painted(nodes, guildId, depth) {
      if (!Array.isArray(nodes) || depth > DEEPEST) return nodes;
      return nodes.map((n) => {
        if (!n || typeof n !== "object") return n;
        if (n.type !== "mention") return Array.isArray(n.content) ? Object.assign({}, n, { content: painted(n.content, guildId, depth + 1) }) : n;
        const color = colorOf(guildId, n.userId);
        return color ? Object.assign({}, n, { roleColor: d.color(color) }) : n;
      });
    }
    d.onRow((row, message) => {
      const guildId = (d.channel(message.channel_id) || {}).guild_id;
      if (!guildId) return;
      if (api.settings.get("mentions")) row.content = painted(row.content, guildId, 0);
      const own = api.settings.get("messages") && colorOf(guildId, message.author.id);
      if (own) row.textColor = d.color(mix(own));
    });
  },
});
