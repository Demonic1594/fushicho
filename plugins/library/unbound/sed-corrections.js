typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-sed-corrections",
  name: "Sed corrections",
  description: "Send s/typo/fix/ and your last message is corrected, like on IRC.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Sed Corrections", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    // s/find/replace/flags; \/ is a slash. The last slash can be left out.
    function read(text) {
      const m = /^s\/((?:[^\\/\n]|\\.)+)\/((?:[^\\/\n]|\\.)*)(?:\/([gi]{0,2}))?$/.exec(text);
      return m && { find: m[1].replace(/\\\//g, "/"), to: m[2].replace(/\\\//g, "/"), flags: m[3] || "" };
    }
    d.onSend((message, channelId) => {
      const fix = read(message.content.trim());
      if (!fix) return undefined;
      const me = d.me();
      const store = d.store("MessageStore");
      const loaded = (store && store.getMessages(channelId)._array) || [];
      const last = loaded.filter((m) => me && m.author.id === me.id && m.content).pop();
      if (!last) {
        api.ui.toast("There is no message of yours to correct here");
        return "taken";
      }
      let find;
      try {
        find = new RegExp(fix.find, fix.flags);
      } catch (e) {
        api.ui.toast("That pattern isn't valid");
        return false;
      }
      const next = last.content.replace(find, (...found) => fix.to.replace(/\\(\d)|\\(.)|&/g, (s, group, c) => (group ? String(typeof found[group] === "string" ? found[group] : "") : c || found[0])));
      if (next === last.content) api.ui.toast("Nothing in your last message matches");
      else if (!next.trim()) api.ui.toast("That would leave nothing of your message");
      else d.edit(channelId, last.id, next);
      return "taken";
    });
  },
});
