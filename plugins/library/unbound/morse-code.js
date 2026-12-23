typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-morse-code",
  name: "Morse code",
  description: "/morse sends Morse code, and a message in Morse can be read from its menu.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Morse Code", by: ["adrian"], differs: "It doesn't play the code as sound or vibration." },
  start(api) {
    const d = api.discord;
    const codes = {};
    const letters = {};
    (".- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. " +
      "----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----. .-.-.- --..-- ..--.. -.-.-- -....- -..-. .--.-. -.--. -.--.- ---... .----. .-..-. -...- .-.-.").split(" ")
      .forEach((code, i) => {
        const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?!-/@():'\"=+".charAt(i);
        codes[c] = code;
        letters[code] = c;
      });
    const words = (text) => text.trim().split(/\s*\/\s*|\n+/).map((w) => w.trim().split(/\s+/));
    const isMorse = (text) => /^[.\-\s/]+$/.test(text) && /[.-]\s+[.-]/.test(text) && words(text).every((w) => w.every((code) => !code || letters[code]));
    d.addCommand({
      name: "morse", description: "Send Morse code",
      options: [{ name: "text", description: "Your text", required: true }],
      run: (args) => String(args.text).trim().toUpperCase().split(/\s+/).map((w) => Array.from(w).map((c) => codes[c]).filter(Boolean).join(" ")).filter(Boolean).join(" / ") || { local: "Morse code has no letters for that." },
    });
    d.addMessageAction({
      label: "Decode Morse", icon: "LanguageIcon", show: (m) => !!m.content && isMorse(m.content),
      run(m) {
        const text = words(m.content).map((w) => w.map((code) => letters[code] || "").join("")).join(" ");
        return d.confirm({ title: "Morse code", body: text, confirm: "Copy", cancel: "Close" }).then((yes) => { if (yes) d.copy(text); });
      },
    });
  },
});
