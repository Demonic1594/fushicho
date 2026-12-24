typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-new-guild-settings",
  name: "New server settings",
  description: "Mutes a server when you join it, the way you set here.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NewGuildSettings", by: ["Glitch", "Nuckyz", "carince", "Mopi", "GabiRP"], differs: "A slash command for servers you are in already, instead of a row in the server's menu." },
  settings: {
    items: [
      { type: "switch", key: "mute", title: "Mute the server", default: true },
      { type: "select", key: "messages", title: "Notify about", default: 3, options: [
        { label: "What the server suggests", value: 3 }, { label: "All messages", value: 0 }, { label: "Only @mentions", value: 1 }, { label: "Nothing", value: 2 },
      ] },
      { type: "switch", key: "everyone", title: "Leave out @everyone and @here", default: true },
      { type: "switch", key: "roles", title: "Leave out mentions of roles", default: true },
      { type: "switch", key: "highlights", title: "Leave out highlights", default: true },
      { type: "switch", key: "events", title: "Leave out new events", default: true },
      { type: "switch", key: "showAll", title: "Show all channels", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const get = api.settings.get;
    const done = new Map();
    function apply(guildId) {
      const settings = d.props("updateGuildNotificationSettings");
      if (!settings) return false;
      const update = { muted: get("mute"), suppress_everyone: get("everyone"), suppress_roles: get("roles"), mute_scheduled_events: get("events"), notify_highlights: get("highlights") ? 1 : 0 };
      if (get("messages") !== 3) update.message_notifications = get("messages");
      settings.updateGuildNotificationSettings(guildId, update);
      const store = d.store("UserGuildSettingsStore");
      const channels = d.props("toggleShowAllChannels");
      if (get("showAll") && channels && store && store.isOptInEnabled && store.isOptInEnabled(guildId)) channels.toggleShowAllChannels(guildId);
      return true;
    }
    // Joining can be told in more than one way at once.
    function joined(guildId) {
      if (!guildId || Date.now() - (done.get(guildId) || 0) < 10000) return;
      done.set(guildId, Date.now());
      apply(guildId);
    }
    d.on("INVITE_ACCEPT_SUCCESS", (event) => {
      const invite = event.invite || {};
      if (invite.new_member !== false) joined((invite.guild && invite.guild.id) || invite.guild_id);
    });
    // A server where someone has to let you in first.
    d.on("GUILD_JOIN_REQUEST_UPDATE", (event) => {
      const me = d.me();
      if (event.status === "APPROVED" && me && event.request && (event.request.user_id || event.request.userId) === me.id) joined(event.guildId);
    });
    d.replace(["joinGuild", "waitForGuild"], "joinGuild", (args, original) => {
      const result = original(...args);
      if (!(args[1] && args[1].lurker)) Promise.resolve(result).then(() => joined(args[0]), () => undefined);
      return result;
    });
    d.addCommand({
      name: "serverdefaults", description: "Use your settings for new servers on this one",
      run(args, at) {
        const guild = at.channel && d.guild(at.channel.guild_id);
        if (!guild) return { local: "This isn't in a server." };
        return { local: apply(guild.id) ? guild.name + " now has your settings for new servers." : "Can't do that: Discord's notification settings were not found." };
      },
    });
  },
});
