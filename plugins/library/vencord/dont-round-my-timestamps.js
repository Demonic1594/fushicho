// Discord writes "8 years ago" with moment, whose rounding can be set.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-dont-round-my-timestamps",
  name: "Don't round my timestamps",
  description: "7.6 years ago shows as 7 years, not 8.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "DontRoundMyTimestamps", by: ["Lexi"] },
  start(api) {
    const filters = api.metro.filters;
    api.metro.waitFor(filters.byProps("isMoment", "relativeTimeRounding"), (moment) => {
      moment.relativeTimeRounding(Math.floor);
      this.undo = () => moment.relativeTimeRounding(Math.round);
    });
  },
  stop() {
    if (this.undo) this.undo();
    this.undo = null;
  },
});
