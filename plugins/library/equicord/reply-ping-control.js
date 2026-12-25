typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-reply-ping-control",
  name: "Reply ping control",
  description: "Answers to your messages never ping you, always do, or only those of people you pick.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "ReplyPingControl", by: ["ant0n", "MrDiamond", "keircn"], differs: "Can also leave it to the sender. An answer that names you in its text still counts. Notifications while Discord is closed come from its servers." },
  settings: {
    items: [
      { type: "select", key: "mode", title: "Answers to me ping", options: ["Never", "Always", "As they send it"], default: "Never" },
      { type: "text", key: "always", title: "Always from these people", description: "User IDs with commas between them", default: "" },
      { type: "text", key: "never", title: "Never from these people", description: "User IDs with commas between them", default: "" },
    ],
  },
  start(api) {
    const d = api.discord;
    d.intercept(["MESSAGE_CREATE"], (event) => {
      const m = event.message;
      const me = d.me();
      const ref = m && m.type === 19 && m.message_reference;
      if (!ref || !me || !m.author || m.author.id === me.id) return;
      const answered = m.referenced_message || d.message(ref.channel_id, ref.message_id);
      if (!answered || !answered.author || answered.author.id !== me.id) return;
      const from = (key) => d.ids(api.settings.get(key)).indexOf(m.author.id) !== -1;
      const mode = from("never") ? "Never" : from("always") ? "Always" : api.settings.get("mode");
      const mentions = m.mentions || [];
      const pings = mentions.some((u) => u.id === me.id);
      const named = new RegExp("<@!?" + me.id + ">").test(m.content || "");
      if (mode === "Always" && !pings) event.message = Object.assign({}, m, { mentions: mentions.concat({ id: me.id, username: me.username, global_name: me.globalName, avatar: me.avatar, discriminator: me.discriminator || "0" }) });
      else if (mode === "Never" && pings && !named) event.message = Object.assign({}, m, { mentions: mentions.filter((u) => u.id !== me.id) });
    });
  },
});
