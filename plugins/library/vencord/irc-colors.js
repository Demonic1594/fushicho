typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-irc-colors",
  name: "IRC colors",
  description: "Gives everyone a name colour of their own, always the same.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "IrcColors", by: ["Grzesiek11", "jamesbt365"], differs: "Colours names in the chat, not in the member list." },
  settings: {
    items: [
      { type: "number", key: "lightness", title: "Lightness", description: "Higher suits a dark theme", default: 70, min: 0, max: 100, step: 5 },
      { type: "number", key: "saturation", title: "Colourfulness", default: 100, min: 0, max: 100, step: 5 },
      { type: "text", key: "seed", title: "Deal the colours anew", description: "Any word gives everyone another colour", default: "", maxLength: 40 },
      { type: "switch", key: "onlyWithoutColor", title: "Only people without a role colour", default: false },
      { type: "switch", key: "onlyInDms", title: "Only in direct messages", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const colors = new Map();
    const hex = (n) => (n < 16 ? "0" : "") + n.toString(16);
    // Any text as one of 360 hues (FNV-1a).
    function hue(text) {
      let h = 0x811c9dc5;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
      return (h >>> 0) % 360;
    }
    function colorOf(id) {
      const s = api.settings.get("saturation") / 100;
      const l = api.settings.get("lightness") / 100;
      const seed = api.settings.get("seed");
      const key = id + ":" + s + ":" + l + ":" + seed;
      if (!colors.has(key)) {
        const h = hue(id + seed);
        const part = (n) => { // hsl to rgb
          const k = (n + h / 30) % 12;
          return hex(Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))));
        };
        colors.set(key, "#" + part(0) + part(8) + part(4));
      }
      return colors.get(key);
    }
    d.onRow((row, message) => {
      const channel = d.channel(message.channel_id);
      if (api.settings.get("onlyInDms") && channel && channel.guild_id) return;
      if (api.settings.get("onlyWithoutColor") && (row.roleColor !== undefined && row.roleColor !== null)) return;
      d.colorName(row, colorOf(message.author.id));
    });
  },
});
