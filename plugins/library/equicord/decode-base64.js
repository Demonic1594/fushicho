typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-decode-base64",
  name: "Decode Base64",
  description: "Adds \"Decode Base64\" to the menu of messages that hold such a text.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "DecodeBase64", by: ["ThePirateStoner"], differs: "Only in the menu of messages where something readable comes out, not on every message." },
  start(api) {
    const d = api.discord;
    const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    /** What a word says when it is Base64 of readable text, or "". */
    function decode(word) {
      const bare = word.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
      if (bare.length < 2 || bare.length % 4 === 1) return "";
      if (bare === word && /^([A-Z]?[a-z]+|[A-Z]+|\d+)$/.test(word)) return ""; // an ordinary word or number
      let bits = 0;
      let held = 0;
      let bytes = "";
      for (let i = 0; i < bare.length; i++) {
        const n = CHARS.indexOf(bare[i]);
        if (n < 0) return "";
        bits = ((bits << 6) | n) & 0xffff;
        held += 6;
        if (held >= 8) {
          held -= 8;
          const byte = (bits >> held) & 0xff;
          bytes += "%" + (byte < 16 ? "0" : "") + byte.toString(16);
        }
      }
      try {
        const text = decodeURIComponent(bytes);
        return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text) ? "" : text;
      } catch (e) {
        return ""; // not text
      }
    }
    const found = (m) => String(m.content || "").replace(/https?:\/\/\S+|<[^<>\s]+>/g, " ").split(/[^\w+/=-]+/).filter((w) => /^[\w+/-]{3,}={0,2}$/.test(w)).map(decode).filter((t) => t.trim());
    d.addMessageAction({
      label: "Decode Base64", icon: "LockUnlockedIcon", show: (m) => found(m).length > 0,
      run(m) {
        const text = found(m).join("\n");
        return d.confirm({ title: "Decoded", body: text.length > 1500 ? text.slice(0, 1500) + "\u2026" : text, confirm: "Copy", cancel: "Close" }).then((yes) => { if (yes) d.copy(text); });
      },
    });
  },
});
