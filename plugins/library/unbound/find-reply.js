typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-find-reply",
  name: "Find reply",
  description: "Jumps from a message to the first answer to it.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Find Reply", by: ["newwares", "adrian"] },
  start(api) {
    const d = api.discord;
    const REPLY = 19; // forwards and notes about pins refer to a message too
    const older = (a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1);
    const reply = (m) => d.loaded(m.channel_id).filter((r) => r.type === REPLY && r.messageReference && r.messageReference.message_id === m.id).sort(older)[0];
    d.addMessageAction({ label: "Jump to reply", icon: "ChatIcon", show: (m) => !!reply(m), run(m) { d.jump(m.channel_id, reply(m).id); } });
  },
});
