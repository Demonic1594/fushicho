typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-unindent",
  name: "Unindent",
  description: "Takes the indentation off code blocks when every line has it, in what you read and send.",
  version: "1.1.0",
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
    // A code block in a chat row has its language apart, so every line counts.
    const show = (code) => unindent("\n" + code).slice(1);
    function inNodes(nodes, depth) {
      return nodes.map((n) => {
        if (!n || typeof n !== "object" || depth > 50) return n;
        if (n.type === "codeBlock" && typeof n.content === "string") return Object.assign({}, n, { content: show(n.content) });
        return Array.isArray(n.content) ? Object.assign({}, n, { content: inNodes(n.content, depth + 1) }) : n;
      });
    }
    d.onRow((row) => {
      [row].concat((row.messageSnapshots || []).map((s) => (s && s.message) || {})).forEach((part) => { // forwarded ones too
        if (Array.isArray(part.content)) part.content = inNodes(part.content, 0);
      });
    });
    function fix(message) {
      if (message.content.indexOf("```") === -1) return;
      message.content = d.outsideCode(message.content, (text) => text, (whole, inner, ticks) => (ticks === "```" ? "```" + unindent(inner) + "```" : whole));
    }
    d.onSend((message) => fix(message));
    d.onEdit(fix);
  },
});
