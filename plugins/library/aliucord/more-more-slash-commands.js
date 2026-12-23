typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-more-more-slash-commands",
  name: "More more slash commands",
  description: "/fw, /flip, /morse, /unmorse, /bolder, /small and /smaller change the letters of your text.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "MoreMoreSlashCommands", by: ["catsoft"] },
  start(api) {
    const ABC = "abcdefghijklmnopqrstuvwxyz";
    // "abc" and "xyz" as { a: "x", b: "y", c: "z" }
    const table = (from, to) => Array.from(to).reduce((out, c, i) => { out[Array.from(from)[i]] = c; return out; }, {});
    const swap = (map) => (text) => Array.from(text).map((c) => (map[c] !== undefined ? map[c] : map[c.toLowerCase()] !== undefined ? map[c.toLowerCase()] : c)).join("");
    const flipped = table(ABC, "ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz");
    const small = table(ABC, "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ");
    const smaller = table(ABC, "ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖqʳˢᵗᵘᵛʷˣʸᶻ");
    const morse = {};
    (".- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. " +
      "----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----. .-.-.- --..-- ..--.. -....- -...- -..-.").split(" ")
      .forEach((code, i) => { morse[(ABC + "0123456789.,?-=/").charAt(i)] = code; });
    const letters = Object.keys(morse).reduce((out, c) => { out[morse[c]] = c; return out; }, {});
    const words = (text) => text.trim().split(/\s+/);

    const commands = {
      fw: ["Full width letters", (text) => Array.from(text).map((c) => (c === " " ? "\u3000" : c >= "!" && c <= "~" ? String.fromCharCode(c.charCodeAt(0) + 0xFEE0) : c)).join("")],
      flip: ["Turns letters upside down", swap(flipped)],
      morse: ["Morse code", (text) => words(text.toLowerCase()).map((w) => Array.from(w).map((c) => morse[c] || c).join(" ")).join(" / ")],
      bolder: ["Bold letters without markdown", (text) => Array.from(text).map((c) => {
        const base = c >= "a" && c <= "z" ? 0x1D41A - 97 : c >= "A" && c <= "Z" ? 0x1D400 - 65 : c >= "0" && c <= "9" ? 0x1D7CE - 48 : 0;
        return base ? String.fromCodePoint(base + c.charCodeAt(0)) : c;
      }).join("")],
      small: ["Small capitals", swap(small)],
      smaller: ["Tiny letters", swap(smaller)],
    };
    const options = [{ name: "message", description: "Your text", required: true }];
    Object.keys(commands).forEach((name) => api.discord.addCommand({
      name: name, description: commands[name][0], options: options, run: (args) => commands[name][1](String(args.message).trim()),
    }));
    api.discord.addCommand({
      name: "unmorse", description: "Reads Morse code, only to you", options: options,
      run: (args) => ({ local: String(args.message).trim().split(/\s*\/\s*/).map((w) => w.split(/\s+/).map((code) => letters[code] || code).join("")).join(" ") }),
    });
  },
});
