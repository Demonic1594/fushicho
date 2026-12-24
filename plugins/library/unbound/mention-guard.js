typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-mention-guard",
  name: "Mention guard",
  description: "Asks before you send a message that pings many people.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Mention Guard", by: ["adrian"] },
  settings: {
    items: [
      { type: "switch", key: "everyone", title: "Ask for @everyone and @here", default: true },
      { type: "number", key: "people", title: "Ask from how many people", default: 5, min: 1, max: 100 },
      { type: "number", key: "roles", title: "Ask from how many roles", default: 2, min: 1, max: 100 },
    ],
  },
  start(api) {
    const d = api.discord;
    const count = (text, find) => new Set(Array.from(text.matchAll(find), (m) => m[1])).size;
    const EVERYONE = 131072; // Discord's number for "Mention Everyone"; without it, @everyone is only text
    // Anyone may in a private chat, where Discord knows no permissions.
    const mayPing = (channel) => !channel || !channel.guild_id || d.can(EVERYONE, channel);
    d.onSend((message, channelId) => {
      if (message.content.indexOf("@") === -1) return undefined;
      const text = d.outsideCode(message.content, (t) => t, () => " ");
      const people = count(text, /<@!?(\d+)>/g);
      const roles = count(text, /<@&(\d+)>/g);
      const who = [];
      if (api.settings.get("everyone") && mayPing(d.channel(channelId))) Array.from(new Set(text.match(/@(?:everyone|here)\b/g) || [])).forEach((m) => who.push(m));
      if (people >= api.settings.get("people")) who.push(people + " people");
      if (roles >= api.settings.get("roles")) who.push(roles + " roles");
      if (!who.length) return undefined;
      return d.confirm({ title: "Mention " + who.join(" and ") + "?", body: "They all get a notification.", confirm: "Send" }).then((yes) => (yes ? undefined : false));
    });
  },
});
