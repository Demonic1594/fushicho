// A Discord ID is a "snowflake": its upper bits are the time it was made.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-snowflake-utilities",
  name: "Snowflake utilities",
  description: "/snowflake tells when the message, user or server with an ID was made.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "SnowflakeUtilities", by: ["catsoft"] },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "snowflake", description: "When an ID was made",
      options: [{ name: "snowflake", description: "The ID", required: true }],
      run(args) {
        const id = String(args.snowflake).trim();
        if (!/^\d{16,20}$/.test(id)) return { local: "That isn't an ID: Discord's IDs are 16 to 20 digits." };
        const at = Math.floor(d.idTime(id) / 1000);
        return { local: id + " was made on <t:" + at + ":F> (<t:" + at + ":R>)." };
      },
    });
  },
});
