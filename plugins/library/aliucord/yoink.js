typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-yoink",
  name: "Yoink",
  description: "/yoink copies the loaded messages of a channel as a table.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Yoink", by: ["RazerTexz"], differs: "A slash command that copies, instead of a row in the channel's menu that writes a file." },
  start(api) {
    const d = api.discord;
    const pad = (n) => (n < 10 ? "0" : "") + n;
    const utc = (date) => { const t = new Date(+date); return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate()) + " " + pad(t.getUTCHours()) + ":" + pad(t.getUTCMinutes()) + ":" + pad(t.getUTCSeconds()); };
    d.addCommand({
      name: "yoink", description: "Copy the messages loaded here",
      run(args, at) {
        const guildId = at.channel && at.channel.guild_id;
        const REPLY = 19; // forwards and notes about pins refer to a message too
        // A forward's text and files are in the messages it brings along.
        const forwarded = (m) => [m].concat((m.messageSnapshots || []).map((s) => s.message).filter(Boolean));
        const rows = d.loaded(at.channelId).map((m) => [
          utc(m.timestamp), m.id, (m.type === REPLY && m.messageReference && m.messageReference.message_id) || "", m.author.id,
          (guildId && (d.member(guildId, m.author.id) || {}).nick) || m.author.username,
          forwarded(m).map((p) => p.content).filter(Boolean).join("\n").replace(/\t/g, " ").replace(/\n/g, "\\n"), [].concat.apply([], forwarded(m).map((p) => p.attachments || [])).map((a) => a.url).join(";"),
        ].join("\t"));
        if (!rows.length) return { local: "There are no messages loaded here." };
        d.copy(["Time (UTC)", "Message ID", "Reply to", "Author ID", "Author", "Text", "Files"].join("\t") + "\n" + rows.join("\n"));
        return { local: "Copied " + rows.length + (rows.length === 1 ? " message" : " messages") + " as a table with tabs, one line each." };
      },
    });
  },
});
