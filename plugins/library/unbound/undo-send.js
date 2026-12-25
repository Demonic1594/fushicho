typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-undo-send",
  name: "Undo send",
  description: "Waits a few seconds before a message goes out. Tap Undo in the chat to take it back.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Undo Send", by: ["adrian"], differs: "Undo is a line in the chat that only you see, as Discord's own notes can't hold a button here. Files and stickers go out at once." },
  settings: { items: [{ type: "number", key: "seconds", title: "Seconds to undo", default: 5, min: 2, max: 30 }] },
  start(api) {
    const d = api.discord;
    const waiting = new Map(); // the word to tap -> what waits
    function word() {
      let n = 1;
      while (waiting.has(n === 1 ? "Undo" : "Undo " + n)) n++;
      return n === 1 ? "Undo" : "Undo " + n;
    }
    const line = (left, name) => "Sending in " + left + " s. `" + name + "`";
    function show(channelId, text) {
      const maker = d.props("createBotMessage");
      const messages = d.props("sendMessage", "receiveMessage");
      if (!maker || !messages) return null;
      const note = maker.createBotMessage({ channelId: channelId, content: text });
      messages.receiveMessage(channelId, note);
      return note.id;
    }
    d.onSend((message, channelId, options) => {
      if (!message.content.trim() || ((options || {}).stickerIds || []).length) return undefined;
      const name = word();
      let left = api.settings.get("seconds");
      const note = show(channelId, line(left, name));
      if (!note) return undefined; // nothing to tap on: no reason to wait
      return new Promise((done) => {
        let cancel = null;
        const finish = (verdict) => {
          if (!waiting.delete(name)) return;
          if (cancel) cancel();
          d.dispatch({ type: "MESSAGE_DELETE", id: note, channelId: channelId });
          done(verdict);
        };
        const tick = () => {
          cancel = d.later(1000, () => {
            if (--left <= 0) return finish(undefined);
            d.redraw(channelId, note, { content: line(left, name) });
            tick();
          });
        };
        waiting.set(name, finish);
        tick();
      });
    });
    d.onTap("code", (event) => {
      const finish = waiting.get(String((event.node || {}).content || ""));
      if (!finish) return undefined;
      finish(false);
      return false;
    });
    api.onStop(() => Array.from(waiting.values()).forEach((finish) => finish(undefined))); // what waits still goes out
  },
});
