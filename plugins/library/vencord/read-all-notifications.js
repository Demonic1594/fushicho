// Marks channels as read the way Discord's own "Mark as read" does: one
// BULK_ACK event with every unread channel and its last message.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-read-all-notifications",
  name: "Read all notifications",
  description: "/readall marks every channel of all your servers as read.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ReadAllNotificationsButton", by: ["kemo"], differs: "A slash command instead of a button above the server list. Direct messages stay unread, as in the original." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "readall", description: "Mark everything in your servers as read",
      run() {
        const reads = d.store("ReadStateStore");
        const lists = d.store("GuildChannelStore");
        const servers = d.store("GuildStore");
        const threads = d.store("ActiveJoinedThreadsStore");
        if (!reads || !lists || !servers) return { local: "Can't do that: Discord's list of unread channels was not found." };
        const unread = [];
        const add = (channel) => {
          if (channel && reads.hasUnread(channel.id)) unread.push({ channelId: channel.id, messageId: reads.lastMessageId(channel.id), readStateType: 0 });
        };
        Object.keys(servers.getGuilds()).forEach((guildId) => {
          const list = lists.getChannels(guildId);
          (list.SELECTABLE || []).concat(list.VOCAL || []).forEach((entry) => add(entry.channel));
          const parents = threads ? threads.getActiveJoinedThreadsForGuild(guildId) : {};
          Object.keys(parents).forEach((parent) => Object.keys(parents[parent]).forEach((id) => add(parents[parent][id].channel)));
        });
        if (!unread.length) return { local: "Nothing is unread in your servers." };
        d.dispatch({ type: "BULK_ACK", context: "APP", channels: unread });
        return { local: "Marked " + unread.length + (unread.length === 1 ? " channel" : " channels") + " as read." };
      },
    });
  },
});
