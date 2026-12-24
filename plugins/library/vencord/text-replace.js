// Rules are lines in one settings field: `find => replacement`, or
// `/pattern/flags => replacement` for a regular expression.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-text-replace",
  name: "Text replace",
  description: "Replaces words in the messages you send, by rules you write.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "TextReplace", by: ["AutumnVN", "TheKodeToad"], differs: "Rules are lines of text instead of a form, and there is no \"only if it includes\" field: use a pattern for that." },
  settings: {
    items: [
      { type: "text", key: "rules", title: "Rules, one per line", default: "", multiline: true, maxLength: 8000, placeholder: "teh => the" },
      { type: "info", text: "teh => the\n/colou?r/gi => hue\nbrb => be right back\\nsoon\n\nA line like /pattern/flags is a regular expression; $1 is its first group. \\n is a new line. Nothing after => removes the text." },
    ],
  },
  start(api) {
    let from = null;
    let rules = [];
    function read(text) {
      if (text === from) return rules;
      from = text;
      rules = [];
      text.split("\n").forEach((line) => {
        const at = (line + " ").indexOf(" => ");
        if (at < 1) return;
        const find = line.slice(0, at);
        const to = line.slice(at + 4).replace(/\\n/g, "\n");
        const pattern = /^\/(.+)\/([a-z]*)$/.exec(find);
        if (!pattern) return void rules.push((s) => (" " + s + " ").split(find).join(to).replace(/^\s|\s$/g, "")); // with spaces around it, so a rule like " u " finds the first and last word too
        try {
          const re = new RegExp(pattern[1], pattern[2].indexOf("g") === -1 ? pattern[2] + "g" : pattern[2]);
          rules.push((s) => s.replace(re, to));
        } catch (e) {
          api.log.warn("the rule " + line + " isn't a valid pattern: " + e.message);
        }
      });
      return rules;
    }
    api.discord.onSend((message) => {
      const list = read(api.settings.get("rules"));
      if (!list.length || !message.content) return;
      message.content = list.reduce((s, rule) => rule(s), message.content).trim();
    });
  },
});
