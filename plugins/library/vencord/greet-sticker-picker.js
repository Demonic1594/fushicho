typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-greet-sticker-picker",
  name: "Greet sticker picker",
  description: "Lets you pick the sticker that says hello to new people.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "GreetStickerPicker", by: ["Ven"], differs: "One sticker at a time, in the menu of \"… joined the server\". Without the mode that sends a normal message." },
  start(api) {
    const d = api.discord;
    const JOINED = 7;
    api.metro.waitFor(api.metro.filters.byProps("WELCOME_STICKERS"), (all) => {
      all.WELCOME_STICKERS.forEach((sticker) => {
        d.addMessageAction({
          label: "Greet: " + String(sticker.description || sticker.name).split(" ")[0], icon: "StickerIcon", show: (m) => m.type === JOINED,
          run(m) {
            const guildId = (d.channel(m.channel_id) || {}).guild_id;
            return d.http().post({ url: "/channels/" + m.channel_id + "/greet", body: { sticker_ids: [sticker.id], message_reference: { guild_id: guildId, channel_id: m.channel_id, message_id: m.id } } })
              .then(undefined, (e) => api.ui.toast((e && e.body && e.body.message) || "Discord didn't send it"));
          },
        });
      });
    });
  },
});
