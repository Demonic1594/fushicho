typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-more-commands",
  name: "More commands",
  description: "/choose, /rolldice, /flipcoin, /ask, /randomanimal, /randomnumber, /transform, /wordcount, /countdown and more.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: {
    client: "equicord", plugin: "MoreCommands", by: ["Arjix", "amy", "Samu", "zyqunix", "ShadyGoat", "thororen", "Korbo", "nyx", "Samwich"],
    differs: "Without the commands that tell about a computer, change pictures or only send a face. Morse code, uwu and mocking text are plugins of their own here.",
  },
  start(api) {
    const d = api.discord;
    const LIMIT = 2000;
    const below = (n) => Math.floor(Math.random() * n);
    const any = (list) => list[below(list.length)];
    const ANSWERS = ["Yes", "No", "Maybe", "Ask again later", "Definitely not", "It is certain", "Without a doubt", "Don't count on it", "Signs point to yes", "Very doubtful"];
    const FREAKY = Array.from("𝓪𝓫𝓬𝓭𝓮𝓯𝓰𝓱𝓲𝓳𝓴𝓵𝓶𝓷𝓸𝓹𝓺𝓻𝓼𝓽𝓾𝓿𝔀𝔁𝔂𝔃𝓐𝓑𝓒𝓓𝓔𝓕𝓖𝓗𝓘𝓙𝓚𝓛𝓜𝓝𝓞𝓟𝓠𝓡𝓢𝓣𝓤𝓥𝓦𝓧𝓨𝓩");
    const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const text = (description, required) => [{ name: "message", description: description, required: !!required }];
    /** The address of a picture from a service that answers in JSON, or a note that there is none. */
    const picture = (url, find) => d.fetchJson(url).then((r) => find(r)).then((found) => found || { local: "There is no picture right now." }, () => ({ local: "There is no picture right now. Try again later." }));
    const add = (name, description, options, run) => d.addCommand({ name: name, description: description, options: options, run: run });

    add("choose", "Pick one of several things", [{ name: "choices", description: "With commas between them", required: true }], (args) => {
      const choices = args.choices.split(",").map((s) => s.trim()).filter(Boolean);
      return choices.length ? "I choose: " + any(choices) : { local: "Write the choices with commas between them." };
    });
    add("rolldice", "Roll a die", [{ name: "sides", description: "6, if left out", type: "number" }], (args) => "You rolled a " + (1 + below(Math.max(1, Math.floor(args.sides) || 6))) + "!");
    add("flipcoin", "Flip a coin", [], () => "The coin landed on: " + any(["Heads", "Tails"]));
    add("ask", "Ask a yes or no question", [{ name: "question", description: "What you want to know", required: true }], (args) => args.question + " - " + any(ANSWERS));
    add("randomanimal", "Send a picture of a cat or a dog", [{ name: "animal", description: "Which one", choices: ["cat", "dog"] }], (args) => picture("https://api.the" + (args.animal === "dog" ? "dog" : "cat") + "api.com/v1/images/search", (r) => r[0] && r[0].url));
    add("nekos", "Send a picture of a cat girl", [], () => picture("https://nekos.best/api/v2/neko", (r) => r.results[0].url));
    add("randomnumber", "Send a random number between two others", [{ name: "min", description: "The lowest", type: "number", required: true }, { name: "max", description: "The highest", type: "number", required: true }], (args) => {
      const min = Math.ceil(Math.min(args.min, args.max));
      const max = Math.floor(Math.max(args.min, args.max));
      return "Random number between " + min + " and " + max + ": " + (min + below(Math.max(0, max - min) + 1));
    });
    add("transform", "Send a text changed", [
      { name: "text", description: "The text", required: true },
      { name: "to", description: "How to write it", required: true, choices: ["lower case", "UPPER CASE", "the same"] },
      { name: "repeat", description: "How many times", type: "number" },
      { name: "reverse", description: "Backwards", type: "switch" },
      { name: "normalize", description: "Bring special characters into one form", choices: ["NFC", "NFD", "NFKC", "NFKD"] },
    ], (args) => {
      let out = args.to === "lower case" ? args.text.toLowerCase() : args.to === "UPPER CASE" ? args.text.toUpperCase() : args.text;
      if (args.normalize) out = out.normalize(args.normalize);
      if (args.reverse) out = Array.from(out).reverse().join("");
      const times = Math.min(Math.max(1, Math.floor(args.repeat) || 1), Math.max(1, Math.floor(LIMIT / Math.max(1, out.length))));
      return out.repeat(times);
    });
    add("wordcount", "Count the words of a text", text("The text", true), (args) => ({ local: "The message contains " + args.message.split(/\s+/).filter(Boolean).length + " words." }));
    add("countdown", "Count down where only you see it", [{ name: "from", description: "Up to 10", type: "number", required: true }], (args, at) => {
      const from = Math.floor(args.from);
      if (!(from >= 1 && from <= 10)) return { local: "Give a number between 1 and 10." };
      const step = (n) => d.later(1000, () => {
        d.sayLocally(at.channelId, n ? n + "..." : "\u{1F389} Go! \u{1F389}");
        if (n) step(n - 1);
      });
      step(from);
      return { local: "Starting countdown from " + from + "..." };
    });
    add("ping", "See whether commands work", [], () => ({ local: "Pong!" }));
    add("echo", "Show a text where only you see it", text("The text", true), (args) => ({ local: args.message }));
    add("gettime", "Send the time it is for you", [], () => "> **Current Time**: " + new Date().toLocaleString());
    add("lenny", "Send a lenny face", text("In front of it"), (args) => ((args.message || "") + " ( \u0361\u00b0 \u035c\u0296 \u0361\u00b0)").trim());
    add("slap", "Slap someone or something", [{ name: "victim", description: "Who or what", required: true }], (args) => "<@" + d.me().id + "> slaps " + args.victim + " around a bit with a large trout");
    add("freaky", "Send a text in freaky letters", text("The text", true), (args) => Array.from(args.message).map((c) => FREAKY[LETTERS.indexOf(c)] || c).join(""));
  },
});
