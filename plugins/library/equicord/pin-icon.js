typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-pin-icon",
  name: "Pin icon",
  description: "Shows a pin on messages that are pinned.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "PinIcon", by: ["iamme"], differs: "After the text, in the place of \"(edited)\"." },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => { if (message.pinned) d.addLabel(row, "\u{1F4CC}"); });
  },
});
