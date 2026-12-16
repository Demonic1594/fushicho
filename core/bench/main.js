import { benchFinders } from "./finders.js";
import { benchSha } from "./sha.js";
import { benchStorage } from "./storage.js";

/* global __BENCH_OPTS__, print */
const opts = __BENCH_OPTS__;
const out = function (s) {
  if (typeof print === "function") print(s);
  else console.log(s);
};

(async function () {
  const res = {};
  if (opts.suites.indexOf("finders") !== -1) res.finders = await benchFinders(opts);
  if (opts.suites.indexOf("storage") !== -1) res.storage = await benchStorage(opts);
  if (opts.suites.indexOf("sha") !== -1) res.sha = benchSha(opts);
  out(JSON.stringify(res));
})().catch(function (e) {
  out(JSON.stringify({ error: String(e && e.stack ? e.stack : e) }));
});
