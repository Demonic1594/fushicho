typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-copy-emoji-markdown",
  name: "Copy emoji markdown",
  description: "Copies the emojis of a message as text like <:name:id>.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "CopyEmojiMarkdown", by: ["HappyEnderman", "Vishnya"], differs: "In a message's menu, for all emojis in it, instead of in the emoji picker." },
  start(api) {
    const d = api.discord;
    const EMOJI = /<a?:\w+(?:~\d+)?:\d+>|(?:[\u2600-\u27bf\u2b50\u2b55\u231a\u231b]|\ud83c[\udc00-\udfff]|\ud83d[\udc00-\udfff]|\ud83e[\udc00-\udfff])\ufe0f?/g;
    const emojis = (m) => (String(m.content || "").match(EMOJI) || []).map((e) => e.replace(/~\d+:/, ":")).filter((e, i, all) => all.indexOf(e) === i);
    d.addMessageAction({ label: "Copy emoji markdown", icon: "CopyIcon", show: (m) => emojis(m).length > 0, run: (m) => d.copy(emojis(m).join(" ")) });
  },
});
