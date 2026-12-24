typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-kaomoji",
  name: "Kaomoji",
  description: "/happy, /smug, /crying and more send a kaomoji after your message, like /shrug.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Kaomoji", by: ["Jacob.Tm", "adrian"] },
  start(api) {
    const faces = {
      happy: "ヽ(´▽`)/", smug: "ಠ_ಠ", crying: "ಥ_ಥ", angry: "ヽ(｀Д´)ﾉ", anger: "ヽ(ｏ`皿′ｏ)ﾉ", joy: "<(￣︶￣)>", blush: "૮ ˶ᵔ ᵕ ᵔ˶ ა", confused: "(•ิ_•ิ)?",
      sleeping: "(ᴗ_ᴗ)", laughing: "o(≧▽≦)o", dissatisfaction: "＞﹏＜", disappointed: "(︶︹︺)", bear: "ʕ •ᴥ• ʔ", love: "(♡°▽°♡)",
    };
    Object.keys(faces).forEach((name) => api.discord.addCommand({
      name: name, description: faces[name] + " after your message",
      options: [{ name: "message", description: "Your message" }],
      run: (args) => (args.message ? args.message + " " : "") + faces[name].replace(/([*_~`\\])/g, "\\$1"),
    }));
  },
});
