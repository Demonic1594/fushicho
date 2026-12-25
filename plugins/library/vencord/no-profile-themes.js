typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-no-profile-themes",
  name: "No profile themes",
  description: "Takes the colours that people gave their profiles away, except from your own.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NoProfileThemes", by: ["TheKodeToad"], differs: "For profiles loaded after you turn it on." },
  start(api) {
    const d = api.discord;
    d.intercept(["USER_PROFILE_FETCH_SUCCESS"], (event) => {
      const profile = event.userProfile;
      if (!profile || !profile.user || profile.user.id === (d.me() || {}).id) return;
      const plain = Object.assign({}, profile);
      ["user_profile", "guild_member_profile"].forEach((k) => { if (plain[k] && plain[k].theme_colors) plain[k] = Object.assign({}, plain[k], { theme_colors: null }); });
      event.userProfile = plain;
    });
  },
});
