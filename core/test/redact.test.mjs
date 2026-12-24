import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSrc } from "./helpers/unit.mjs";

// Made-up values in the shapes the scrubber looks for (none of them is real).
const USER_ID = "123456789012345678";
const TOKEN = Buffer.from(USER_ID).toString("base64").replace(/=+$/, "") + ".GxYz12.abcDEFghiJKLmnoPQRstuVWXyz0123456789_-";
const NEW_TOKEN = "MTA5ODc2NTQzMjEwOTg3NjU0MzI.Gq9Zx_.Zm9vYmFyYmF6cXV4cXV1eHF1dXpxdXV4cXV1eA";
const MFA = "mfa." + "A1b2C3d4E5f6".repeat(7);
const WEBHOOK_TOKEN = "Xy9_abcDEF0123456789ghijKLMNOpqrstUVWxyz-ABCDEFGHijklmnopQRSTuvwx01";
const SHA = "3f2a9c0d4b1e8f7a6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b";

async function R() {
  return (await loadSrc("src/redact.ts")).redactText;
}

test("Discord tokens are replaced, in every shape and context", async () => {
  const redact = await R();
  for (const [input, want] of [
    [TOKEN, "<token>"],
    [NEW_TOKEN, "<token>"],
    [MFA, "<token>"],
    ["token is " + TOKEN + " ok", "token is <token> ok"],
    ["Authorization: " + TOKEN, "Authorization: <token>"],
    ["Authorization: Bot " + TOKEN, "Authorization: <token>"],
    ["header Bearer " + NEW_TOKEN, "header <token>"],
    ['{"token":"' + TOKEN + '","x":1}', '{"token":"<token>","x":1}'],
    ["(" + TOKEN + ")", "(<token>)"],
    ["'" + MFA + "'", "'<token>'"],
  ]) {
    assert.equal(redact(input), want, input);
  }
});

test("values of secret keys are replaced (key=value, key: value, JSON, headers)", async () => {
  const redact = await R();
  for (const [input, want] of [
    ["password=hunter2", "password=<redacted>"],
    ["PASSWORD: hunter2 next", "PASSWORD: <redacted> next"],
    ['{"password":"hunter2","user":"x"}', '{"password":"<redacted>","user":"x"}'],
    ["Authorization: Basic dXNlcjpwYXNz", "Authorization: <redacted>"],
    ["authorization=abc123; other=1", "authorization=<redacted>; other=1"],
    ["api_key=AKIA1234", "api_key=<redacted>"],
    ["apiKey: 'zzz'", "apiKey: '<redacted>'"],
    ["client_secret=s3cr3t&x=1", "client_secret=<redacted>&x=1"],
    ["refresh_token: r1", "refresh_token: <redacted>"],
    ["access-token=a1", "access-token=<redacted>"],
    ["secret = topsecret", "secret = <redacted>"],
    ["cookie: a=b", "cookie: <redacted>"],
    ["session_id=99", "session_id=<redacted>"],
  ]) {
    assert.equal(redact(input), want, input);
  }
});

test("words that only mention a token, and ordinary log lines, stay as they are", async () => {
  const redact = await R();
  for (const line of [
    "[Fushicho:vendetta] plugin x: getToken was read",
    "[Fushicho] tweak noTrack: found xhr (React Native's XMLHttpRequest module)",
    "tokens found: none",
    "the token store (TokenStore) is used",
    "12:01:02.345 I [Fushicho] core 0.1.0 loaded (loader 0.1.0, safe mode off)",
    "Discord 357.17 (357017), Hermes 0.12.0 (bytecode 96)",
    "startupTimings: loader +0 ms, core +12 ms, ready +2345 ms",
    "sha256 " + SHA,
    "plugins/vd-cool-plugin-a1b2c3.js",
    "users/@me and @everyone",
    "at onReady (/data/user/0/com.discord/files/fushicho/fushicho.js:2:1234)",
    "Partly active: 1 of 4 (missing: analyticsHandler, metrics)",
    "time 1734312345678 ms",
  ]) {
    assert.equal(redact(line), line);
  }
});

test("emails are replaced", async () => {
  const redact = await R();
  assert.equal(redact("mail me at jane.doe+fushicho@example.co.uk please"), "mail me at <email> please");
  assert.equal(redact("<a.b@c-d.io>"), "<<email>>");
  assert.equal(redact('{"email":"x_y@mail.example.com"}'), '{"email":"<email>"}');
  assert.equal(redact("user@localhost"), "user@localhost", "no top-level domain: not an address");
});

