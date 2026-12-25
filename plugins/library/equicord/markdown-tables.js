typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-markdown-tables",
  name: "Markdown tables",
  description: "Shows tables written with | and - lined up.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "MarkdownTables", by: ["yafyx"], differs: "The phone's chat can't draw tables, so they are lined up in a code block; names and bold text in them become plain text." },
  start(api) {
    const d = api.discord;
    const LONGEST_CELL = 40;
    const INLINE = ["text", "strong", "em", "u", "s", "inlineCode", "link", "url", "mention", "userMention", "roleMention", "channelMention", "channel", "emoji", "customEmoji", "timestamp"];
    const plain = (n) => (typeof n === "string" ? n : Array.isArray(n) ? n.map(plain).join("") : !n ? "" : n.type === "emoji" || n.type === "customEmoji" ? n.surrogate || n.name || n.alt || "" : typeof n.formatted === "string" ? n.formatted : plain(n.content));
    const cut = (s) => { const c = Array.from(s); return c.length > LONGEST_CELL ? c.slice(0, LONGEST_CELL - 1).join("") + "\u2026" : s; };
    const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => cut(c.trim()));
    const outer = (line) => { const t = (line || "").trim(); return t.length > 1 && t[0] === "|" && t[t.length - 1] === "|" && t.indexOf("||") === -1; };
    const rule = (line) => (line || "").indexOf("|") !== -1 && cells(line).every((c) => /^:?-+:?$/.test(c));
    /** The table that starts at a line: its rows, how each column is lined up, and where it ends. */
    function tableAt(lines, i) {
      const width = cells(lines[i]).length;
      const rows = [];
      let end = i;
      if (lines[i].indexOf("|") !== -1 && lines[i].trim() && width > 1 && rule(lines[i + 1]) && cells(lines[i + 1]).length === width) {
        rows.push(cells(lines[i]));
        for (end = i + 2; end < lines.length && lines[end].indexOf("|") !== -1; end++) rows.push(cells(lines[end]));
        const align = cells(lines[i + 1]).map((c) => (/^:.*:$/.test(c) ? "center" : /:$/.test(c) ? "right" : "left"));
        return { rows: rows, align: align, head: true, end: end };
      }
      if (width < 3) return null; // without a line of dashes, two columns could be anything
      for (; outer(lines[end]) && cells(lines[end]).length > 2; end++) rows.push(cells(lines[end]));
      return rows.length > 1 ? { rows: rows, align: [], head: false, end: end } : null;
    }
    function draw(table) {
      const count = table.rows[0].length;
      const size = (s) => Array.from(s).length;
      const widths = [];
      for (let c = 0; c < count; c++) widths.push(Math.max.apply(null, table.rows.map((r) => size(r[c] || ""))));
      const line = (r) => widths.map((w, c) => {
        const text = r[c] || "";
        const free = w - size(text);
        const left = table.align[c] === "right" ? free : table.align[c] === "center" ? Math.floor(free / 2) : 0;
        return " ".repeat(left) + text + " ".repeat(free - left);
      }).join(" \u2502 ").replace(/\s+$/, "");
      const out = table.rows.map(line);
      if (table.head) out.splice(1, 0, widths.map((w) => "\u2500".repeat(w)).join("\u2500\u253c\u2500"));
      return out.join("\n");
    }
    /** The part of `nodes` between two places in their text. */
    function between(nodes, from, to) {
      const out = [];
      let at = 0;
      nodes.forEach((n) => {
        const text = plain(n);
        const a = Math.max(from, at);
        const b = Math.min(to, at + text.length);
        if (b > a) out.push(a === at && b === at + text.length ? n : Object.assign({}, n, { content: text.slice(a - at, b - at) }));
        at += text.length;
      });
      return out;
    }
    /** `nodes` with the tables in a run of ordinary text drawn as code blocks. */
    function withTables(nodes) {
      const text = plain(nodes);
      if (text.indexOf("|") === -1 || text.indexOf("\n") === -1) return nodes;
      const lines = text.split("\n");
      const out = [];
      let start = 0; // of the line
      let done = 0;
      for (let i = 0; i < lines.length - 1;) {
        const table = lines[i].indexOf("|") === -1 ? null : tableAt(lines, i);
        const next = table ? table.end : i + 1;
        const end = Math.min(text.length, start + lines.slice(i, next).join("\n").length + 1);
        if (table) {
          out.push.apply(out, between(nodes, done, start));
          out.push({ type: "codeBlock", lang: "", content: draw(table) });
          done = end;
        }
        start = end;
        i = next;
      }
      return done ? out.concat(between(nodes, done, text.length)) : nodes;
    }
    d.onRow((row) => {
      if (!Array.isArray(row.content)) return;
      const out = [];
      let run = [];
      const flush = () => { out.push.apply(out, withTables(run)); run = []; };
      row.content.forEach((n) => {
        if (n && INLINE.indexOf(n.type) !== -1) return run.push(n);
        flush();
        return out.push(n);
      });
      flush();
      if (out.length !== row.content.length || out.some((n, i) => n !== row.content[i])) row.content = out;
    });
  },
});
