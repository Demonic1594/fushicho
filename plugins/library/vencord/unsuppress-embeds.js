typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-unsuppress-embeds",
  name: "Unsuppress embeds",
  description: "Brings a message's removed embeds back, or removes them.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "UnsuppressEmbeds", by: ["rad", "HypedDomi"] },
  start(api) {
    const d = api.discord;
    const SUPPRESSED = 4; // in a message's flags
    const MANAGE_MESSAGES = 8192;
    d.addMessageAction({
      label: (m) => (m.flags & SUPPRESSED ? "Unsuppress embeds" : "Suppress embeds"), icon: "EyeIcon",
      show: (m) => ((m.flags & SUPPRESSED) || (m.embeds || []).length > 0) && (m.author.id === (d.me() || {}).id || d.can(MANAGE_MESSAGES, d.channel(m.channel_id))),
      run: (m) => d.http().patch({ url: "/channels/" + m.channel_id + "/messages/" + m.id, body: { flags: m.flags ^ SUPPRESSED } }),
    });
  },
});
