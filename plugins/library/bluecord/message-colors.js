typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-message-colors",
  name: "Message colors",
  description: "Your own colours for names and texts in the chat, yours and other people's.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Text Color Mode and Custom Message Name Colors", by: ["Blue"], differs: "One plugin for the two settings Bluecord has." },
  settings: {
    items: [
      { type: "info", text: "Colours like #ff8800. An empty field leaves Discord's." },
      { type: "text", key: "myName", title: "Your name", default: "", placeholder: "#ff8800", maxLength: 7 },
      { type: "text", key: "myText", title: "Your messages", default: "", placeholder: "#ff8800", maxLength: 7 },
      { type: "text", key: "otherName", title: "Other people's names", default: "", placeholder: "#ff8800", maxLength: 7 },
      { type: "text", key: "otherText", title: "Other people's messages", default: "", placeholder: "#ff8800", maxLength: 7 },
    ],
  },
  start(api) {
    const d = api.discord;
    const color = (key) => { const v = String(api.settings.get(key)).trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v : ""; };
    d.onRow((row, message) => {
      const who = message.author.id === (d.me() || {}).id ? "my" : "other";
      if (color(who + "Name")) d.colorName(row, color(who + "Name"));
      if (color(who + "Text")) row.textColor = d.color(color(who + "Text"));
    }, true); // first: deleted messages have a colour of their own
  },
});
