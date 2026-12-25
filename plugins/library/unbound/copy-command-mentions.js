typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-copy-command-mentions",
  name: "Copy command mentions",
  description: "Copies a tappable mention of the slash command that an app's message answers.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Copy Command Mentions", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const SLASH = 2;
    function commandOf(m) {
      const used = m.interaction && m.interaction.type === SLASH ? m.interaction : null;
      const name = (used && used.name) || (m.interactionMetadata && m.interactionMetadata.name);
      const app = m.applicationId || (m.author && m.author.id);
      return name && app ? { name: name.trim(), app: app } : null;
    }
    function find(url, wanted) {
      const root = wanted.name.split(" ")[0]; // "tag get" is part of the command "tag"
      return d.http().get({ url: url, retries: 1 }).then((r) => ((r.body && r.body.application_commands) || []).filter((c) => c.application_id === wanted.app && c.name === root && (c.type || 1) === 1)[0], () => undefined);
    }
    d.addMessageAction({
      label: "Copy command mention", icon: "SlashIcon", show: (m) => !!commandOf(m),
      run(m) {
        const wanted = commandOf(m);
        const guildId = (d.channel(m.channel_id) || {}).guild_id;
        return find((guildId ? "/guilds/" + guildId : "/channels/" + m.channel_id) + "/application-command-index", wanted)
          .then((hit) => hit || find("/users/@me/application-command-index", wanted))
          .then((hit) => { if (hit) d.copy("</" + wanted.name + ":" + hit.id + ">", "Copied the mention"); else api.ui.toast("Did not find that command here"); });
      },
    });
  },
});
