typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-message-transcript",
  name: "Message transcript",
  description: "/transcript copies the messages of a chat as readable text.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Message Transcript", by: ["adrian"], differs: "A slash command instead of a button, and it copies the text instead of saving a file." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "transcript", description: "Copy the messages loaded here as text",
      options: [{ name: "last", description: "Only the last ones: how many", type: "number" }],
      run(args, at) {
        const channel = at.channel || {};
        let messages = d.loaded(at.channelId);
        if (args.last > 0) messages = messages.slice(-Math.floor(args.last));
        if (!messages.length) return { local: "There are no messages loaded here." };
        const nameOf = (user) => (channel.guild_id && (d.member(channel.guild_id, user.id) || {}).nick) || d.nameOf(user);
        const title = channel.guild_id ? "#" + channel.name : channel.name || (channel.recipients || []).map((id) => d.nameOf(d.user(id))).join(", ");
        const text = (m) => [m.content].concat((m.attachments || []).map((a) => a.url));
        const forwarded = (m) => (m.messageSnapshots || []).filter((s) => s.message).map((s) => "(forwarded) " + text(s.message).filter(Boolean).join("\n"));
        const lines = messages.map((m) => "[" + d.formatDate(m.timestamp, "YYYY-MM-DD HH:mm") + "] " + nameOf(m.author) + ": " + text(m).concat(forwarded(m)).filter(Boolean).join("\n"));
        d.copy(title + "\n" + lines.join("\n"));
        return { local: "Copied " + lines.length + (lines.length === 1 ? " message." : " messages. Scroll up first to include older ones.") };
      },
    });
  },
});
