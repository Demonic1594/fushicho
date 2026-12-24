typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-cron-explainer",
  name: "Cron explainer",
  description: "/cron 30 9 * * MON-FRI says when that runs, and its next five runs.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Cron Explainer", by: ["adrian"], differs: "Reads schedules in your phone's time zone only." },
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
    function nextRuns(text, lists) {
      const parts = text.split(" ");
      const has = (i, n) => lists[i].indexOf(n) !== -1;
      const now = Date.now();
      const day = new Date();
      day.setHours(0, 0, 0, 0);
      const out = [];
      for (let i = 0; i < 366 * 8 + 3 && out.length < 5; i++, day.setDate(day.getDate() + 1)) { // eight years: 29 February can be that far
        const inMonth = has(2, day.getDate());
        const inWeek = has(4, day.getDay());
        if (!has(3, day.getMonth() + 1) || !(eitherDay(parts) ? inMonth || inWeek : inMonth && inWeek)) continue;
        lists[1].forEach((h) => lists[0].forEach((m) => {
          const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
          if (out.length < 5 && at.getTime() > now && at.getHours() === h) out.push(at); // an hour the clocks skip doesn't run
        }));
      }
      return out;
    }
    api.discord.addCommand({
      name: "cron", description: "Explain a cron schedule",
      options: [
        { name: "expression", description: "30 9 * * MON-FRI or @daily", required: true },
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
        const runs = nextRuns(text, lists);
        const out = "`" + given + "`: " + explain(text, lists) + "\n" + (runs.length ? "Next: " + runs.map((at) => "<t:" + Math.round(at.getTime() / 1000) + ":F>").join(", ") : "It never runs: there is no such day.");
        return args.send ? out : { local: out };
      },
    });
  },
});