test("links lose their user name, password, query and fragment but keep scheme, host and path", async () => {
  const redact = await R();
  for (const [input, want] of [
    ["https://user:pa55@example.com/a/b", "https://<credentials>@example.com/a/b"],
    ["https://cdn.example.com/x.png?token=abc&size=64", "https://cdn.example.com/x.png?<query>"],
    ["https://example.com/page#access_token=abc", "https://example.com/page#<fragment>"],
    ["https://a@b@discord.com/api", "https://<credentials>@discord.com/api"],
    ["wss://gateway.discord.gg/?encoding=json&v=10", "wss://gateway.discord.gg/?<query>"],
    ["GET https://discord.com/api/v9/users/@me 200", "GET https://discord.com/api/v9/users/@me 200"],
    ["(see https://example.com/docs.)", "(see https://example.com/docs.)"],
    ['"url":"https://x.example/y?q=1"', '"url":"https://x.example/y?<query>"'],
    ["https://example.com/?", "https://example.com/?"],
    ["https://raw.githubusercontent.com/someone/plugins/main/cool/", "https://raw.githubusercontent.com/someone/plugins/main/cool/"],
  ]) {
    assert.equal(redact(input), want, input);
  }
});

test("secret path segments (webhook tokens) go; IDs in paths become <id>; hashes stay", async () => {
  const redact = await R();
  assert.equal(redact("https://discord.com/api/webhooks/" + USER_ID + "/" + WEBHOOK_TOKEN),
    "https://discord.com/api/webhooks/<id>/<secret>");
  assert.equal(redact("https://discord.com/channels/" + USER_ID + "/1234567890123456789"),
    "https://discord.com/channels/<id>/<id>");
  assert.equal(redact("https://example.com/files/" + SHA + ".js"), "https://example.com/files/" + SHA + ".js");
  assert.equal(redact("https://example.com/" + SHA), "https://example.com/" + SHA, "a hex hash is not a secret");
  assert.equal(redact("https://example.com/a-perfectly_normal-long-plugin-name/"), "https://example.com/a-perfectly_normal-long-plugin-name/");
});

test("long numeric IDs (16 to 21 digits) go; shorter numbers stay", async () => {
  const redact = await R();
  assert.equal(redact("user " + USER_ID + " in channel 98765432109876543"), "user <id> in channel <id>");
  assert.equal(redact("<@" + USER_ID + "> said hi"), "<@<id>> said hi");
  assert.equal(redact('{"id":"' + USER_ID + '","guild_id":1234567890123456789}'), '{"id":"<id>","guild_id":<id>}');
  assert.equal(redact("version 357017, 1734312345678 ms, 123456789012345 (15 digits)"), "version 357017, 1734312345678 ms, 123456789012345 (15 digits)");
  assert.equal(redact("1234567890123456789012 (22 digits)"), "1234567890123456789012 (22 digits)");
});

test("scrubbing twice gives the same text, and odd input doesn't throw", async () => {
  const redact = await R();
  const text = [
    "Authorization: " + TOKEN,
    "https://u:p@example.com/a?b=c#d",
    "mail jane@example.com",
    "id " + USER_ID,
    "password=x",
    "https://discord.com/api/webhooks/" + USER_ID + "/" + WEBHOOK_TOKEN,
  ].join("\n");
  const once = redact(text);
  assert.equal(redact(once), once);
  for (const v of ["", undefined, null, 5, {}]) assert.doesNotThrow(() => redact(v));
  assert.equal(redact(""), "");
  assert.equal(redact(undefined), "");
  // No secret survives anywhere in the scrubbed text.
  for (const secret of [TOKEN, "jane@example.com", USER_ID, WEBHOOK_TOKEN, "b=c", "u:p@"]) assert.ok(!once.includes(secret), secret);
});

