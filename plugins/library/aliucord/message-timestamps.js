typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-message-timestamps",
  name: "Message timestamps",
  description: "Writes the time of messages the way you want.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "MessageTimestamps", by: ["LampDelivery"], differs: "One format for all messages, without words of its own for today and yesterday." },
  settings: {
    items: [
      { type: "text", key: "format", title: "Format", default: "D MMM YYYY HH:mm", placeholder: "D MMM YYYY HH:mm", maxLength: 60 },
      { type: "info", text: "YYYY year, MM month, MMM its name, DD day, dddd weekday, HH hour (hh with AM/PM), mm minute, ss second, A AM/PM. [text] stays as it is.\n\nDD.MM.YYYY HH:mm:ss gives 05.03.2024 14:07:09." },
    ],
  },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => { // first: other plugins add to the time
      if (!row.timestamp) return; // grouped and system messages show none
      const text = d.formatDate(message.timestamp, api.settings.get("format"));
      if (text) row.timestamp = text;
    }, true);
  },
});
