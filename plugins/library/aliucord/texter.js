typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-texter",
  name: "Texter",
  description: "/emojify, /clap, /reverse, /mock, /fullwidth, /flip, /small and /smaller write your text differently.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Texter", by: ["Ty"], differs: "Each style is its own command, without a menu to preview them." },
  start(api) {
    const ABC = "abcdefghijklmnopqrstuvwxyz";
    const swap = (to) => {
      const map = {};
      Array.from(to).forEach((c, i) => { map[ABC.charAt(i)] = c; });
      return (text) => Array.from(text).map((c) => map[c.toLowerCase()] || c).join("");
    };
    const flip = swap("ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz");
    const styles = {
      emojify: ["Letters as emoji", (text) => Array.from(text.toLowerCase()).map((c) => (
        c >= "a" && c <= "z" ? String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 97) : c >= "0" && c <= "9" ? c + "\uFE0F\u20E3" : c === "!" ? "❗" : c === "?" ? "❓" : c
      )).join(" ")],
      clap: ["Claps between the words", (text) => "👏" + text.split(/\s+/).join("👏") + "👏"],
      reverse: ["Backwards", (text) => Array.from(text).reverse().join("")],
      mock: ["rAnDoM capitals", (text) => Array.from(text).map((c) => (Math.random() < 0.5 ? c.toLowerCase() : c.toUpperCase())).join("")],
      fullwidth: ["Wide letters", (text) => Array.from(text).map((c) => (c === " " ? "\u3000" : c >= "!" && c <= "~" ? String.fromCharCode(c.charCodeAt(0) + 0xFEE0) : c)).join("")],
      flip: ["Upside down, to be read from the right", (text) => Array.from(flip(text)).reverse().join("")],
      small: ["Small capitals", swap("ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ")],
      smaller: ["Tiny letters", swap("ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖqʳˢᵗᵘᵛʷˣʸᶻ")],
    };
    Object.keys(styles).forEach((name) => api.discord.addCommand({
      name: name, description: styles[name][0], options: [{ name: "text", description: "Your text", required: true }],
      run: (args) => styles[name][1](String(args.text).trim()),
    }));
  },
});
