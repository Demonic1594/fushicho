typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-clean-channel-names",
  name: "Clean channel names",
  description: "Shows channel names as plain words, without emoji, lines and fancy letters.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Clean Channel Names", by: ["sapphire", "AutumnVN", "adrian", "Mara-Li"], differs: "One set of settings for all channels and servers." },
  settings: {
    items: [
      { type: "select", key: "how", title: "Cleaning", default: "simple", options: [
        { label: "Simple", value: "simple", description: "No emoji and lines, plain letters for fancy ones" },
        { label: "Advanced", value: "advanced", description: "Plain letters for fancy ones, without lines; emoji stay" },
        { label: "Off", value: "off", description: "Only the dashes and capital letters below" },
      ] },
      { type: "text", key: "signs", title: "Characters to keep", description: "For the advanced cleaning", default: "", placeholder: "│ ┃" },
      { type: "switch", key: "dashes", title: "Spaces instead of dashes", default: true },
      { type: "select", key: "letters", title: "Capital letters", default: "as-is", options: [
        { label: "As they are", value: "as-is" }, { label: "General chat", value: "first" }, { label: "General Chat", value: "words" },
      ] },
      { type: "text", key: "keep", title: "Leave these as they are", description: "Channel IDs", default: "", placeholder: "123, 456" },
    ],
  },
  start(api) {
    const d = api.discord;
    const SMALL = "ᴀaʙbᴄcᴅdᴇeꜰfɢgʜhɪiᴊjᴋkʟlᴍmɴnᴏoᴘpǫqʀrꜱsᴛtᴜuᴠvᴡwʏyᴢz";
    const small = new Map();
    for (let i = 0; i < SMALL.length; i += 2) small.set(SMALL.charAt(i), SMALL.charAt(i + 1));
    // Emoji, box lines, dots and other signs that only decorate; not \u2018\u2019, currencies and \u3005-\u3007, which are part of words.
    const DECORATION = /[|·・¦©®°\u2000-\u2017\u201a-\u209f\u20d0-\u2bff\u3000-\u3004\u3008-\u303f\ufe00-\ufe0f\uff5c\u{1f000}-\u{1faff}\u{e0000}-\u{e007f}]+/gu;
    const LINES = /[\u2190-\u22ff\u2400-\u259f\u27c0-\u2aff\ufe10-\ufe19\ufe30-\ufe4f]/; // arrows, boxes, blocks, braille and upright punctuation
    const plain = (text) => Array.from(text.normalize("NFKC"), (c) => small.get(c) || c).join("");
    const cache = new Map();
    function simple(name, spaces) {
      return plain(name).replace(DECORATION, " ").split(spaces ? /[\s-]+/ : /\s+/).filter((w) => /[^-_]/.test(w)).map((w) => w.replace(/^-+|-+$/g, "")).join(spaces ? " " : "-");
    }
    function advanced(name, signs) {
      return Array.from(name, (c) => (signs.indexOf(c) !== -1 ? c : LINES.test(c) ? "" : plain(c))).join("");
    }
    function clean(name) {
      const get = api.settings.get;
      const how = get("how");
      const signs = how === "advanced" ? String(get("signs")).replace(/[\s,]/g, "") : "";
      const key = [how, get("dashes"), get("letters"), signs, name].join("\0");
      if (cache.has(key)) return cache.get(key);
      let out = how === "simple" ? simple(name, get("dashes")) : how === "advanced" ? advanced(name, signs) : name;
      if (how !== "simple" && get("dashes")) out = out.replace(/[\s-]+/g, " ").trim();
      const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
      if (get("letters") === "first") out = upper(out);
      if (get("letters") === "words") out = out.replace(/[^\s-]+/g, upper);
      if (cache.size > 5000) cache.clear();
      cache.set(key, out || name);
      return out || name;
    }

    // Discord's channel objects say the clean name; what is written to them is kept as it is.
    let on = true;
    let editing = ""; // the channel whose settings are open shows its real name, or saving would rename it
    const seen = new WeakSet();
    function tidy(channel) {
      if (!channel || typeof channel !== "object" || seen.has(channel) || !channel.guild_id || typeof channel.name !== "string") return channel;
      seen.add(channel);
      let real = channel.name;
      const id = channel.id;
      try {
        Object.defineProperty(channel, "name", {
          configurable: true, enumerable: true,
          get: () => (on && id !== editing && d.ids(api.settings.get("keep")).indexOf(id) === -1 ? clean(real) : real),
          set: (name) => { real = name; },
        });
      } catch (e) { /* a frozen channel keeps its name */ }
      return channel;
    }
    const all = (channels) => { for (const id in channels) tidy(channels[id]); return channels; };
    d.replace("store:ChannelStore", "getChannel", (args, original) => tidy(original(...args)));
    d.replace("store:ChannelStore", "getMutableGuildChannelsForGuild", (args, original) => all(original(...args)));
    d.on("CHANNEL_SETTINGS_INIT", (event) => { editing = event.channelId || ""; });
    d.on("CHANNEL_SETTINGS_CLOSE", () => { editing = ""; });
    api.onStop(() => { on = false; });
  },
});
