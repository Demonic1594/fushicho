// Discord's composer refuses a text over the limit before it is sent. While it
// checks, the limit is lifted, and the text goes out in parts instead.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-split-messages",
  name: "Split messages",
  description: "Sends a text that is too long for one message as several.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "SplitMessages", by: ["rushii"], differs: "Cuts at the end of a line or word instead of in the middle. A text that needs more messages than you allow isn't sent at all instead of being cut off." },
  settings: {
    items: [{ type: "number", key: "max", title: "At most this many messages", default: 3, min: 2, max: 7, step: 1 }],
  },
  start(api) {
    const d = api.discord;
    let checking = false;
    d.replace("path:modules/chat_input/native/accessories/ChatInputSendUtils.tsx", "chatInputHandleSendText", (args, original) => {
      checking = true;
      try {
        return original(...args);
      } finally {
        checking = false;
      }
    });
    d.replace(["getMaxMessageLength"], "getMaxMessageLength", (args, original) => (checking ? Number.MAX_SAFE_INTEGER : original(...args)));

    function split(text, limit) {
      const parts = [];
      while (text.length > limit) {
        let cut = text.lastIndexOf("\n", limit);
        if (cut < limit / 2) cut = text.lastIndexOf(" ", limit);
        if (cut >= limit / 2) {
          parts.push(text.slice(0, cut));
          text = text.slice(cut + 1);
        } else {
          cut = /[\uDC00-\uDFFF]/.test(text.charAt(limit)) ? limit - 1 : limit; // not through an emoji
          parts.push(text.slice(0, cut));
          text = text.slice(cut);
        }
      }
      return parts.concat(text);
    }
    d.onSend((message) => {
      checking = false;
      const lengths = d.props("getMaxMessageLength");
      const limit = lengths ? lengths.getMaxMessageLength() : 2000;
      if (message.content.length <= limit) return undefined;
      const parts = split(message.content, limit);
      if (parts.length <= api.settings.get("max")) return parts;
      api.ui.toast("That would be " + parts.length + " messages; you allow " + api.settings.get("max"));
      return false;
    }, 1); // after the plugins that change the text
  },
});
