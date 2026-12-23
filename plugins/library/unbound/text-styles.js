typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-text-styles",
  name: "Text styles",
  description: "/mock, /upside, /zalgo and /smallcaps restyle your text.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Text Styles", by: ["adrian"] },
  start(api) {
    const table = (from, to) => Array.from(to).reduce((out, c, i) => { out[Array.from(from)[i]] = c; return out; }, {});
    const upside = table("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?.,'\"()[]{}<>&_",
      "ɐqɔpǝɟƃɥıɾʞlɯuodbɹsʇnʌʍxʎz∀ᗺƆᗡƎℲ⅁HIſʞ˥WNOԀΌᴚS⊥∩ΛMX⅄Z0⇂ᄅƐㄣϛ9ㄥ86¡¿˙',„)(][}{><⅋‾");
    const caps = table("abcdefghijklmnopqrstuvwxyz", "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ");
    const LIMIT = 2000;
    const styles = {
      mock: ["aLtErNaTiNg CaPiTaLs", (text) => {
        let n = 0;
        return Array.from(text).map((c) => (c.toLowerCase() === c.toUpperCase() ? c : n++ % 2 ? c.toUpperCase() : c.toLowerCase())).join("");
      }],
      upside: ["Upside down", (text) => Array.from(text).reverse().map((c) => upside[c] || c).join("")],
      zalgo: ["Marks stacked on every letter", (text) => {
        const letters = Array.from(text);
        const each = Math.min(6, Math.floor((LIMIT - text.length) / Math.max(1, letters.length)));
        return letters.map((c) => {
          let out = c;
          if (c.trim()) for (let i = 0; i < each; i++) out += String.fromCharCode(0x0300 + Math.floor(Math.random() * 0x70));
          return out;
        }).join("");
      }],
      smallcaps: ["Small capitals", (text) => Array.from(text).map((c) => caps[c.toLowerCase()] || c).join("")],
    };
    Object.keys(styles).forEach((name) => api.discord.addCommand({
      name: name, description: styles[name][0], options: [{ name: "text", description: "Your text", required: true }],
      run: (args) => styles[name][1](String(args.text).trim()),
    }));
  },
});
