typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-better-plus-reacts",
  name: "Better plus reacts",
  description: "++ and an emoji reacts to the second last message, +++ to the one before, and so on.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Better Plus Reacts", by: ["Joona", "adrian"] },
  start(api) {
    const d = api.discord;
    const FORM = /^(\+{2,})\s?(?:<(a?):(\w{2,32}):(\d{15,21})>|:([\w~+-]{2,40}):|(\S{1,20}))\s*$/;
    const PLAIN = /[\w\s!-~]/; // a sign from the keyboard, so no emoji
    function emojiOf(m, channelId) {
      if (m[4]) return { id: m[4], name: m[3], animated: m[2] === "a" };
      if (m[6]) return PLAIN.test(m[6].replace(/^[\d#*]\ufe0f?\u20e3$/, "")) ? null : { id: null, name: m[6], animated: false };
      const store = d.store("EmojiStore");
      const guildId = (d.channel(channelId) || {}).guild_id;
      const hit = store && store.getDisambiguatedEmojiContext(guildId).getByName(m[5]);
      return hit ? { id: hit.id || null, name: hit.id ? hit.name : hit.surrogates || hit.optionallyDiverseSequence, animated: !!hit.animated } : null;
    }
    d.onSend((message, channelId, options) => {
      const m = FORM.exec(message.content);
      if (!m || ((options || {}).stickerIds || []).length) return undefined;
      const list = d.loaded(channelId);
      const target = list[list.length - m[1].length];
      const emoji = target && emojiOf(m, channelId);
      const reactions = emoji && emoji.name && d.props("addReaction", "removeReaction");
      if (!reactions) return undefined;
      reactions.addReaction(channelId, target.id, emoji);
      return "taken";
    });
  },
});
