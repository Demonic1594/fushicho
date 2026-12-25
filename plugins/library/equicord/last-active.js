typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-last-active",
  name: "Last active",
  description: "Jumps to the last message someone wrote in a channel.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "LastActive", by: ["Crxa"], differs: "In a message's menu, and /lastmessage for yours or anyone's." },
  start(api) {
    const d = api.discord;
    function find(channelId, userId) {
      const channel = d.channel(channelId) || {};
      const query = { author_id: userId, sort_by: "timestamp", sort_order: "desc", include_nsfw: true };
      if (channel.guild_id) query.channel_id = channelId;
      return d.http().get({ url: (channel.guild_id ? "/guilds/" + channel.guild_id : "/channels/" + channelId) + "/messages/search", query: query }).then((r) => {
        const hit = [].concat.apply([], (r.body && r.body.messages) || []).filter((m) => m.author && m.author.id === userId)[0];
        if (hit) d.jump(channelId, hit.id);
        else api.ui.toast(r.status === 202 ? "Discord is still reading this chat. Try again in a moment." : "Couldn't find a message of " + (userId === d.me().id ? "yours" : "theirs") + " here");
      }, () => api.ui.toast("Couldn't find it: Discord didn't answer. Try again."));
    }
    d.addMessageAction({ label: "Jump to their last message", icon: "ClockIcon", show: (m) => !!(m.author && !m.webhookId), run: (m) => find(m.channel_id, m.author.id) });
    d.addCommand({
      name: "lastmessage", description: "Jump to the last message you or someone else wrote here",
      options: [{ name: "user", description: "You, if left out", type: "user" }],
      run(args, at) { find(at.channelId, args.user || d.me().id); },
    });
  },
});
