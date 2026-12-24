typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-show-me-your-name",
  name: "Show me your name",
  description: "Shows people's usernames next to their nicknames in the chat.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ShowMeYourName", by: ["Rini", "TheKodeToad", "rae"] },
  settings: {
    items: [
      { type: "select", key: "mode", title: "Show", default: "user-nick", options: [
        { label: "Username (nickname)", value: "user-nick" }, { label: "Nickname (username)", value: "nick-user" },
        { label: "Username only", value: "user" }, { label: "Nickname only", value: "nick" },
      ] },
      { type: "select", key: "friendNames", title: "Names you gave your friends", default: "dms", options: [
        { label: "Only in direct messages", value: "dms" }, { label: "Before server nicknames", value: "always" }, { label: "Where there is no server nickname", value: "fallback" },
      ] },
      { type: "switch", key: "displayNames", title: "Display names instead of usernames", default: false },
      { type: "switch", key: "inReplies", title: "Also above replies", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    function nameFor(user, shown, channelId) {
      const get = api.settings.get;
      const channel = d.channel(channelId);
      const relations = d.store("RelationshipStore");
      const friend = relations && relations.getNickname && relations.getNickname(user.id);
      const inDms = !channel || !channel.guild_id;
      const order = get("friendNames");
      let nick = shown;
      if (friend && (order === "always" || (order === "dms" && inDms) || (order === "fallback" && shown === d.nameOf(user)))) nick = friend;
      const name = get("displayNames") ? d.nameOf(user) : user.username;
      const mode = get("mode");
      if (mode === "user" || !nick) return name;
      if (mode === "nick" || nick.toLowerCase() === name.toLowerCase()) return nick;
      return mode === "nick-user" ? nick + " (" + name + ")" : name + " (" + nick + ")";
    }
    d.onRow((row, message) => {
      if (row.username) row.username = nameFor(message.author, row.username, message.channel_id);
      const answered = api.settings.get("inReplies") && row.referencedMessage && row.referencedMessage.message;
      const user = answered && answered.authorId && d.user(answered.authorId);
      if (user) answered.username = nameFor(user, answered.username, message.channel_id);
    }, true); // first: other plugins add to the name
  },
});
