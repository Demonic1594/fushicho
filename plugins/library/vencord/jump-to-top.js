typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-jump-to-top",
  name: "Jump to top",
  description: "/top goes to the first message of the channel.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "JumpToTop", by: ["Kaerion"], differs: "A command instead of a button above the chat." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "top", description: "Go to the first message here",
      run(args, at) {
        const store = d.store("MessageStore");
        const list = store && store.getMessages(at.channelId);
        const first = list && !list.hasMoreBefore && d.loaded(at.channelId)[0];
        // A channel's ID is as old as the channel: Discord loads what comes right after it.
        d.jump(at.channelId, first ? first.id : at.channelId);
      },
    });
  },
});
