typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-message-transcript",
  name: "Message transcript",
  description: "Copies messages as readable text: from one to another with their menus, or a whole chat with /transcript.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Message Transcript", by: ["adrian"], differs: "You pick the two ends in the messages' menus instead of on a page of its own." },
  start(api) {
    const d = api.discord;
    function copy(messages, channel) {
      const nameOf = (user) => (channel.guild_id && (d.member(channel.guild_id, user.id) || {}).nick) || d.nameOf(user);
      const title = channel.guild_id ? "#" + channel.name : channel.name || (channel.recipients || []).map((id) => d.nameOf(d.user(id))).join(", ");
      const text = (m) => [m.content].concat((m.attachments || []).map((a) => a.url));
      const forwarded = (m) => (m.messageSnapshots || []).filter((s) => s.message).map((s) => "(forwarded) " + text(s.message).filter(Boolean).join("\n"));
      const lines = messages.map((m) => "[" + d.formatDate(m.timestamp, "YYYY-MM-DD HH:mm") + "] " + nameOf(m.author) + ": " + text(m).concat(forwarded(m)).filter(Boolean).join("\n"));
      const said = "Copied " + lines.length + (lines.length === 1 ? " message" : " messages");
      return { said: said, toast: (toast) => d.copy(title + "\n" + lines.join("\n"), toast) };
    }
    let start = null; // the message a transcript was started at
    d.addMessageAction({
      label: "Copy transcript to here", icon: "CopyIcon", show: (m) => !!start && start.channel === m.channel_id && start.id !== m.id,
      run(m) {
        const messages = d.loaded(m.channel_id);
        const ends = [start.id, m.id].map((id) => messages.map((one) => one.id).indexOf(id)).sort((a, b) => a - b);
        start = null;
        if (ends[0] === -1) return api.ui.toast("The first message isn't loaded any more. Start again closer to it.");
        const done = copy(messages.slice(ends[0], ends[1] + 1), d.channel(m.channel_id) || {});
        return done.toast(done.said);
      },
    });
    d.addMessageAction({
      label: "Start a transcript here", icon: "TextIcon",
      run(m) {
        start = { channel: m.channel_id, id: m.id };
        api.ui.toast("Now choose “Copy transcript to here” in another message's menu");
      },
    });
    d.addCommand({
      name: "transcript", description: "Copy the messages loaded here as text",
      options: [{ name: "last", description: "Only the last ones: how many", type: "number" }],
      run(args, at) {
        const channel = at.channel || {};
        let messages = d.loaded(at.channelId);
        if (args.last > 0) messages = messages.slice(-Math.floor(args.last));
        if (!messages.length) return { local: "There are no messages loaded here." };
        const done = copy(messages, channel);
        done.toast();
        return { local: done.said + "." + (messages.length === 1 ? "" : " Scroll up first to include older ones.") };
      },
    });
  },
});
