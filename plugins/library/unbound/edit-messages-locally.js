typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-edit-messages-locally",
  name: "Edit messages locally",
  description: "Changes the text of any message on your phone only, until you restore it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Edit Messages Locally", by: ["mantikafasi", "adrian"], differs: "You change the text in the message box: what you send next becomes the message's text and isn't sent." },
  start(api) {
    const d = api.discord;
    const MOST = 500;
    let texts = api.storage.get("texts") || {}; // message ID -> text
    let editing = null;
    function keep(m, text) {
      texts = Object.assign({}, texts);
      delete texts[m.id]; // the newest go last
      if (text !== undefined) texts[m.id] = text;
      Object.keys(texts).slice(0, -MOST).forEach((id) => { delete texts[id]; });
      api.storage.set("texts", texts);
      d.redraw(m.channel_id, m.id);
    }
    const has = (m) => Object.prototype.hasOwnProperty.call(texts, m.id);
    d.addMessageAction({
      label: "Edit locally", icon: "PencilIcon",
      run(m) {
        editing = { id: m.id, channel_id: m.channel_id };
        d.insertText(m.channel_id, has(m) ? texts[m.id] : m.content);
        api.ui.toast("Change the text and press send. Nobody gets it.");
      },
    });
    d.addMessageAction({ label: "Restore text", icon: "RefreshIcon", show: has, run: (m) => keep(m) });
    d.onSend((message, channelId) => {
      const m = editing;
      if (!m || m.channel_id !== channelId) return undefined;
      editing = null;
      keep(m, message.content);
      api.ui.toast("Changed on your phone only");
      return "taken";
    });
    d.on("CHANNEL_SELECT", (event) => { if (editing && event.channelId !== editing.channel_id) editing = null; });
    d.beforeRow((data) => {
      const m = data.message;
      if (has(m)) data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { content: texts[m.id] });
    });
  },
});