test("a big log is scrubbed quickly (no slow regular expressions)", async () => {
  const redact = await R();
  const line = "12:00:00.000 I [Fushicho:vendetta] plugin x: GET https://cdn.example.com/a/b.png?x=1 for " + USER_ID + " " + "a".repeat(200) + "\n";
  const big = line.repeat(400) + "x".repeat(50000) + "@" + "y".repeat(50000);
  const t0 = Date.now();
  const out = redact(big);
  assert.ok(Date.now() - t0 < 1000, "took " + (Date.now() - t0) + " ms");
  assert.ok(!out.includes(USER_ID));
});

test("a webhook token is removed also when punctuation follows the link, or the link has no scheme", async () => {
  const redact = await R();
  const hook = "https://discord.com/api/webhooks/" + USER_ID + "/" + WEBHOOK_TOKEN;
  for (const [input, want] of [
    ["post failed: " + hook + ".", "post failed: https://discord.com/api/webhooks/<id>/<secret>."],
    ["post failed: " + hook + ", retrying", "post failed: https://discord.com/api/webhooks/<id>/<secret>, retrying"],
    ["[hook](" + hook + ")", "[hook](https://discord.com/api/webhooks/<id>/<secret>)"],
    ["discord.com/api/webhooks/" + USER_ID + "/" + WEBHOOK_TOKEN, "discord.com/api/webhooks/<id>/<secret>"],
    ["webhooks/" + USER_ID + "/" + WEBHOOK_TOKEN.toLowerCase().replace(/[0-9]/g, "a"), "webhooks/<id>/<secret>"],
  ]) {
    assert.equal(redact(input), want, input);
    assert.equal(redact(redact(input)), redact(input));
  }
  // A long file name with a dot in a link is a name, not a secret.
  assert.equal(redact("https://example.com/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789.js"), "https://example.com/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789.js");
});

test("a Bearer token of any shape and secret keys with a word in front (authToken, csrf_token) are removed", async () => {
  const redact = await R();
  for (const [input, want] of [
    ["header Bearer ya29.a0AfH6SMBx-abcdefghijklmnop_QRS", "header Bearer <redacted>"],
    ["Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345", "Authorization: <redacted>"],
    ["authToken: abcdef123", "authToken: <redacted>"],
    ['{"pushToken":"fcm:aa-bb"}', '{"pushToken":"<redacted>"}'],
    ["csrf_token=zz9", "csrf_token=<redacted>"],
    ["userPassword = hunter2", "userPassword = <redacted>"],
  ]) {
    assert.equal(redact(input), want, input);
    assert.equal(redact(want), want, "twice: " + want);
  }
  // Words around those names, without a value, stay.
  for (const line of ["Bearer token missing", "tokenCount: 5", "getToken was read", "the TokenStore is used", "maxTokens=1000"]) {
    assert.equal(redact(line), line);
  }
});

test("a whole secret goes, also with spaces, quotes or escapes in it, and in JSON inside a log line", async () => {
  const redact = await R();
  for (const [input, want] of [
    ['{"password":"my secret pass","user":"x"}', '{"password":"<redacted>","user":"x"}'],
    ['{"password":"pa\\"ss word","user":"x"}', '{"password":"<redacted>","user":"x"}'],
    ['{"password":"ends in \\\\","user":"x"}', '{"password":"<redacted>","user":"x"}'],
    ["password='it is' ok", "password='<redacted>' ok"],
    ["password='it's mine' ok", "password='<redacted>' ok"],
    ['password="cut off in the mid', 'password="<redacted>'],
    // JSON.stringify of text that is JSON itself, once and twice.
    ['body "{\\"password\\":\\"hunter2 x\\",\\"n\\":1}"', 'body "{\\"password\\":\\"<redacted>\\",\\"n\\":1}"'],
    ['"\\\\\\"token\\\\\\":\\\\\\"abc def\\\\\\",1"', '"\\\\\\"token\\\\\\":\\\\\\"<redacted>\\\\\\",1"'],
    ['"sent password=hunter2","n":1', '"sent password=<redacted>","n":1'],
    ['{\\"msg\\":\\"password=hunter2\\"}', '{\\"msg\\":\\"password=<redacted>\\"}'],
    // Lists and objects under a secret key.
    ['{"token":["abc","d e"],"n":1}', '{"token":<redacted>,"n":1}'],
    ['{"password":{"old":"b }c","new":["d"]},"n":1}', '{"password":<redacted>,"n":1}'],
    ['{\n  "secret": [\n    "abc"\n  ],\n  "n": 1\n}', '{\n  "secret": <redacted>,\n  "n": 1\n}'],
    // Nothing there to hide.
    ['{"token":"","n":1}', '{"token":"","n":1}'],
  ]) {
    assert.equal(redact(input), want, input);
    assert.equal(redact(want), want, "twice: " + want);
  }
});

