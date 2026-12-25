typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-silence-users",
  name: "Silence users",
  description: "Mentions by people you choose no longer count: no ping, no red number.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "SilenceUsers", by: ["dka"], differs: "Works while Discord is open. Notifications that Android shows while it's closed come from Discord's servers." },
  settings: {
    items: [{ type: "text", key: "users", title: "People", description: "User IDs with commas between them; a message's menu adds and removes them", default: "" }],
  },
  start(api) {
    const d = api.discord;
    const silenced = (author) => !!author && d.ids(api.settings.get("users")).indexOf(String(author.id)) !== -1;
    d.intercept(["MESSAGE_CREATE", "MESSAGE_UPDATE", "NOTIFICATION_CREATE"], (event) => {
      const m = event.message || (event.notification && event.notification.message);
      if (!m || !silenced(m.author)) return undefined;
      if (event.type === "NOTIFICATION_CREATE") return false;
      event.message = Object.assign({}, m, { mention_everyone: false, mention_roles: [], mentions: [] });
      return undefined;
    });
    d.addMessageAction({
      label: (m) => (silenced(m.author) ? "Let them ping me again" : "Silence their mentions"), icon: "BellSlashIcon",
      show: (m) => m.author && m.author.id !== (d.me() || {}).id,
      run(m) {
        const list = d.ids(api.settings.get("users"));
        const off = silenced(m.author);
        api.settings.set("users", (off ? list.filter((id) => id !== m.author.id) : list.concat(m.author.id)).join(", "));
        api.ui.toast(off ? d.nameOf(m.author) + " can ping you again" : "Mentions by " + d.nameOf(m.author) + " no longer count");
      },
    });
  },
});
