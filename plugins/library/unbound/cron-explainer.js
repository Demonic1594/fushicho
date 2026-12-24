typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-cron-explainer",
  name: "Cron explainer",
  description: "/cron 30 9 * * MON-FRI says when that runs, and its next runs, also in another time zone.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Cron Explainer", by: ["adrian"] },
  start(api) {
    const MONTHS = "January February March April May June July August September October November December".split(" ");
    const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
    const MACROS = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *" };
    const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12, MONTHS], [0, 7, DAYS]];
    const pad = (n) => (n < 10 ? "0" : "") + n;

    function number(text, field) {
      const names = field[2] || [];
      const at = names.map((n) => n.slice(0, 3).toLowerCase()).indexOf(text.toLowerCase());
      const n = at !== -1 ? at + (field[0] || 0) : /^\d{1,2}$/.test(text) ? Number(text) : NaN;
      if (!(n >= field[0] && n <= field[1])) throw new Error(text);
      return n;
    }
    // One field as the list of numbers it means.
    function read(text, field) {
      const out = {};
      text.split(",").forEach((part) => {
        const m = /^(\*|\w+)(?:-(\w+))?(?:\/(\d{1,2}))?$/.exec(part);
        if (!m || (m[1] === "*" && m[2]) || m[3] === "0" || m[3] === "00") throw new Error(part);
        const from = m[1] === "*" ? field[0] : number(m[1], field);
        const to = m[1] === "*" ? field[1] : m[2] ? number(m[2], field) : m[3] ? field[1] : from;
        if (to < from) throw new Error(part);
        for (let n = from; n <= to; n += Number(m[3] || 1)) out[field[2] === DAYS ? n % 7 : n] = true;
      });
      return Object.keys(out).map(Number).sort((a, b) => a - b);
    }
    // 1, 2, 3, 5 as "Monday–Wednesday, Friday"
    function say(list, name) {
      const runs = [];
      list.forEach((n) => {
        const last = runs[runs.length - 1];
        if (last && last[1] === n - 1) last[1] = n;
        else runs.push([n, n]);
      });
      return runs.map((r) => name(r[0]) + (r[1] > r[0] ? (r[1] > r[0] + 1 ? "–" : ", ") + name(r[1]) : "")).join(", ");
    }
    // With both days given, either one is enough; not if one of the fields starts with *, as */2 does.
    const eitherDay = (parts) => parts[2].charAt(0) !== "*" && parts[4].charAt(0) !== "*";
    function explain(text, lists) {
      const parts = text.split(" ");
      const every = (i, unit, all) => { // */40 is no "every 40 minutes": it runs at :00 and :40, then at :00 again
        const step = /^\*(?:\/(\d+))?$/.exec(parts[i]);
        return step && all % Number(step[1] || 1) === 0 ? "every " + (step[1] && step[1] !== "1" ? step[1] + " " + unit + "s" : unit) : null;
      };
      const minutes = lists[0];
      const hours = lists[1];
      let out;
      if (minutes.length * hours.length <= 6) out = "At " + [].concat.apply([], hours.map((h) => minutes.map((m) => pad(h) + ":" + pad(m)))).join(", ");
      else out = (every(0, "minute", 60) || "at minute " + say(minutes, String)) + (parts[1] === "*" ? "" : ", " + (every(1, "hour", 24) || "in the hours " + say(hours, (h) => pad(h) + ":00")));
      if (parts[2] !== "*") out += ", on day " + say(lists[2], String) + " of the month";
      if (parts[4] !== "*") out += (parts[2] === "*" ? ", on " : eitherDay(parts) ? " or on " : " and only on ") + say(lists[4], (n) => DAYS[n]);
      if (parts[3] !== "*") out += ", in " + say(lists[3], (n) => MONTHS[n - 1]);
      return out.charAt(0).toUpperCase() + out.slice(1);
    }
    // What a clock shows is kept as the UTC time that looks like it: Date.UTC(2024, 6, 1, 12) is noon on 1 July, wherever that is.
    /** The phone's own time zone. */
    const HERE = {
      shown: (ms) => { const t = new Date(ms); return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()); },
      when: (clock) => { const t = new Date(clock); return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes()).getTime(); },
    };
    /** Another one by its name, like Asia/Tokyo; throws when there is none. */
    function zone(name) {
      const format = new Intl.DateTimeFormat("en-US", { timeZone: name, hour12: false, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
      const shown = (ms) => {
        const n = format.format(new Date(ms)).match(/\d+/g).map(Number); // month, day, year, hour, minute
        return Date.UTC(n[2], n[0] - 1, n[1], n[3] % 24, n[4]);
      };
      const when = (clock) => { // off by the zone's offset, looked up at about that time and then exactly there
        const about = clock - (shown(clock) - clock);
        return clock - (shown(about) - about);
      };
      if (!(Math.abs(shown(Date.now()) - Date.now()) < 27 * 3600000)) throw new Error("unusable"); // no zone is further off
      return { name: format.resolvedOptions().timeZone || name, shown: shown, when: when };
    }
    function nextRuns(text, lists, count, place) {
      const parts = text.split(" ");
      const has = (i, n) => lists[i].indexOf(n) !== -1;
      const now = place.shown(Date.now());
      const DAY = 86400000;
      const out = [];
      let day = now - now % DAY;
      for (let i = 0; i < 366 * 8 + 3 && out.length < count; i++, day += DAY) { // eight years: 29 February can be that far
        const date = new Date(day);
        const inMonth = has(2, date.getUTCDate());
        const inWeek = has(4, date.getUTCDay());
        if (!has(3, date.getUTCMonth() + 1) || !(eitherDay(parts) ? inMonth || inWeek : inMonth && inWeek)) continue;
        lists[1].forEach((h) => lists[0].forEach((m) => {
          const clock = day + (h * 60 + m) * 60000;
          if (out.length >= count || clock <= now) return;
          const at = place.when(clock);
          if (place.shown(at) === clock) out.push({ at: at, clock: clock }); // an hour the clocks skip doesn't run
        }));
      }
      return out;
    }
    const clockText = (ms) => { const t = new Date(ms); return DAYS[t.getUTCDay()].slice(0, 3) + " " + t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate()) + " " + pad(t.getUTCHours()) + ":" + pad(t.getUTCMinutes()); };
    api.discord.addCommand({
      name: "cron", description: "Explain a cron schedule",
      options: [
        { name: "expression", description: "30 9 * * MON-FRI or @daily", required: true },
        { name: "timezone", description: "Like Asia/Tokyo; your phone's if left out" },
        { name: "count", description: "How many runs, up to 10; 5 if left out", type: "number" },
        { name: "send", description: "Send the answer", type: "switch" },
      ],
      run(args) {
        const given = String(args.expression).trim().replace(/\s+/g, " ");
        const text = MACROS[given.toLowerCase()] || given;
        let lists;
        try {
          if (text.length > 200 || text.split(" ").length !== 5) throw new Error("not five fields");
          lists = text.split(" ").map((part, i) => read(part, FIELDS[i]));
        } catch (_) {
          return { local: "Can't read `" + given.slice(0, 100) + "`. A schedule has five fields: minute, hour, day of the month, month, weekday." };
        }
        const wanted = String(args.timezone || "").trim();
        let place = HERE;
        if (wanted) {
          try {
            place = zone(wanted);
          } catch (_) {
            return { local: "Can't tell the time in “" + wanted.slice(0, 50) + "”. Give a time zone like Europe/Berlin or Asia/Tokyo." };
          }
        }
        const count = args.count === undefined || args.count === null ? 5 : Math.min(10, Math.max(1, Math.floor(Number(args.count)) || 1));
        const runs = nextRuns(text, lists, count, place);
        const stamp = (run) => "<t:" + Math.round(run.at / 1000) + ":F>";
        const next = place === HERE ? "Next: " + runs.map(stamp).join(", ") : "Next in " + place.name + ":\n" + runs.map((run) => "- " + clockText(run.clock) + ", " + stamp(run)).join("\n");
        const out = "`" + given + "`: " + explain(text, lists) + "\n" + (runs.length ? next : "It never runs: there is no such day.");
        return args.send ? out : { local: out };
      },
    });
  },
});
