typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-dice-roller",
  name: "Dice roller",
  description: "/roll 2d20kh1+5 rolls dice and shows every die and the total.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Dice Roller", by: ["adrian"] },
  start(api) {
    const MOST = 100;
    // One term: 2d20, d%, 4d6kh3, 2d6! or a number, with its sign.
    function roll(text) {
      const dice = text.replace(/\s+/g, "").toLowerCase();
      const terms = dice.replace(/^([^+-])/, "+$1").match(/[+-][^+-]+/g) || [];
      if (!dice || dice.length > 100 || terms.join("").replace(/^\+/, "") !== dice.replace(/^\+/, "")) return null;
      let total = 0;
      let rolled = 0;
      const shown = [];
      for (let i = 0; i < terms.length; i++) {
        const sign = terms[i].charAt(0) === "-" ? -1 : 1;
        const term = terms[i].slice(1);
        let sum;
        let text2;
        if (/^\d{1,9}$/.test(term)) {
          sum = Number(term);
          text2 = String(sum);
        } else {
          const m = /^(\d{0,4})d(\d{1,6}|%)(!?)(?:(k|kh|kl|dh|dl)(\d{1,3}))?$/.exec(term);
          const count = m && (m[1] ? Number(m[1]) : 1);
          const sides = m && (m[2] === "%" ? 100 : Number(m[2]));
          if (!m || !count || !sides || (m[3] && sides < 2)) return null;
          const values = [];
          for (let left = count; left > 0; left--) {
            if (++rolled > MOST) return null;
            const v = 1 + Math.floor(Math.random() * sides);
            values.push(v);
            if (m[3] && v === sides) left++; // explodes: one more die
          }
          const order = values.map((v, n) => n).sort((a, b) => values[b] - values[a]); // highest first
          const n = m[4] ? Math.min(Number(m[5]), values.length) : 0;
          const kept = !m[4] ? order : m[4] === "k" || m[4] === "kh" ? order.slice(0, n) : m[4] === "kl" ? order.slice(values.length - n) : m[4] === "dh" ? order.slice(n) : order.slice(0, values.length - n);
          sum = kept.reduce((a, at) => a + values[at], 0);
          text2 = "[" + values.map((v, at) => (kept.indexOf(at) === -1 ? "~~" + v + "~~" : v)).join(", ") + "]";
        }
        total += sign * sum;
        shown.push((shown.length ? (sign < 0 ? " - " : " + ") : sign < 0 ? "-" : "") + text2);
      }
      return shown.join("") + " = **" + total + "**";
    }
    api.discord.addCommand({
      name: "roll", description: "Roll dice",
      options: [
        { name: "dice", description: "2d20kh1+5, d%, 4d6dl1, 3d6!", required: true },
        { name: "private", description: "Show it only to me", type: "switch" },
      ],
      run(args) {
        const dice = String(args.dice || "").trim();
        const out = roll(dice);
        if (!out) return { local: "Can't roll that. Write it like 2d20, d%, 4d6kh3, 2d6! or 1d8+3, at most " + MOST + " dice." };
        const line = "`" + dice + "`: " + out;
        return args.private ? { local: line } : line;
      },
    });
  },
});
