typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-platform-indicators",
  name: "Platform indicators",
  description: "Shows next to names in the chat whether people are on a computer, a phone or the web.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "PlatformIndicators", by: ["kemo", "TheSun", "Nuckyz", "Ven"], differs: "In the chat only, as it was when the message was drawn." },
  start(api) {
    const d = api.discord;
    const SIGNS = [["desktop", "\u{1F5A5}\uFE0F"], ["web", "\u{1F310}"], ["mobile", "\u{1F4F1}"], ["embedded", "\u{1F3AE}"], ["vr", "\u{1F97D}"]];
    d.onRow((row, message) => {
      const presence = d.store("PresenceStore");
      const status = row.username && presence && presence.getClientStatus && presence.getClientStatus(message.author.id);
      const signs = status ? SIGNS.filter((s) => status[s[0]] && status[s[0]] !== "offline").map((s) => s[1]).join("") : "";
      if (signs) row.username += " " + signs;
    });
  },
});
