typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-scheduled-messages",
  name: "Scheduled messages",
  description: "/schedule sends a message at a later time, while Discord is running.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "ScheduledMessages", by: ["mmeta", "prism"], differs: "Commands instead of a button and a window: /schedule, /scheduled and /unschedule. Text only, no files." },
  settings: {
    items: [{ type: "switch", key: "tell", title: "Tell me when one is sent", default: true }],
  },
  start(api) {
    const d = api.discord;
    const LOOK_MS = 5000;
    const MINUTE = 60000;
    const PER_MINUTE = 3; // in one channel, so a pile that was due doesn't flood it
    const UNITS = { s: 1000, m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE };
    const queue = () => (api.storage.get("queue") || []).slice().sort((a, b) => a.at - b.at);
    const save = (list) => api.storage.set("queue", list);
    const sent = []; // when and where, of the last minute
    let busy = false;
    const place = (id) => { const c = d.channel(id) || {}; return c.guild_id ? "<#" + id + ">" : c.name || (c.recipients || []).map((u) => d.nameOf(d.user(u))).join(", ") || "a chat"; };
    const short = (text) => { const t = text.replace(/\s+/g, " "); return t.length > 80 ? t.slice(0, 80) + "\u2026" : t; };
    /** "10m", "1h 30m" or "18:30" as a time in milliseconds; 0 when it's none of these. */
    function timeOf(when) {
      const text = when.trim().toLowerCase();
      const clock = /^(\d{1,2}):(\d{2})$/.exec(text);
      if (clock) {
        if (clock[1] > 23 || clock[2] > 59) return 0;
        const at = new Date(Date.now());
        at.setHours(+clock[1], +clock[2], 0, 0);
        if (+at <= Date.now()) at.setDate(at.getDate() + 1);
        return +at;
      }
      if (!/^(\d{1,6}\s*[smhd]\s*)+$/.test(text)) return 0;
      let wait = 0;
      text.replace(/(\d+)\s*([smhd])/g, (all, n, unit) => { wait += n * UNITS[unit]; return all; });
      return wait ? Date.now() + wait : 0;
    }
    function look() {
      const now = Date.now();
      if (busy) return;
      while (sent.length && sent[0].at < now - MINUTE) sent.shift();
      const next = queue().filter((x) => x.at <= now && sent.filter((s) => s.channelId === x.channelId).length < PER_MINUTE)[0];
      if (!next || !d.me()) return;
      busy = true;
      sent.push({ at: now, channelId: next.channelId });
      d.send(next.channelId, next.text).then((ok) => {
        busy = false;
        const tries = (next.tries || 0) + 1;
        if (ok) save(queue().filter((x) => x.id !== next.id));
        else save(queue().map((x) => (x.id === next.id ? Object.assign({}, x, { tries: tries, at: Date.now() + 10 * MINUTE * tries }) : x)));
        if (!ok) api.ui.toast("Your scheduled message couldn't be sent. It is tried again later; /scheduled shows it.");
        else if (api.settings.get("tell")) api.ui.toast("Scheduled message sent to " + ((d.channel(next.channelId) || {}).name || place(next.channelId)));
        if (ok) look();
      });
    }
    d.every(LOOK_MS, look);
    d.addCommand({
      name: "schedule", description: "Send a message here at a later time",
      options: [{ name: "message", description: "What to send", required: true }, { name: "when", description: "10m, 1h 30m, 2d or a time like 18:30", required: true }],
      run(args, at) {
        const time = timeOf(args.when);
        if (!time) return { local: "Give the time as 10m, 1h 30m, 2d or 18:30." };
        save(queue().concat({ id: String(Date.now()) + Math.random(), channelId: at.channelId, text: args.message, at: time }));
        return { local: "It goes out <t:" + Math.round(time / 1000) + ":R>, if Discord is running then, or the next time you open it. /scheduled shows what is waiting." };
      },
    });
    d.addCommand({
      name: "scheduled", description: "Messages that are waiting to be sent",
      run() {
        const list = queue();
        return { local: list.length ? list.slice(0, 15).map((x, i) => (i + 1) + ". " + place(x.channelId) + ", <t:" + Math.round(x.at / 1000) + ":f>: " + short(x.text)).join("\n") + (list.length > 15 ? "\nand " + (list.length - 15) + " more" : "") : "Nothing is waiting to be sent." };
      },
    });
    d.addCommand({
      name: "unschedule", description: "Don't send a scheduled message",
      options: [{ name: "number", description: "Its number in /scheduled", type: "number", required: true }],
      run(args) {
        const gone = queue()[args.number - 1];
        if (!gone) return { local: "There is no message with that number. /scheduled shows them." };
        save(queue().filter((x) => x.id !== gone.id));
        return { local: "Won't be sent: " + short(gone.text) };
      },
    });
  },
});
