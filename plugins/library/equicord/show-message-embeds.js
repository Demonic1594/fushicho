typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-show-message-embeds",
  name: "Show message embeds",
  description: "Adds \"Show previews\" to messages with links that have no preview.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "ShowMessageEmbeds", by: ["Suffocate"], differs: "For all links of a message at once. Only you see them, until the channel is loaded again." },
  start(api) {
    const d = api.discord;
    const MOST = 5;
    const links = (m) => (String(m.content || "").match(/https?:\/\/[^\s<>)\]]+/g) || []).filter((url, i, all) => all.indexOf(url) === i);
    const bare = (url) => String(url || "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    const missing = (m) => links(m).filter((url) => !(m.embeds || []).some((e) => bare(e.url) === bare(url)));
    d.addMessageAction({
      label: "Show previews", icon: "ImageIcon", show: (m) => missing(m).length > 0,
      run(m) {
        return d.http().post({ url: "/unfurler/embed-urls", body: { urls: links(m).slice(0, MOST) } }).then((r) => {
          const embeds = (r.body && r.body.embeds) || [];
          if (!embeds.length) return api.ui.toast("There is no preview for " + (missing(m).length === 1 ? "this link" : "these links"));
          return d.dispatch({ type: "MESSAGE_UPDATE", message: { id: m.id, channel_id: m.channel_id, embeds: embeds } });
        }, () => api.ui.toast("Couldn't get a preview"));
      },
    });
  },
});
