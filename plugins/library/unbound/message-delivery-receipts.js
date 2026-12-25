typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-message-delivery-receipts",
  name: "Message delivery receipts",
  description: "Marks your messages: 🕓 while they are sent, ✓ once Discord has them, ⚠ when it failed.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Message Delivery Receipts", by: ["adrian"] },
  settings: { items: [{ type: "switch", key: "all", title: "On all your messages", description: "Not only on those sent since Discord started", default: false }] },
  start(api) {
    const d = api.discord;
    const MOST = 500;
    const sent = new Set(); // nonces of what this phone sent
    d.on("MESSAGE_CREATE", (event) => {
      const nonce = event.optimistic && event.message && event.message.nonce;
      if (!nonce) return;
      sent.add(String(nonce));
      if (sent.size > MOST) sent.delete(sent.values().next().value);
    });
    function markOf(m) {
      if (m.state === "SENDING") return "🕓";
      if (m.state === "SEND_FAILED") return "⚠";
      return m.state === "SENT" && (api.settings.get("all") || (m.nonce && sent.has(String(m.nonce)))) ? "✓" : "";
    }
    /** The nodes with the mark behind the last word. After a block that ends its own line it would stand alone: none there. */
    function marked(nodes, mark) {
      const last = nodes[nodes.length - 1];
      if (last && (last.type === "codeBlock" || last.type === "list")) return nodes;
      const inside = last && Array.isArray(last.content) && (last.type === "subtext" || last.type === "heading" || last.type === "blockQuote");
      if (!inside) return nodes.concat({ type: "text", content: " " + mark });
      const inner = last.type === "blockQuote" ? marked(last.content, mark) : last.content.concat({ type: "text", content: " " + mark });
      return nodes.slice(0, -1).concat(Object.assign({}, last, { content: inner }));
    }
    d.onRow((row, message) => {
      const me = d.me();
      if (!me || !message.author || message.author.id !== me.id || (message.type !== 0 && message.type !== 19) || !Array.isArray(row.content)) return;
      const mark = markOf(message);
      if (mark) row.content = marked(row.content, mark);
    });
  },
});
