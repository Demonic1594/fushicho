typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-keep-current-channel",
  name: "Keep current channel",
  description: "Opens Discord in the channel you were in last, also after switching accounts.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "KeepCurrentChannel", by: ["Nuckyz"] },
  start(api) {
    const d = api.discord;
    let last = api.storage.get("last") || "";
    let switching = false;
    let restore = true; // at the first connection, and after switching accounts
    let cancel = null;
    d.on("CHANNEL_SELECT", (event) => {
      if (switching || !event.channelId || event.channelId === last) return;
      last = event.channelId;
      if (cancel) cancel();
      cancel = d.later(2000, () => api.storage.set("last", last));
    });
    d.on("LOGOUT", (event) => { switching = restore = event.isSwitchingAccount === true; });
    d.on("CONNECTION_OPEN", () => {
      if (!restore) return;
      restore = switching = false;
      d.later(500, () => { if (last && last !== d.channelId()) d.openChannel(last); });
    });
  },
});
