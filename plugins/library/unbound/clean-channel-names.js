typeof fushicho === "object" && fushicho.plugins.register((() => {
  let tell = () => undefined; // has Discord draw its channel lists again; set while the plugin runs
  return {
    id: "unbound-clean-channel-names",
    name: "Clean channel names",
    description: "Shows channel names as plain words, without emoji, lines and fancy letters.",
    version: "1.0.2",
    authors: ["Fushicho"],
    origin: { client: "unbound", plugin: "Clean Channel Names", by: ["sapphire", "AutumnVN", "adrian", "Mara-Li"], differs: "One set of settings for all channels and servers." },
    settings: {
      items: [
        { type: "switch", key: "dashes", title: "Spaces instead of dashes", default: true, onChange: () => tell() },
        { type: "select", key: "letters", title: "Capital letters", default: "as-is", onChange: () => tell(), options: [
          { label: "As they are", value: "as-is" }, { label: "General chat", value: "first" }, { label: "General Chat", value: "words" },
        ] },
        { type: "text", key: "keep", title: "Leave these as they are", description: "Channel IDs", default: "", placeholder: "123, 456", onChange: () => tell() },
      ],
    },
    start(api) {
      const d = api.discord;
      const SMALL = "ᴀaʙbᴄcᴅdᴇeꜰfɢgʜhɪiᴊjᴋkʟlᴍmɴnᴏoᴘpǫqʀrꜱsᴛtᴜuᴠvᴡwʏyᴢz";
      const small = new Map();
      for (let i = 0; i < SMALL.length; i += 2) small.set(SMALL.charAt(i), SMALL.charAt(i + 1));
      // Emoji, box lines, dots and other signs that only decorate; not \u2018\u2019, currencies and \u3005-\u3007, which are part of words.
      const DECORATION = /[|·・¦©®°\u2000-\u2017\u201a-\u209f\u20d0-\u2bff\u3000-\u3004\u3008-\u303f\ufe00-\ufe0f\uff5c\u{1f000}-\u{1faff}\u{e0000}-\u{e007f}]+/gu;
      const cache = new Map();
      function clean(name) {
        const get = api.settings.get;
        const key = (get("dashes") ? "1" : "0") + get("letters") + "\0" + name;
        if (cache.has(key)) return cache.get(key);
        let out = Array.from(name.normalize("NFKC"), (c) => small.get(c) || c).join("").replace(DECORATION, " ");
        out = out.split(get("dashes") ? /[\s-]+/ : /\s+/).filter((w) => /[^-_]/.test(w)).map((w) => w.replace(/^-+|-+$/g, "")).join(get("dashes") ? " " : "-");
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
      tell = () => { const store = d.store("ChannelStore"); if (store && typeof store.emitChange === "function") store.emitChange(); };
      d.later(0, tell);
      api.onStop(() => {
        on = false;
        tell();
        tell = () => undefined;
      });
    },
  };
})());
