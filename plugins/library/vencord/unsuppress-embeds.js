typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-unsuppress-embeds",
  name: "Unsuppress embeds",
  description: "Brings a message's removed embeds back, or removes them.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "UnsuppressEmbeds", by: ["rad", "HypedDomi"], differs: "On other people's messages only where you may manage messages: Discord refuses it elsewhere." },
  start(api) {
    const d = api.discord;
    const SUPPRESSED = 4; // in a message's flags
    const MANAGE_MESSAGES = 8192;
    const hasEmbeds = (m) => (m.embeds || []).length > 0 || (m.messageSnapshots || []).some((s) => !!s && !!s.message && (s.message.embeds || []).length > 0); // forwarded
    d.addMessageAction({
      label: (m) => (m.flags & SUPPRESSED ? "Unsuppress embeds" : "Suppress embeds"), icon: "EyeIcon",
      show: (m) => ((m.flags & SUPPRESSED) || hasEmbeds(m)) && (m.author.id === (d.me() || {}).id || d.can(MANAGE_MESSAGES, d.channel(m.channel_id))),
      run: (m) => d.http().patch({ url: "/channels/" + m.channel_id + "/messages/" + m.id, body: { flags: m.flags ^ SUPPRESSED } }),
    });
  },
});
