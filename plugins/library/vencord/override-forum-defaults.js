typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-override-forum-defaults",
  name: "Override forum defaults",
  description: "Your own order and look for all forums. You can still choose another in a single forum.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "OverrideForumDefaults", by: ["Inbestigator"], differs: "Not for media channels, which always are a gallery." },
  settings: {
    items: [
      { type: "select", key: "layout", title: "Look", options: [{ label: "List", value: 1 }, { label: "Gallery", value: 2 }], default: 1 },
      { type: "select", key: "order", title: "Order", options: [{ label: "Recently active", value: 0 }, { label: "Date posted", value: 1 }], default: 0 },
    ],
  },
  start(api) {
    const MEDIA = 16;
    api.metro.waitFor(api.metro.filters.byProps("createChannelRecordFromServer", "ChannelRecordBase"), (records) => {
      const proto = records.ChannelRecordBase.prototype;
      api.patcher.instead(proto, "getDefaultLayout", function (args, original) { return this && this.type === MEDIA ? original(args) : api.settings.get("layout"); });
      api.patcher.instead(proto, "getDefaultSortOrder", () => api.settings.get("order"));
    });
  },
});
