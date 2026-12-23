// Replies start with the ping off. Discord calls createPendingReply({ message,
// channel, shouldMention }) when the reply bar opens; its @ button still works.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-no-reply-mention",
  name: "No reply mention",
  description: "Replies don't ping the other person unless you turn the @ on.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NoReplyMention", by: ["DustyAngel47", "rae", "pylix", "outfoxxed"], differs: "There is no Shift key to turn it around; tap the @ in the reply bar." },
  settings: {
    items: [
      { type: "select", key: "listed", title: "People and roles listed below", default: "ping", options: [
        { label: "Are pinged, the others not", value: "ping" },
        { label: "Aren't pinged, the others are", value: "quiet" },
      ] },
      { type: "text", key: "users", title: "User IDs", default: "", placeholder: "123, 456" },
      { type: "text", key: "roles", title: "Role IDs", default: "", placeholder: "123, 456" },
    ],
  },
  start(api) {
    const d = api.discord;
    function isListed(message, channel) {
      if (d.ids(api.settings.get("users")).indexOf(message.author.id) !== -1) return true;
      const roles = d.ids(api.settings.get("roles"));
      const member = roles.length && channel && channel.guild_id && d.member(channel.guild_id, message.author.id);
      return !!member && member.roles.some((r) => roles.indexOf(r) !== -1);
    }
    d.onReply((reply) => {
      reply.shouldMention = isListed(reply.message, reply.channel) === (api.settings.get("listed") === "ping");
    });
  },
});
