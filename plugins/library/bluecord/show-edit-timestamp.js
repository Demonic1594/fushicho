typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-show-edit-timestamp",
  name: "Show edit timestamp",
  description: "Shows when a message was last edited.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Show Edit Timestamp", by: ["Blue"] },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => {
      const at = message.editedTimestamp;
      if (!at) return;
      const today = new Date(+at).toDateString() === new Date().toDateString();
      row.edited = "edited " + d.formatDate(at, today ? "HH:mm" : "YYYY-MM-DD HH:mm"); // the phone adds the brackets
    }, true); // first: a message logger adds "deleted" to it
  },
});
