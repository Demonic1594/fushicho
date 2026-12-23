typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-delete-embeds",
  name: "Delete embeds",
  description: "Removes the embeds of a message, or the files of your own.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "DeleteEmbeds", by: ["Cloudburst"], differs: "It asks before it deletes files." },
  start(api) {
    const d = api.discord;
    const MANAGE_MESSAGES = 8192;
    const mine = (m) => m.author.id === (d.me() || {}).id;
    const change = (m, body) => d.http().patch({ url: "/channels/" + m.channel_id + "/messages/" + m.id, body: body });
    d.addMessageAction({
      label: "Delete embeds", icon: "TrashIcon", danger: true,
      show: (m) => (m.embeds || []).length > 0 && (mine(m) || d.can(MANAGE_MESSAGES, d.channel(m.channel_id))),
      run: (m) => change(m, { flags: m.flags | 4 }),
    });
    d.addMessageAction({
      label: "Delete attachments", icon: "TrashIcon", danger: true,
      show: (m) => (m.attachments || []).length > 0 && !!m.content && mine(m), // a message has to keep something
      run: (m) => d.confirm({ title: "Delete the files of this message?", body: "They are gone for everyone, and can't be brought back.", confirm: "Delete", danger: true }).then((yes) => (yes ? change(m, { attachments: [] }) : undefined)),
    });
  },
});
