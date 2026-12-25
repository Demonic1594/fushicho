typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-calendar-files",
  name: "Calendar files",
  description: "Shows what is in calendar files (.ics) people send, and makes one with /event.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Calendar Files", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const MOST = 256 * 1024;
    const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
    const calendars = (m) => (m.attachments || []).filter((a) => /\.ics$/i.test(a.filename || "") || /^text\/calendar/.test(a.content_type || ""));
    const pad = (n) => (n < 10 ? "0" : "") + n;

    // ------------------------------------------------------------- reading
    const unescaped = (text) => text.replace(/\\([\\;,nN])/g, (all, c) => (c === "n" || c === "N" ? "\n" : c));
    /** "20260301T180000Z" (this phone's time), "20260301T180000" (the time as written) or "20260301". */
    function dateOf(value) {
      const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/.exec(value || "");
      if (!m) return null;
      const n = m.slice(1, 7).map((v) => Number(v || 0));
      return { day: !m[4], at: m[7] ? new Date(Date.UTC(n[0], n[1] - 1, n[2], n[3], n[4])) : new Date(n[0], n[1] - 1, n[2], n[3], n[4]) };
    }
    function read(text) {
      const events = [];
      let now = null;
      text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).forEach((line) => { // long lines go on in the next, after a space
        if (line === "BEGIN:VEVENT") events.push(now = {});
        else if (line === "END:VEVENT") now = null;
        const m = now && /^([A-Z-]+)([^:]*):(.*)$/.exec(line);
        if (!m || m[1] === "BEGIN" || now[m[1]]) return;
        now[m[1]] = m[3];
        const zone = /TZID=([^;:]+)/.exec(m[2]);
        if (zone && m[1] === "DTSTART") now.zone = zone[1].replace(/"/g, "");
      });
      return events;
    }
    function when(event) {
      const from = dateOf(event.DTSTART);
      const to = dateOf(event.DTEND);
      if (!from) return "";
      const day = (x) => x.getDate() + " " + MONTHS[x.getMonth()] + " " + x.getFullYear();
      if (from.day) return day(from.at);
      const time = (x) => pad(x.getHours()) + ":" + pad(x.getMinutes());
      const end = !to || to.day ? "" : " – " + (day(to.at) === day(from.at) ? "" : day(to.at) + ", ") + time(to.at);
      return day(from.at) + ", " + time(from.at) + end + (event.zone && !/Z$/.test(event.DTSTART) ? " (" + event.zone + ")" : "");
    }
    d.addMessageAction({
      label: "Show event", icon: "CalendarIcon", show: (m) => calendars(m).length > 0,
      run(m) {
        const file = calendars(m)[0];
        return d.fetchText(file.url, { limit: MOST }).then((text) => {
          const events = read(text);
          const e = events[0];
          if (!e) return api.ui.toast("There is no event in that file");
          const body = [when(e), e.LOCATION && unescaped(e.LOCATION), e.DESCRIPTION && "\n" + unescaped(e.DESCRIPTION).slice(0, 600), events.length > 1 && "\nand " + (events.length - 1) + " more in this file"].filter(Boolean).join("\n");
          return d.confirm({ title: unescaped(e.SUMMARY || "Event"), body: body, confirm: "Add to calendar", cancel: "Close" }).then((yes) => { if (yes) d.openUrl(file.url); });
        });
      },
    });

    // ------------------------------------------------------------- writing
    const escaped = (text) => String(text).replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
    const stamp = (x) => x.toISOString().replace(/[-:]|\.\d+/g, "");
    function startOf(text) {
      const m = /^\s*(?:(\d{4})-(\d\d?)-(\d\d?)[ T]+)?(\d\d?):(\d\d)\s*$/.exec(text || "");
      if (!m || m[4] > 23 || m[5] > 59) return null;
      const today = new Date();
      return m[1] ? new Date(m[1], m[2] - 1, m[3], m[4], m[5]) : new Date(today.getFullYear(), today.getMonth(), today.getDate(), m[4], m[5]);
    }
    d.addCommand({
      name: "event", description: "Attaches a calendar invite to your next message",
      options: [
        { name: "title", description: "What it is", required: true },
        { name: "start", description: "15:30 for today, or 2026-05-01 15:30", required: true },
        { name: "minutes", description: "How long it takes, 60 if left out", type: "number" },
        { name: "location", description: "Where it is" },
      ],
      run(args, at) {
        const from = startOf(args.start);
        if (!from) return { local: "Write the start as 15:30 (today) or 2026-05-01 15:30." };
        const minutes = Number(args.minutes) > 0 ? Number(args.minutes) : 60;
        const now = new Date();
        const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fushicho//Calendar files//EN", "BEGIN:VEVENT", "UID:" + now.getTime() + "@fushicho", "DTSTAMP:" + stamp(now), "DTSTART:" + stamp(from), "DTEND:" + stamp(new Date(from.getTime() + minutes * 60000)),
          "SUMMARY:" + escaped(args.title)].concat(args.location ? ["LOCATION:" + escaped(args.location)] : [], ["END:VEVENT", "END:VCALENDAR", ""]).join("\r\n");
        const files = d.props("writeFile", "clearFolder");
        const uploads = d.props("addFile", "popFirstFile");
        if (!files || !uploads) return { local: "This Discord version can't attach files that way." };
        const name = (String(args.title).replace(/[\x00-\x1f\\/:*?"<>|;,.]+/g, "").trim().slice(0, 60) || "event") + ".ics";
        return files.writeFile("cache", "fushicho-event-" + now.getTime() + ".ics", text, "utf8").then((uri) => {
          uploads.addFile({ channelId: at.channelId, draftType: 0, file: { id: "fushicho-" + now.getTime(), uri: uri, originalUri: uri, filename: name, mimeType: "text/calendar", platform: 0 } });
          api.ui.toast("Added " + name);
        });
      },
    });
  },
});
