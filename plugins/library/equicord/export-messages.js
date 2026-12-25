typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-export-messages",
  name: "Export messages",
  description: "Adds \"Export message\" to a message's menu: shares it as text, with its files and embeds.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "ExportMessages", by: ["veygax", "dat_insanity"], differs: "Opens Android's share sheet, where you can save it or send it on, instead of saving a file." },
  start(api) {
    const d = api.discord;
    d.addMessageAction({
      label: "Export message", icon: "ShareIcon",
      run(m) {
        const who = m.author ? m.author.username : "Unknown";
        let out = "[" + d.formatDate(m.timestamp, "YYYY-MM-DD HH:mm:ss") + "] " + who + ": " + (m.content || "");
        const files = m.attachments || [];
        if (files.length) out += "\n  Attachments:" + files.map((a) => "\n    - " + a.filename + " (" + a.url + ")").join("");
        const embeds = m.embeds || [];
        if (embeds.length) out += "\n  Embeds:" + embeds.map((e) => [["Title", e.rawTitle || e.title], ["Description", e.rawDescription || e.description], ["URL", e.url]].filter((x) => x[1]).map((x) => "\n    " + x[0] + ": " + x[1]).join("")).join("");
        d.share(out, "Message from " + who);
      },
    });
  },
});
