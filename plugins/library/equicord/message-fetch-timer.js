typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-message-fetch-timer",
  name: "Message fetch timer",
  description: "Shows how long a channel's messages took to load.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "MessageFetchTimer", by: ["GroupXyz"], differs: "A short note after loading and /fetchtime, instead of a number by the message box." },
  settings: {
    items: [{ type: "switch", key: "toast", title: "Tell me after each channel", default: true }],
  },
  start(api) {
    const d = api.discord;
    const times = new Map(); // by channel
    let now = null; // the channel that is loading
    d.on("CHANNEL_SELECT", (event) => { now = event.channelId ? { id: event.channelId, since: Date.now() } : null; });
    d.on("LOAD_MESSAGES_SUCCESS", (event) => {
      if (!now || event.channelId !== now.id) return;
      const ms = Date.now() - now.since;
      now = null;
      times.set(event.channelId, ms);
      if (api.settings.get("toast")) api.ui.toast("Loaded in " + ms + " ms");
    });
    d.addCommand({
      name: "fetchtime", description: "How long this channel's messages took to load",
      run: (args, at) => ({ local: times.has(at.channelId) ? "This channel's messages loaded in " + times.get(at.channelId) + " ms." : "Not measured: this channel was loaded before the plugin ran." }),
    });
  },
});
