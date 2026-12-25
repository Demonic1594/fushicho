typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-custom-timestamps",
  name: "Custom timestamps",
  description: "Writes the time of messages in your own format, with another one for older messages.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Custom Timestamps", by: ["rini", "nvhhr", "Suffocate", "Obsidian", "adrian"] },
  settings: {
    items: [
      { type: "text", key: "today", title: "Today", default: "HH:mm", maxLength: 64 },
      { type: "text", key: "older", title: "Older", default: "DD/MM/YYYY HH:mm", maxLength: 64 },
      { type: "info", title: "Letters", description: "YYYY year, MM or MMMM month, DD day, dddd weekday, HH hour (hh with A for am and pm), mm minute, ss second. [Words] stay as they are." },
    ],
  },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => {
      if (!row.timestamp) return;
      const at = new Date(message.timestamp);
      const text = d.formatDate(at, api.settings.get(at.toDateString() === new Date().toDateString() ? "today" : "older"));
      if (text) row.timestamp = text;
    }, true);
  },
});
