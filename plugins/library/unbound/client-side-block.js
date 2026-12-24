typeof fushicho === "object" && fushicho.plugins.register((() => {
  let look = () => undefined; // goes through the open chat again; set while the plugin runs
  return {
    id: "unbound-client-side-block",
    name: "Client side block",
    description: "Hides the messages of people you pick, without blocking them on Discord.",
    version: "1.0.2",
    authors: ["Fushicho"],
    origin: { client: "unbound", plugin: "Client Side Block", by: ["adrian"], differs: "Somebody you no longer hide shows once the channel is opened again." },
    settings: {
      items: [
        { type: "text", key: "users", title: "Hidden people", description: "User IDs; Hide this person in a message's menu adds them", default: "", placeholder: "123, 456", onChange: () => look() },
        { type: "switch", key: "ignored", title: "Also people you ignore", default: true, onChange: () => look() },
        { type: "switch", key: "replies", title: "Also answers to them", default: true, onChange: () => look() },
      ],
    },
    start(api) {
      const d = api.discord;
      function isHidden(author) {
        if (!author) return false;
        const relations = d.store("RelationshipStore");
        return d.ids(api.settings.get("users")).indexOf(author.id) !== -1 || (!!relations && (relations.isBlocked(author.id) || (api.settings.get("ignored") && !!relations.isIgnored && relations.isIgnored(author.id))));
      }
      d.dropMessages((m) => isHidden(m.author) || (api.settings.get("replies") && !!m.referenced_message && isHidden(m.referenced_message.author)));
      // What the open chat has already: Discord's stored messages name the answered one, new ones bring it along.
      const REPLY = 19;
      const isGone = (m) => isHidden(m.author) || (api.settings.get("replies") && m.type === REPLY && !!m.messageReference && isHidden((d.message(m.channel_id, m.messageReference.message_id) || {}).author));
      look = () => d.loaded(d.channelId()).filter(isGone).forEach((m) => d.dispatch({ type: "MESSAGE_DELETE", id: m.id, channelId: m.channel_id }));
      const soon = () => { d.later(0, look); }; // after Discord's stores have changed
      soon();
      d.on("RELATIONSHIP_ADD", soon);
      d.on("RELATIONSHIP_UPDATE", soon);
      api.onStop(() => { look = () => undefined; });
      d.addMessageAction({
        label: "Hide this person", icon: "EyeSlashIcon", danger: true, show: (m) => m.author.id !== (d.me() || {}).id,
        run(m) {
          const id = m.author.id;
          return d.confirm({ title: "Hide " + d.nameOf(m.author) + "?", body: "You won't see their messages any more. They aren't told. To see them again, take the ID " + id + " out of this plugin's settings.", confirm: "Hide", danger: true }).then((yes) => {
            if (!yes) return;
            api.settings.set("users", d.ids(api.settings.get("users")).concat(id).join(", "));
            look();
          });
        },
      });
    },
  };
})());
