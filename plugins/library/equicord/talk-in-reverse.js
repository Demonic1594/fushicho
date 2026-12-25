typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-talk-in-reverse",
  name: "Talk in reverse",
  description: "Sends what you type backwards, after /reverse.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "TalkInReverse", by: ["Tolgchu"], differs: "/reverse turns it on and off, instead of a button by the message box. Mentions, emojis and links keep working." },
  start(api) {
    const d = api.discord;
    const WHOLE = /(<a?:\w+:\d+>|<[@#][!&]?\d+>|<t:-?\d+(?::\w)?>|https?:\/\/\S+)/;
    let on = false;
    /** The characters as people see them: an emoji of several parts is one. */
    function characters(text) {
      const out = [];
      let joined = false;
      Array.from(text).forEach((c) => {
        const code = c.codePointAt(0);
        const belongs = (code >= 0x300 && code <= 0x36f) || (code >= 0x20d0 && code <= 0x20ff) || code === 0xfe0f || code === 0x200d || (code >= 0x1f3fb && code <= 0x1f3ff);
        const flag = code >= 0x1f1e6 && code <= 0x1f1ff && out.length && out[out.length - 1].length === 2 && /^\ud83c[\udde6-\uddff]$/.test(out[out.length - 1]);
        if (out.length && (belongs || joined || flag)) out[out.length - 1] += c;
        else out.push(c);
        joined = code === 0x200d;
      });
      return out;
    }
    d.onSend((message) => {
      if (on) message.content = message.content.split(WHOLE).map((part, i) => (i % 2 ? part : characters(part).reverse().join(""))).reverse().join("");
    });
    d.addCommand({
      name: "reverse", description: "Send your messages backwards, on or off",
      run() {
        on = !on;
        return { local: on ? "On: your messages go out backwards until you use /reverse again." : "Your messages go out as you type them." };
      },
    });
  },
});