test("every cookie of a Cookie header goes, and an Authorization header with parameters", async () => {
  const redact = await R();
  for (const [input, want] of [
    ["Cookie: a=b; __dcfduid=abcdef123; locale=en\nnext line", "Cookie: <redacted>\nnext line"],
    ["set-cookie: sid=1; Path=/, other=22; Secure", "set-cookie: <redacted>"],
    ["curl -H 'Cookie: sid=1; tok=22' https://example.com/a", "curl -H 'Cookie: <redacted>' https://example.com/a"],
    ['{"h":["Cookie: sid=1; tok=22","x"]}', '{"h":["Cookie: <redacted>","x"]}'],
    ['{"cookies":"sid=1; tok=22","n":1}', '{"cookies":"<redacted>","n":1}'],
    ['{"set-cookie":["sid=1; Path=/","tok=22"],"n":1}\nnext', '{"set-cookie":<redacted>\nnext'],
    ['"set-cookie": [\n  "sid=1",\n  "tok=22"\n],\n"n": 1', '"set-cookie": <redacted>\n"n": 1'],
    ['authorization: Digest username="bob", response="abc"\nnext', "authorization: <redacted>\nnext"],
    ["Authorization: Basic dXNlcjpwYXNz -> 401", "Authorization: <redacted> -> 401"],
  ]) {
    assert.equal(redact(input), want, input);
    assert.equal(redact(want), want, "twice: " + want);
  }
});

test("more names of secrets: several words in front, captcha keys, sign-in tickets, private keys and passphrases", async () => {
  const redact = await R();
  for (const [input, want] of [
    ["my_app_bot_token=abc", "my_app_bot_token=<redacted>"],
    ["two-factor-auth-token: abc", "two-factor-auth-token: <redacted>"],
    ['{"captcha_key":"P1_ey.x","ticket":"abc.def"}', '{"captcha_key":"<redacted>","ticket":"<redacted>"}'],
    ["private_key=abc", "private_key=<redacted>"],
    ["passphrase: abc", "passphrase: <redacted>"],
  ]) {
    assert.equal(redact(input), want, input);
    assert.equal(redact(want), want, "twice: " + want);
  }
});

test("text made to slow the scrubber down is still scrubbed quickly", async () => {
  const redact = await R();
  for (const [name, text] of [
    ["open lists", "token:[".repeat(20000)],
    ["open strings", 'token:"'.repeat(20000)],
    ["backslashes", "token=" + "\\".repeat(100000)],
    ["escaped quotes", "token=\"" + '\\"'.repeat(100000)],
    ["words and dashes", "a-b_".repeat(50000)],
    ["cookies", 'x"cookie: a '.repeat(20000)],
  ]) {
    const t0 = Date.now();
    redact(text);
    assert.ok(Date.now() - t0 < 1000, name + " took " + (Date.now() - t0) + " ms");
  }
});

test("an ID next to an underscore goes too; digits inside a hash or a longer word stay", async () => {
  const redact = await R();
  for (const [input, want] of [
    ["saved guild_" + USER_ID, "saved guild_<id>"],
    [USER_ID + "_large.png", "<id>_large.png"],
    ["key a_" + USER_ID + "_98765432109876543", "key a_<id>_<id>"],
    ["sha a" + USER_ID + "f", "sha a" + USER_ID + "f"],
  ]) {
    assert.equal(redact(input), want, input);
    assert.equal(redact(want), want, "twice: " + want);
  }
});

test("a token the log cut off in its last part goes; a file name of the same shape stays", async () => {
  const redact = await R();
  const start = TOKEN.slice(0, TOKEN.lastIndexOf(".") + 1);
  for (const rest of ["", "abc", "abcDEFghiJKLmnoPQRstuVWX"]) {
    assert.equal(redact("got " + start + rest + " [cut]"), "got <token> [cut]");
    assert.equal(redact("got " + start + rest + "…"), "got <token>…");
  }
  assert.equal(redact("at SettingsOverviewScreen.native.tsx:12"), "at SettingsOverviewScreen.native.tsx:12");
});
