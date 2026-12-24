typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-find-reply",
  name: "Find reply",
  description: "Jumps from a message to the first answer to it.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Find Reply", by: ["newwares", "adrian"] },
  start(api) {
    const d = api.discord;
    const REPLY = 19; // forwards and notes about pins refer to a message too
    const older = (a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1);
    // A message from Discord's servers and one it has stored name what they answer differently.
    const first = (messages, m) => messages.filter((r) => r.type === REPLY && ((r.messageReference || r.message_reference || {}).message_id === m.id)).sort(older)[0];
    d.addMessageAction({
      label: "Jump to reply", icon: "ChatIcon",
      run(m) {
        const loaded = first(d.loaded(m.channel_id), m);
        if (loaded) return d.jump(m.channel_id, loaded.id);
        return d.http().get({ url: "/channels/" + m.channel_id + "/messages", query: { after: m.id, limit: 100 } }).then((r) => {
          const found = first(r.body || [], m);
          if (found) d.jump(m.channel_id, found.id);
          else api.ui.toast("Nobody answered it in the next 100 messages");
        }, () => api.ui.toast("Couldn't look for answers. Try again."));
      },
    });
  },
});
