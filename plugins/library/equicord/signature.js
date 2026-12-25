typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-signature",
  name: "Signature",
  description: "Puts a line of yours under every message you send.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "Signature", by: ["Ven", "Rini", "ImBanana", "KrystalSkull"], differs: "/signature or the settings turn it on and off, instead of a button by the message box. A message that would get too long goes out without it." },
  settings: {
    items: [
      { type: "switch", key: "on", title: "Sign what I send", default: true },
      { type: "text", key: "name", title: "Signature", default: "a chronic discord user" },
      { type: "text", key: "header", title: "In front of it", description: "> makes it a quote, -# small text", default: ">" },
    ],
  },
  start(api) {
    const d = api.discord;
    d.onSend((message) => {
      const name = api.settings.get("name");
      const header = api.settings.get("header");
      if (!api.settings.get("on") || !name || !message.content) return;
      const signed = message.content + "\n" + (header ? header + " " : "") + name;
      if (signed.length <= ((d.me() || {}).premiumType === 2 ? 4000 : 2000)) message.content = signed;
    });
    d.addCommand({
      name: "signature", description: "Sign your messages, on or off",
      run() {
        const on = !api.settings.get("on");
        api.settings.set("on", on);
        return { local: on ? "Your signature is on." : "Your signature is off." };
      },
    });
  },
});
