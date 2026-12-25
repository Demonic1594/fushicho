typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-repeat-messages",
  name: "Repeat messages",
  description: "Adds \"Repeat\" to a message's menu: sends the same again.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "RepeatMessages", by: ["Tolgchu", "thororen"], differs: "Repeating with a reply is a row of its own in the menu, instead of holding Shift." },
  settings: {
    items: [{ type: "switch", key: "reply", title: "Also offer to repeat it as a reply", default: true }],
  },
  start(api) {
    const d = api.discord;
    function repeat(m, reply) {
      const files = (m.attachments || []).map((a) => " - " + a.filename + " (" + a.url + ")");
      let content = m.content || "";
      if (files.length) content += (content ? "\n" : "") + "Attachments:\n" + files.join("\n");
      const stickers = (m.stickerItems || m.sticker_items || []).map((s) => s.id);
      if (!content && !stickers.length) return api.ui.toast("There is nothing in it to repeat");
      const options = { allowedMentions: { parse: [], replied_user: false } }; // nobody is pinged twice
      if (stickers.length) options.stickerIds = stickers;
      if (reply) options.messageReference = { channel_id: m.channel_id, message_id: m.id };
      return d.send(m.channel_id, content, options).then((sent) => { if (!sent) api.ui.toast("It couldn't be sent"); });
    }
    d.addMessageAction({ label: "Repeat", icon: "RetryIcon", run: (m) => repeat(m, false) });
    d.addMessageAction({ label: "Repeat and reply", icon: "ArrowAngleLeftUpIcon", show: () => api.settings.get("reply"), run: (m) => repeat(m, true) });
  },
});
