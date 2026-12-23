typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-custom-rpc",
  name: "Custom RPC",
  description: "Shows an activity you write yourself on your profile.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "CustomRPC", by: ["captain", "AutumnVN", "nin0dev", "c0nnorgg"], differs: "Without the preview of the activity in the settings." },
  settings: {
    items: [
      { type: "info", text: "Changes show up after a few seconds. Discord doesn't show your own buttons to you, but others see them." },
      { type: "text", key: "name", title: "Name", description: "Empty: nothing is shown", default: "", maxLength: 128 },
      { type: "select", key: "kind", title: "Kind", default: 0, options: [
        { label: "Playing", value: 0 }, { label: "Streaming", value: 1 }, { label: "Listening to", value: 2 }, { label: "Watching", value: 3 }, { label: "Competing in", value: 5 },
      ] },
      { type: "text", key: "streamUrl", title: "Stream link", description: "Twitch or YouTube, for Streaming", default: "", visible: (get) => get("kind") === 1 },
      { type: "text", key: "details", title: "First line", default: "", maxLength: 128 },
      { type: "text", key: "state", title: "Second line", default: "", maxLength: 128 },
      { type: "select", key: "time", title: "Time", default: "none", options: [
        { label: "None", value: "none" }, { label: "Since Discord started", value: "since" }, { label: "The time of day", value: "clock" },
      ] },
      { type: "section", title: "Pictures", description: "A link to a picture, or the name of one you uploaded for your application." },
      { type: "text", key: "appId", title: "Application ID", description: "From discord.com/developers", default: "", maxLength: 20 },
      { type: "text", key: "largeImage", title: "Large picture", default: "" },
      { type: "text", key: "largeText", title: "Its text", default: "", maxLength: 128 },
      { type: "text", key: "smallImage", title: "Small picture", default: "" },
      { type: "text", key: "smallText", title: "Its text", default: "", maxLength: 128 },
      { type: "section", title: "Buttons" },
      { type: "text", key: "buttonText", title: "First button", default: "", maxLength: 31 },
      { type: "text", key: "buttonUrl", title: "Its link", default: "", placeholder: "https://" },
      { type: "text", key: "button2Text", title: "Second button", default: "", maxLength: 31 },
      { type: "text", key: "button2Url", title: "Its link", default: "", placeholder: "https://" },
    ],
  },
  start(api) {
    const d = api.discord;
    const KEYS = ["name", "kind", "details", "state", "streamUrl", "time", "appId", "largeImage", "largeText", "smallImage", "smallText", "buttonText", "buttonUrl", "button2Text", "button2Url"];
    const since = Date.now();
    let shown = "";
    const text = (key) => String(api.settings.get(key) || "").trim();
    const send = (activity) => d.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: activity, socketId: "fushicho.custom-rpc" });

    // Discord wants a picture's asset ID, for the application's own ones and for links alike.
    function picture(name) {
      const assets = d.props("fetchAssetIds", "getAssetIds");
      if (!name || !assets) return Promise.resolve(undefined);
      return Promise.resolve(assets.fetchAssetIds(text("appId") || "0", [name])).then((ids) => ids[0] || undefined, (e) => { api.log.warn("the picture " + name + " can't be used:", String(e)); });
    }
    function build() {
      return Promise.all([picture(text("largeImage")), picture(text("smallImage"))]).then((images) => {
        const activity = { application_id: text("appId") || "0", name: text("name"), type: api.settings.get("kind"), flags: 1 };
        if (text("details")) activity.details = text("details");
        if (text("state")) activity.state = text("state");
        if (activity.type === 1 && text("streamUrl")) activity.url = text("streamUrl");
        if (api.settings.get("time") === "since") activity.timestamps = { start: since };
        if (api.settings.get("time") === "clock") activity.timestamps = { start: new Date().setHours(0, 0, 0, 0) };
        const assets = {};
        if (images[0]) { assets.large_image = images[0]; if (text("largeText")) assets.large_text = text("largeText"); }
        if (images[1]) { assets.small_image = images[1]; if (text("smallText")) assets.small_text = text("smallText"); }
        if (Object.keys(assets).length) activity.assets = assets;
        const buttons = [["buttonText", "buttonUrl"], ["button2Text", "button2Url"]].filter((b) => text(b[0]) && /^https?:\/\//i.test(text(b[1])));
        if (buttons.length) {
          activity.buttons = buttons.map((b) => text(b[0]));
          activity.metadata = { button_urls: buttons.map((b) => text(b[1])) };
        }
        return activity;
      });
    }
    function refresh(again) {
      const wanted = text("name") ? JSON.stringify(KEYS.map((k) => api.settings.get(k))) : "";
      if (wanted === shown && !again) return;
      shown = wanted;
      if (!wanted) return void send(null);
      build().then((activity) => { if (shown === wanted && !send(activity)) shown = ""; });
    }
    if (text("name")) refresh();
    d.on("CONNECTION_OPEN", () => { if (text("name")) refresh(true); });
    d.every(10000, () => refresh()); // the settings may have changed
    api.onStop(() => { if (shown) send(null); shown = ""; });
  },
});
