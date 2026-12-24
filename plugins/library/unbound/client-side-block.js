typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-client-side-block",
  name: "Client side block",
  description: "Hides the messages of people you pick, without blocking them on Discord.",
  version: "1.0.2",
  api: 2,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Client Side Block", by: ["adrian"] },
  settings: {
    items: [
      { type: "text", key: "users", title: "Hidden people", description: "User IDs; Hide this person in a message's menu adds them", default: "", placeholder: "123, 456" },
      { type: "switch", key: "ignored", title: "Also people you ignore", default: true },
      { type: "switch", key: "replies", title: "Also answers to them", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    function isHidden(author) {
      if (!author) return false;
      const relations = d.store("RelationshipStore");
      return d.ids(api.settings.get("users")).indexOf(author.id) !== -1 || (!!relations && (relations.isBlocked(author.id) || (api.settings.get("ignored") && !!relations.isIgnored && relations.isIgnored(author.id))));
    }
    const again = d.dropMessages((m) => isHidden(m.author) || (api.settings.get("replies") && !!m.referenced_message && isHidden(m.referenced_message.author)));
    d.on("RELATIONSHIP_ADD", again);
    d.on("RELATIONSHIP_UPDATE", again);
    d.on("RELATIONSHIP_REMOVE", again);
    d.addMessageAction({
      label: "Hide this person", icon: "EyeSlashIcon", danger: true, show: (m) => m.author.id !== (d.me() || {}).id,
      run(m) {
        const id = m.author.id;
        return d.confirm({ title: "Hide " + d.nameOf(m.author) + "?", body: "You won't see their messages any more. They aren't told. To see them again, take the ID " + id + " out of this plugin's settings.", confirm: "Hide", danger: true }).then((yes) => {
          if (!yes) return;
          api.settings.set("users", d.ids(api.settings.get("users")).concat(id).join(", "));
        });
      },
    });
  },
});
