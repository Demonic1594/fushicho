typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-run-code-blocks",
  name: "Run code blocks",
  description: "Runs the code in a message at Compiler Explorer and shows what it prints.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Run Code Blocks", by: ["adrian"] },
  settings: { items: [{ type: "info", title: "Where it runs", description: "On the servers of godbolt.org, never on your phone. Only the code you choose Run code on is sent there." }] },
  start(api) {
    const d = api.discord;
    const PLACE = "https://godbolt.org/api/";
    const MOST = 1500;
    const NAMES = {};
    "py python python3>python js javascript>javascript ts typescript>typescript rs rust>rust go golang>go c h>c cpp c++ cc cxx hpp>c++ cs csharp c#>csharp java>java kt kotlin>kotlin swift>swift rb ruby>ruby lua>lua hs haskell>haskell zig>zig"
      .replace(/([^>]+)>(\S+)\s?/g, (all, names, language) => { names.split(" ").forEach((n) => { NAMES[n] = language; }); return ""; });
    let compilers = null; // asked for once
    function first(text) {
      const FENCE = /```([\w+#-]{1,20})[^\S\n]*\n([\s\S]*?)```/g;
      let m;
      while ((m = FENCE.exec(String(text || "")))) {
        const name = m[1].toLowerCase();
        if (Object.prototype.hasOwnProperty.call(NAMES, name) && m[2].trim()) return { language: NAMES[name], code: m[2] };
      }
      return null;
    }
    function compilerOf(language) {
      if (!compilers) compilers = d.fetchJson(PLACE + "languages?fields=id,defaultCompiler", { headers: { Accept: "application/json" } });
      return compilers.then((list) => {
        const hit = list.filter((l) => l.id === language)[0];
        if (!hit || !hit.defaultCompiler) throw new Error("it has nothing for " + language);
        return hit.defaultCompiler;
      }, (e) => { compilers = null; throw e; });
    }
    const textOf = (lines) => (lines || []).map((l) => String(l.text || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")).join("\n");
    function run(block) {
      api.ui.toast("Running the " + block.language + " code…");
      return compilerOf(block.language).then((compiler) => d.fetchJson(PLACE + "compiler/" + encodeURIComponent(compiler) + "/compile", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ source: block.code, options: { compilerOptions: { executorRequest: true }, filters: { execute: true }, tools: [] } }),
      })).then((r) => {
        const built = r.didExecute !== false || !(r.buildResult || {}).code;
        const text = (built ? [textOf(r.stdout), textOf(r.stderr)].filter(Boolean).join("\n") : textOf(r.buildResult.stderr)).trim();
        const shown = text.slice(0, MOST) || "(It printed nothing.)";
        const title = !built ? "It could not be built" : r.timedOut ? "It took too long" : r.code ? "It stopped with code " + r.code : "Output";
        return d.confirm({ title: title, body: shown, confirm: "Copy", cancel: "Close" }).then((yes) => { if (yes) d.copy(shown); });
      }).then(undefined, (e) => { api.ui.toast("The code could not be run: " + e.message); });
    }
    d.addMessageAction({ label: "Run code", icon: "PlayIcon", show: (m) => !!first(m.content), run: (m) => run(first(m.content)) });
  },
});
