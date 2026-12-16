import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSrc } from "./helpers/unit.mjs";

// Our own snippets in the shapes plugins use (no third-party plugin code).
const TOKEN_USE = `(function(){var s=vendetta.metro.findByStoreName("AuthenticationStore");return s.getToken()})()`;
const NETWORK = `fetch("https://api.example.net/v1/items?x=1").then(r=>r.json());new WebSocket("wss://live.example.net:8443/s");`;
const NATIVE = `const {NativeModules:n}=vendetta.metro.common.ReactNative;n.DCDFileManager.writeFile("documents","a.txt","x","utf8");`;
const EVALS = `eval(code); var f = new Function("a", "return a");`;
const PLAIN = `return {onLoad(){vendetta.logger.log("hi")},onUnload(){}}`;

test("each kind of use is one plain line naming what was found, then how it was found", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  assert.deepEqual(scanUses(TOKEN_USE), [
    "Reads your Discord login token (getToken, AuthenticationStore)",
    "Found by searching the code's text. Hidden or obfuscated code doesn't show here, so this list can't tell you a plugin is safe.",
  ]);
  assert.deepEqual(scanUses(NETWORK).slice(0, 2), [
    "Makes its own network requests (fetch, WebSocket)",
    "Names these web hosts: api.example.net, live.example.net",
  ]);
  assert.deepEqual(scanUses(NATIVE).slice(0, 1), ["Uses Android native modules directly (NativeModules, file manager module)"]);
  assert.deepEqual(scanUses(EVALS).slice(0, 1), ["Builds and runs code at run time (eval, new Function)"]);
  const all = scanUses([TOKEN_USE, NETWORK, NATIVE, EVALS].join(";"));
  assert.equal(all.length, 6);
  assert.deepEqual(all.map((l) => l.split(" (")[0].split(":")[0]), [
    "Reads your Discord login token", "Makes its own network requests", "Uses Android native modules directly",
    "Builds and runs code at run time", "Names these web hosts", "Found by searching the code's text. Hidden or obfuscated code doesn't show here, so this list can't tell you a plugin is safe.",
  ]);
});

test("code that mentions none of them gets one line that says so, without calling it safe", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  const lines = scanUses(PLAIN);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /found no login token use, network requests, web hosts, native modules or run-time code/);
  assert.match(lines[0], /doesn't mean the plugin is safe/);
  assert.deepEqual(scanUses(""), []);
  assert.deepEqual(scanUses(undefined), []);
});

test("look-alikes don't count: other eval-like names, a token word, a method named fetchSomething", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  const lines = scanUses(`obj.eval(x); myeval(y); retrieval(z); const tokenCount = 1; api.fetchMessages(); const getTokens = 2; "AuthenticationStoreX";`);
  assert.equal(lines.length, 1, lines.join(" | "));
});

test("web hosts: lower case, each once, in order, at most 8 shown with a count of the rest", async () => {
  const { hostsIn, scanUses, MAX_HOSTS } = await loadSrc("src/compat/uses.ts");
  assert.deepEqual(hostsIn(`"https://A.Example.com/x" 'http://b.example.org' \`https://a.example.com:443/y\` https://c.example.io, "wss://d.example.dev"`),
    ["a.example.com", "b.example.org", "c.example.io", "d.example.dev"]);
  assert.deepEqual(hostsIn(`"https://localhost/x" "https://10.0.0.1/" "ftp://e.example.com" "https://f.example"`), ["f.example"]);
  const many = Array.from({ length: 11 }, (_, i) => `"https://h${i}.example.com/"`).join(";");
  assert.equal(MAX_HOSTS, 8);
  assert.equal(scanUses(many)[0], "Names these web hosts: h0.example.com, h1.example.com, h2.example.com, h3.example.com, h4.example.com, h5.example.com, h6.example.com, h7.example.com and 3 more");
});

test("a 2 MB plugin is scanned quickly", async () => {
  const { scanUses } = await loadSrc("src/compat/uses.ts");
  const big = ("var a" + "b".repeat(80) + "=1;\n").repeat(24000) + "https://" + "x.".repeat(5000) + "com";
  const t0 = Date.now();
  scanUses(big);
  assert.ok(Date.now() - t0 < 1500, "took " + (Date.now() - t0) + " ms");
});
