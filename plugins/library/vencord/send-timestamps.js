// `18:30` becomes <t:…:t>, which Discord shows in each reader's own time zone.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-send-timestamps",
  name: "Send timestamps",
  description: "Write a time in backticks, like `18:30`, and everyone sees it in their own time zone.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "SendTimestamps", by: ["Ven", "Tyler", "Grzesiek11"], differs: "A time that is over for today means tomorrow. There is no calendar button by the message box." },
  start(api) {
    const d = api.discord;
    // "18:30" or "6:30 pm" as the next moment this phone's clock shows it, in seconds; null when it isn't a time.
    function nextTime(text) {
      const m = /^(\d{1,2}):([0-5]\d)(?: ?([ap])m)?$/i.exec(text);
      if (!m) return null;
      let hours = Number(m[1]);
      if (m[3]) {
        if (hours > 12) return null;
        hours = (hours % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
      }
      if (hours > 24 || (hours === 24 && Number(m[2]))) return null; // 24:00 is the next midnight
      const at = new Date();
      at.setHours(hours, Number(m[2]), 0, 0);
      if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1); // not 24 hours: clock changes
      return Math.round(at.getTime() / 1000);
    }
    d.onSend((message) => {
      message.content = d.outsideCode(message.content, (text) => text, (code, inner, ticks) => {
        const at = ticks === "`" ? nextTime(inner) : null;
        return at === null ? code : "<t:" + at + ":t>";
      });
    });
  },
});
