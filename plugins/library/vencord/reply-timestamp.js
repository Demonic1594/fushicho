typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-reply-timestamp",
  name: "Reply timestamp",
  description: "Shows when the message above a reply was sent.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ReplyTimestamp", by: ["Kyuuhachi"] },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => {
      const answered = row.referencedMessage && row.referencedMessage.message;
      const reference = message.messageReference;
      if (!answered || !reference || !reference.message_id || !answered.username) return;
      const at = d.idTime(reference.message_id); // a message's ID holds its time
      const today = new Date(at).toDateString() === new Date().toDateString();
      answered.username += " · " + d.formatDate(at, today ? "HH:mm" : "D MMM YYYY HH:mm");
    });
  },
});
