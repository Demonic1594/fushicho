// The plugin library (plugins/library): one file per plugin, in a folder per
// client it is modelled on.
//
//   node scripts/library.mjs   checks every file and writes index.json (what
//                              the app browses) and README.md (what people do)
//
// The build also takes the files named in builtin.json into the core, through
// the module "fushicho:builtins" (src/library/builtins.ts).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { checkHermesSyntax } from "./check-syntax.mjs";

export const libraryRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "plugins", "library");
export const CLIENTS = {
  vencord: { name: "Vencord", home: "https://github.com/Vendicated/Vencord" },
  equicord: { name: "Equicord", home: "https://github.com/Equicord/Equicord" },
  aliucord: { name: "Aliucord", home: "https://github.com/Aliucord/plugins" },
  bluecord: { name: "Bluecord", home: "https://github.com/bluemods/Bluecord" },
  unbound: { name: "Unbound", home: "https://github.com/unbound-mod/client" },
};
const MAX_BYTES = 256 * 1024;

/** Runs a plugin file with nothing but a register function, as the core does. */
function definitionOf(code, file) {
  const found = [];
  vm.runInNewContext(code, { fushicho: { plugins: { register: (def) => found.push(def) } } }, { filename: file });
  if (found.length !== 1) throw new Error(file + ": registers " + found.length + " plugins, needs exactly one");
  return found[0];
}

/** Every plugin of the library, checked. Throws with all problems at once. */
export function readLibrary() {
  const builtIn = JSON.parse(readFileSync(join(libraryRoot, "builtin.json"), "utf8"));
  const problems = [];
  const plugins = [];
  for (const client of Object.keys(CLIENTS)) {
    const dir = join(libraryRoot, client);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) {
      const at = client + "/" + file;
      const code = readFileSync(join(dir, file), "utf8");
      const need = (ok, what) => { if (!ok) problems.push(at + ": " + what); };
      const text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\r\n]/.test(v);
      let def;
      try {
        def = definitionOf(code, at);
      } catch (e) {
        problems.push(at + ": " + e.message);
        continue;
      }
      const o = def.origin || {};
      need(def.id === client + "-" + file.slice(0, -3), "its id must be " + client + "-" + file.slice(0, -3) + ", not " + def.id);
      need(/^[a-z]+(-[a-z0-9]+)+$/.test(def.id) && def.id.length <= 64, "id: lower-case words joined by -");
      need(text(def.name, 40), "name: 1-40 characters");
      need(text(def.description, 160), "description: 1-160 characters");
      need(/^\d+\.\d+\.\d+$/.test(def.version || ""), "version like 1.0.0");
      need(o.client === client && text(o.plugin, 60), "origin: { client, plugin }");
      need(Array.isArray(o.by) && o.by.length > 0 && o.by.every((b) => text(b, 40)), "origin.by: who made the original");
      need(o.differs === undefined || text(o.differs, 400), "origin.differs: at most 400 characters");
      need(typeof def.start === "function", "start(api)");
      need(Buffer.byteLength(code) <= MAX_BYTES, "larger than 256 KiB");
      checkHermesSyntax(code).forEach((p) => problems.push(at + ": " + p));
      plugins.push({
        file: at, code, settings: def.settings !== undefined,
        entry: {
          id: def.id, name: def.name, description: def.description, client, original: o.plugin, by: Array.from(o.by || []), differs: o.differs || "",
          version: def.version, api: def.api || 1, size: Buffer.byteLength(code), sha256: createHash("sha256").update(code).digest("hex"),
        },
        builtIn: builtIn.includes(def.id),
      });
    }
  }
  for (const id of builtIn) if (!plugins.some((p) => p.entry.id === id)) problems.push("builtin.json: there is no plugin " + id);
  if (problems.length) throw new Error("plugins/library:\n  " + problems.join("\n  "));
  return plugins;
}

export function buildIndex() {
  const plugins = readLibrary();
  const json = "{\n\"format\": 1,\n\"plugins\": [\n" + plugins.map((p) => JSON.stringify(p.builtIn ? { ...p.entry, builtIn: true } : p.entry)).join(",\n") + "\n]\n}\n";
  const cell = (s) => s.replace(/\|/g, "\\|");
  const readme = `# Plugin library

${plugins.length} plugins written for Fushicho after ones people know from other Discord
clients. In the app: Settings > Fushicho > Plugins > Plugin library. There you
browse them by the client they come from and get the ones you want; nothing
else is downloaded.

Each one is Fushicho's own code. It does what the original does, and no code
was copied; the original's authors are named next to it and have no part in
this version. How a plugin is made, and what is known about the Discord parts
they use: [docs/plugin-library.md](../../docs/plugin-library.md).

**Built in** means it is part of the app already and only needs turning on.

> [!WARNING]
> Each was run inside the real code of Discord 357.17 on a PC, without a server
> or a screen; not all of them were tried on a phone yet. When a
> Discord version moved something a plugin needs, that plugin logs a warning
> and does nothing.
${Object.keys(CLIENTS).map((c) => {
    const own = plugins.filter((p) => p.entry.client === c);
    return own.length ? `
## After ${CLIENTS[c].name} (${own.length})

[${CLIENTS[c].name}](${CLIENTS[c].home})

| Plugin | What it does | Original | Made by |
|---|---|---|---|
${own.map((p) => `| [${cell(p.entry.name)}](${p.file})${p.builtIn ? " **Built in**" : ""} | ${cell(p.entry.description)}${p.entry.differs ? "<br>*Different here:* " + cell(p.entry.differs) : ""} | ${cell(p.entry.original)} | ${cell(p.entry.by.join(", "))} |`).join("\n")}
` : "";
  }).join("")}
This file and \`index.json\` are made by \`node core/scripts/library.mjs\`.
`;
  return { json, readme, count: plugins.length };
}

/** esbuild: the built-in plugins as the module "fushicho:builtins". */
export function builtinsPlugin() {
  return {
    name: "fushicho-builtins",
    setup(build) {
      build.onResolve({ filter: /^fushicho:builtins$/ }, (a) => ({ path: a.path, namespace: "fushicho-builtins" }));
      build.onLoad({ filter: /.*/, namespace: "fushicho-builtins" }, () => ({
        loader: "js",
        contents: "export const SOURCES = [\n" + readLibrary().filter((p) => p.builtIn).map((p) => {
          const { api, size, sha256, ...facts } = p.entry;
          return JSON.stringify({ ...facts, settings: p.settings }).slice(0, -1) + ", run: function (fushicho) {\n" + p.code + "\n} }";
        }).join(",\n") + "\n];\n",
      }));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = buildIndex();
  writeFileSync(join(libraryRoot, "index.json"), out.json);
  writeFileSync(join(libraryRoot, "README.md"), out.readme);
  console.log("plugins/library: " + out.count + " plugins, index.json and README.md written");
}
