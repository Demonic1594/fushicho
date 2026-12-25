typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-valid-user",
  name: "Valid user",
  description: "Shows the name of people whose mention says @unknown-user.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ValidUser", by: ["Ven", "Dolfies"], differs: "On its own when you see the mention; there is no mouse to hover with." },
  start(api) {
    const d = api.discord;
    const PAUSE_MS = 700;
    const DEEPEST = 6;
    const names = new Map(); // ID -> name, or "" while it's asked for or when Discord has nobody
    const queue = [];
    let running = false;
    function next() {
      const job = queue.shift();
      running = !!job;
      if (!job) return;
      d.http().get({ url: "/users/" + job.id, retries: 1 }).then((r) => {
        if (!r.body || !r.body.id) return;
        names.set(job.id, r.body.global_name || r.body.username);
        d.dispatch({ type: "USER_UPDATE", user: r.body });
        d.redraw(job.message.channel_id, job.message.id);
      }, () => {}).then(() => d.later(PAUSE_MS, next));
    }
    function ask(id, message) {
      if (names.has(id)) return;
      names.set(id, "");
      queue.push({ id: id, message: message });
      if (!running) next();
    }
    // Copies: the parts of a text are Discord's own.
    function named(nodes, message, depth) {
      if (!Array.isArray(nodes) || depth > DEEPEST) return nodes;
      return nodes.map((n) => {
        if (!n || typeof n !== "object") return n;
        if (n.type !== "mention") return Array.isArray(n.content) ? Object.assign({}, n, { content: named(n.content, message, depth + 1) }) : n;
        const id = !n.userId && n.parsedUserId;
        if (!id) return n;
        const name = names.get(id) || (d.user(id) && d.nameOf(d.user(id)));
        if (!name) ask(id, message);
        return name ? Object.assign({}, n, { userId: id, content: [{ type: "text", content: "@" + name }] }) : n;
      });
    }
    d.onRow((row, message) => { row.content = named(row.content, message, 0); });
  },
});
