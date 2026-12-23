typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-calculator",
  name: "Calculator",
  description: "/calc works out a sum, only for you or sent.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Calculator", by: ["adrian"], differs: "A slash command instead of a button that appears by the message box." },
  start(api) {
    const FUNCTIONS = {
      sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, min: Math.min, max: Math.max,
      log: Math.log10, ln: Math.log, exp: Math.exp, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    };
    const has = (o, key) => Object.prototype.hasOwnProperty.call(o, key);

    // Reads the sum itself, piece by piece; the text is never run as code.
    function calculate(source) {
      const text = source.toLowerCase().replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
      let at = 0;
      let depth = 0;
      let calls = 0; // inside a function's parentheses a comma separates; elsewhere it is a decimal comma
      const skip = () => { while (/\s/.test(text.charAt(at))) at++; return text.charAt(at); };
      const take = (c) => (skip() === c ? !!++at : false);
      const wrong = () => { throw new Error("not a sum"); };
      function sum() {
        if (++depth > 50) wrong();
        let v = product();
        for (;;) {
          if (take("+")) v += product();
          else if (take("-")) v -= product();
          else break;
        }
        depth--;
        return v;
      }
      function product() {
        let v = signed();
        for (;;) {
          if (take("*")) v *= signed();
          else if (take("/")) v /= signed();
          else if (skip() === "%") { at++; v %= signed(); } // a % that isn't a percentage: see power()
          else return v;
        }
      }
      function signed() {
        if (++depth > 50) wrong();
        const v = take("-") ? -signed() : take("+") ? signed() : power();
        depth--;
        return v;
      }
      function power() {
        let v = value();
        // 15% is a percentage unless a number follows: 10 % 4 is a remainder
        while (skip() === "%" && !/^%\s*[\d.(a-z]/.test(text.slice(at, at + 20))) { at++; v /= 100; }
        return take("^") ? Math.pow(v, signed()) : v;
      }
      function value() {
        if (take("(")) {
          const outer = calls;
          calls = 0;
          const v = sum();
          calls = outer;
          return take(")") ? v : wrong();
        }
        const rest = text.slice(at, at + 60);
        const number = (calls ? /^(\d+(\.\d+)?|\.\d+)/ : /^(\d+([.,]\d+)?|\.\d+)/).exec(rest);
        if (number) {
          at += number[0].length;
          return Number(number[0].replace(",", "."));
        }
        const word = (/^[a-z]+/.exec(rest) || [""])[0];
        at += word.length;
        if (word === "pi") return Math.PI;
        if (word === "e") return Math.E;
        if (!has(FUNCTIONS, word) || !take("(")) return wrong();
        calls++;
        const args = [sum()];
        while (take(",")) args.push(sum());
        calls--;
        return take(")") ? FUNCTIONS[word].apply(null, args) : wrong();
      }
      const v = sum();
      if (skip() || !isFinite(v)) wrong();
      const rounded = Math.abs(v) < 1e15 ? Math.round(v * 1e10) / 1e10 : v;
      return String(rounded === 0 ? (v === 0 ? 0 : Number(v.toPrecision(10))) : rounded);
    }
    api.discord.addCommand({
      name: "calc", description: "Work out a sum",
      options: [
        { name: "sum", description: "12 * 4, sqrt(2), 200 * 15%", required: true },
        { name: "send", description: "Send it instead of showing it only to me", type: "switch" },
      ],
      run(args) {
        const sum = String(args.sum).trim().replace(/\s*=\s*$/, "");
        try {
          const line = sum + " = " + calculate(sum);
          return args.send ? line : { local: line };
        } catch (_) {
          return { local: "Can't work that out." };
        }
      },
    });
  },
});
