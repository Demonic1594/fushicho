typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-unindent",
  name: "Unindent",
  description: "Takes the indentation off code blocks you send when every line has it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "Unindent", by: ["Ven"] },
  start(api) {
    const d = api.discord;
    function unindent(code) {
      if (code.indexOf("\n") === -1) return code;
      const lines = code.replace(/\t/g, "    ").split("\n");
      // The first line is the language, or empty.
      const depth = lines.slice(1).filter((l) => l.trim() && l !== "```").reduce((least, l) => Math.min(least, l.length - l.trimLeft().length), Infinity);
      if (!depth || depth === Infinity) return lines.join("\n");
      return lines.map((l, i) => (i && l.slice(0, depth).trim() === "" ? l.slice(depth) : l)).join("\n");
    }
    function fix(message) {
      if (message.content.indexOf("```") === -1) return;
      message.content = d.outsideCode(message.content, (text) => text, (whole, inner, ticks) => (ticks === "```" ? "```" + unindent(inner) + "```" : whole));
    }
    d.onSend((message) => fix(message));
    d.onEdit(fix);
  },
});
