typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-follow-up-inbox",
  name: "Follow-up inbox",
  description: "Remembers messages you want to answer later. /follow-ups lists them, answering takes them off.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Follow-Up Inbox", by: ["adrian"], differs: "The list is a message only you see, with links to the messages." },
  settings: { items: [{ type: "switch", key: "onReply", title: "Done when I reply", default: true }] },
  start(api) {
    const d = api.discord;
    const MOST = 200;
    const SNIPPET = 120;
    const all = () => api.storage.get("list") || [];
    const without = (id) => all().filter((e) => e.id !== id);
    const listed = (id) => all().some((e) => e.id === id);
    function snippet(m) {
      const text = String(m.content || "").replace(/\s+/g, " ").trim();
      return text.length > SNIPPET ? text.slice(0, SNIPPET - 1) + "…" : text || ((m.attachments || []).length ? "(a file)" : "(no text)");
    }
    d.addMessageAction({
      label: (m) => (listed(m.id) ? "Done, nothing to answer" : "Answer later"), icon: "ChatDotsIcon",
      run(m) {
        const was = listed(m.id);
        const rest = without(m.id);
        api.storage.set("list", was ? rest : [{ id: m.id, channel: m.channel_id, guild: (d.channel(m.channel_id) || {}).guild_id || null, who: d.nameOf(m.author), text: snippet(m), at: Date.now() }].concat(rest).slice(0, MOST));
        api.ui.toast(was ? "Taken off your follow-ups" : "Added to your follow-ups");
      },
    });
    d.on("MESSAGE_CREATE", (event) => {
      const m = event.message;
      const me = d.me();
      const answered = m && m.message_reference && m.message_reference.message_id;
      if (answered && !event.optimistic && me && m.author && m.author.id === me.id && api.settings.get("onReply") && listed(answered)) api.storage.set("list", without(answered));
    });
    d.addCommand({
      name: "follow-ups", description: "Messages you want to answer",
      options: [{ name: "clear", description: "Take all of them off", type: "switch" }],
      run(args) {
        if (args.clear) api.storage.set("list", []);
        const list = all();
        if (!list.length) return { local: "Nothing to answer. Hold a message and choose Answer later." };
        const lines = [];
        let left = 1900;
        list.forEach((e) => {
          const channel = d.channel(e.channel);
          const line = "**" + e.who + "**" + (channel && channel.name ? " in #" + channel.name : "") + ", " + d.formatDate(e.at, "D MMM") + ": " + e.text.replace(/[*_`~|<>]/g, "\\$&") + "\nhttps://discord.com/channels/" + (e.guild || "@me") + "/" + e.channel + "/" + e.id;
          left -= line.length;
          if (left > 0) lines.push(line);
        });
        return { local: lines.join("\n") + (lines.length < list.length ? "\nand " + (list.length - lines.length) + " more" : "") };
      },
    });
  },
});
