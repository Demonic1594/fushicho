typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-exact-timestamps",
  name: "Exact timestamps",
  description: "Shows the exact date and time on every message.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Exact Timestamps", by: ["Blue"] },
  settings: {
    items: [
      { type: "select", key: "format", title: "Format", default: "YYYY-MM-DD HH:mm:ss", options: [
        { label: "2024-03-05 14:07:09", value: "YYYY-MM-DD HH:mm:ss" }, { label: "05/03/2024 14:07:09", value: "DD/MM/YYYY HH:mm:ss" }, { label: "05.03.2024 14:07:09", value: "DD.MM.YYYY HH:mm:ss" },
        { label: "03/05/2024 02:07:09 PM", value: "MM/DD/YYYY hh:mm:ss A" }, { label: "Tuesday, March 5 2:07:09 PM", value: "dddd, MMMM D h:mm:ss A" },
      ] },
    ],
  },
  start(api) {
    const d = api.discord;
    // First: other plugins add to the time.
    d.onRow((row, message) => {
      // Messages grouped under the one above and system messages have no time.
      if (row.timestamp) row.timestamp = d.formatDate(message.timestamp, api.settings.get("format")) || row.timestamp;
    }, true);
  },
});
