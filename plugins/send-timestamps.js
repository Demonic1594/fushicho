/*
 * Send timestamps — write a time in backticks, like `18:30` or `6:30 PM`, and
 * everyone sees it in their own time zone. It becomes Discord's own timestamp
 * (<t:1735669800:t>) for the next time your clock shows that time: later
 * today, or tomorrow when it has passed.
 *
 * How: before Discord's sendMessage(channelId, message) runs, the plugin
 * rewrites message.content. Only a code span that holds nothing but a time is
 * changed; other code, ``code`` and ```code blocks``` stay as written, and so
 * do messages you edit.
 *
 * Idea: SendTimestamps from Vencord (desktop, GPL-3.0). Its behaviour in short,
 * none of its code; its date picker is not part of this plugin.
 *   https://github.com/Vendicated/Vencord/tree/main/src/plugins/sendTimestamps
 * Target module: the export with `sendMessage` and `editMessage`, as in
 * clean-links.js.
 *
 * UNVERIFIED ON THE CURRENT DISCORD BUILD. If the module never appears, this
 * plugin does nothing.
 */
(function () {
  "use strict";

  if (typeof fushicho === "undefined" || !fushicho.plugins) return;

  var TIME_RE = /^(\d{1,2}):([0-5]\d)(?: ?([ap])m)?$/i;

  // "18:30" as { hours, minutes }, or null when it isn't a time.
  function parseTime(text) {
    var m = TIME_RE.exec(text);
    if (!m) return null;
    var hours = Number(m[1]);
    var minutes = Number(m[2]);
    if (m[3]) {
      if (hours < 1 || hours > 12) return null;
      hours = (hours % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    } else if (hours === 24 && minutes === 0) {
      hours = 0;
    } else if (hours > 23) {
      return null;
    }
    return { hours: hours, minutes: minutes };
  }

  // The next moment this phone's clock shows the time, in seconds. setDate, not
  // 24 hours: a day with a clock change is shorter or longer.
  function nextSeconds(time) {
    var d = new Date();
    d.setHours(time.hours, time.minutes, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return Math.round(d.getTime() / 1000);
  }

  // A code span ends at the next run of as many backticks as it starts with.
  // Read run by run: one pattern for the whole span needs 17 seconds for a
  // message of 4000 backticks.
  function withTimestamps(text) {
    var parts = text.split(/(`+)/); // text, backticks, text, backticks, …
    var out = parts[0];
    var i = 1;
    while (i < parts.length) {
      var end = i + 2;
      while (end < parts.length && parts[end] !== parts[i]) end += 2;
      if (end >= parts.length) { // never closed: ordinary text
        out += parts[i] + parts[i + 1];
        i += 2;
        continue;
      }
      var inner = parts.slice(i + 1, end).join("");
      var time = parts[i] === "`" ? parseTime(inner) : null;
      out += (time ? "<t:" + nextSeconds(time) + ":t>" : parts[i] + inner + parts[end]) + parts[end + 1];
      i = end + 2;
    }
    return out;
  }

  fushicho.plugins.register({
    id: "send-timestamps",
    name: "Send timestamps",
    description: "Write a time in backticks, like `18:30`, and everyone sees it in their own time zone.",
    version: "0.1.0",
    authors: ["Fushicho"],

    start: function (api) {
      api.metro.waitFor(api.metro.filters.byProps("sendMessage", "editMessage"), function (messages) {
        if (typeof messages.sendMessage !== "function") {
          api.log.warn("sendMessage is not a function on this Discord version; nothing patched");
          return;
        }
        api.patcher.before(messages, "sendMessage", function (args) {
          var message = args[1];
          if (message && typeof message.content === "string" && message.content.indexOf("`") !== -1) {
            message.content = withTimestamps(message.content);
          }
        });
        api.log.info("turning times in backticks into timestamps");
      });
    },

    stop: function () {
      // The patch and the pending wait are undone by the core.
    },
  });
})();
