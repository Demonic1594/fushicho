typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-valid-reply",
  name: "Valid reply",
  description: "Loads the message an answer is about when Discord says it could not be loaded.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ValidReply", by: ["newwares"], differs: "On its own when you see the answer; there is no mouse to hover with." },
  start(api) {
    const d = api.discord;
    const LOADED = 0;
    const NOT_LOADED = 1;
    const DELETED = 2;
    const PAUSE_MS = 500;
    const got = new Map(); // message ID -> what Discord's store would have, or null while it's asked for
    const queue = [];
    let running = false;
    function next() {
      const job = queue.shift();
      running = !!job;
      if (!job) return;
      d.http().get({ url: "/channels/" + job.ref.channel_id + "/messages", query: { limit: 1, around: job.ref.message_id }, retries: 2 }).then((r) => {
        const m = (r.body || [])[0];
        const records = d.props("createMessageRecord", "updateMessageRecord");
        if (m && !records) return;
        got.set(job.ref.message_id, m && m.id === job.ref.message_id ? { state: LOADED, message: records.createMessageRecord(m) } : { state: DELETED });
        d.redraw(job.message.channel_id, job.message.id);
      }, () => {}).then(() => d.later(PAUSE_MS, next));
    }
    d.replace("store:ReferencedMessageStore", "getMessageByReference", (args, original) => {
      const found = original(args);
      return (args[0] && found && found.state === NOT_LOADED && got.get(args[0].message_id)) || found;
    });
    d.onRow((row, message) => {
      const ref = message.messageReference;
      const store = ref && ref.message_id && d.store("ReferencedMessageStore");
      if (!store || message.type !== 19 || got.has(ref.message_id) || (store.getMessageByReference(ref) || {}).state !== NOT_LOADED) return;
      got.set(ref.message_id, null);
      queue.push({ ref: ref, message: message });
      if (!running) next();
    });
  },
});
