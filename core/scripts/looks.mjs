// The lists behind Settings > Fushicho > Looks (looks/): themes, fonts and
// icon packs that other people publish. Only links are kept here, no theme,
// font or picture.
//
//   node scripts/looks.mjs   reads looks/sources.json, asks for every file in
//                            it, and writes index.json and icons/<pack>.json
//
// Fonts and icons are pinned to a commit, and fonts to a SHA-256 as well: what
// the app gets is what was looked at. Themes follow their authors' updates.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { definitions, discordRaw } from "../test/helpers/colors.mjs";
import { loadSrc } from "../test/helpers/unit.mjs";

export const looksRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "looks");
const RAW = "https://raw.githubusercontent.com/";
const WEIGHTS = { Thin: 100, ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 };

async function get(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (i === 3) throw new Error(url + ": " + r.status);
    await new Promise((done) => setTimeout(done, 1000 * 2 ** i));
  }
}

/** The weights a variable font has, from its fvar table; null for one weight only. */
export function weightsOf(font) {
  for (let i = 0; i < font.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    if (font.toString("latin1", at, at + 4) !== "fvar") continue;
    const table = font.readUInt32BE(at + 8);
    const axes = table + font.readUInt16BE(table + 4);
    for (let a = 0; a < font.readUInt16BE(table + 8); a++) {
      const axis = axes + a * font.readUInt16BE(table + 10);
      if (font.toString("latin1", axis, axis + 4) === "wght") return [font.readInt32BE(axis + 4) / 65536, font.readInt32BE(axis + 12) / 65536];
    }
  }
  return null;
}

async function facesOf(f, commit) {
  let faces = f.faces;
  if (f.google) {
    const meta = (await get(RAW + "google/fonts/" + commit + "/" + f.google + "/METADATA.pb")).toString();
    faces = [...new Set([...meta.matchAll(/filename: "([^"]+)"/g)].map((m) => m[1]))].map((file) => {
      const style = (/-([A-Za-z]+)(?:\[|\.)/.exec(file) || ["", "Regular"])[1];
      return { style, url: RAW + "google/fonts/" + commit + "/" + f.google + "/" + encodeURIComponent(file), weight: WEIGHTS[style.replace("Italic", "") || "Regular"], italic: style.endsWith("Italic") };
    }).filter((x) => !f.take || f.take.includes(x.style));
    if (f.take && faces.length !== f.take.length) throw new Error(f.id + ": not all of " + f.take + " exist");
  }
  return Promise.all(faces.map(async (x) => {
    const font = await get(x.url);
    if (!["00010000", "4f54544f"].includes(font.toString("hex", 0, 4))) throw new Error(x.url + " is not a font");
    const w = weightsOf(font) || [x.weight, x.weight];
    const file = f.id + "/" + (w[0] < w[1] ? "all" : w[0]) + (x.italic ? "-italic" : "") + (/\.otf$/.test(x.url) ? ".otf" : ".ttf");
    return { url: x.url, file, size: font.length, sha256: createHash("sha256").update(font).digest("hex"), min: w[0], max: w[1], ...(x.italic ? { italic: true } : {}) };
  }));
}

/** What a pack replaces: names by folder and by how their files end ("@2x.png"), the sharpest file of each. */
export function filesOf(paths) {
  const best = new Map();
  for (const path of paths) {
    const m = /^(?:(.*)\/)?([^/,@]+?)(@(\d(?:\.\d)?)x)?\.(png|webp)$/.exec(path);
    if (!m || m[2].startsWith(".")) continue;
    const key = (m[1] || "") + "/" + m[2];
    const scale = Number(m[4] || 1);
    if (!best.has(key) || best.get(key).scale < scale) best.set(key, { folder: m[1] || "", name: m[2], scale, end: (m[3] || "") + "." + m[5] });
  }
  const out = {};
  for (const x of [...best.values()].sort((a, b) => (a.folder + "/" + a.name < b.folder + "/" + b.name ? -1 : 1))) {
    ((out[x.folder] ||= {})[x.end] ||= []).push(x.name);
  }
  for (const folder of Object.values(out)) for (const end of Object.keys(folder)) folder[end] = folder[end].join(",");
  return out;
}

/** A theme's background and accent as the app shows them; throws for a theme it can't read. */
async function colorsOf(json) {
  const { readTheme, buildColors } = await loadSrc("src/themes/colors.ts");
  const theme = readTheme(json);
  const { colors, problem } = buildColors(theme, "darker", definitions(), discordRaw());
  if (problem) throw new Error(theme.name + ": " + problem);
  return [colors.CHANNEL_BACKGROUND_DEFAULT, colors.TEXT_LINK].map((c) => c.slice(0, 7).toLowerCase());
}

/** Three pictures of a pack, for the list. */
export function samplesOf(files, base) {
  const out = [];
  for (const name of ["BellIcon", "SettingsIcon", "ChatIcon", "FriendsIcon", "MicrophoneIcon", "PencilIcon", "TrashIcon"]) {
    for (const [folder, ends] of Object.entries(files)) {
      const end = Object.keys(ends).find((e) => ends[e].split(",").includes(name));
      if (end && out.length < 3 && !out.some((u) => u.includes("/" + name))) out.push(base + (folder && folder + "/") + name + end);
    }
  }
  return out;
}

function git(...args) {
  const r = spawnSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

async function main() {
  const sources = JSON.parse(readFileSync(join(looksRoot, "sources.json"), "utf8"));
  const themes = await Promise.all(sources.themes.map(async (t) => ({ ...t, colors: await colorsOf(JSON.parse(await get(t.url))) })));
  const fonts = [];
  for (const f of sources.fonts) {
    fonts.push({ id: f.id, name: f.name, about: f.about, use: f.use, licence: f.licence || f.google.split("/")[0].toUpperCase(), faces: await facesOf(f, sources.googleFonts) });
  }
  const work = mkdtempSync(join(tmpdir(), "looks-"));
  const icons = [];
  try {
    mkdirSync(join(looksRoot, "icons"), { recursive: true });
    for (const p of sources.icons) {
      const dir = join(work, p.repo.replace("/", "_"));
      // Only the names: --filter=blob:none leaves the pictures on the server.
      if (!icons.some((x) => x.repo === p.repo)) git("clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", "https://github.com/" + p.repo, dir);
      const commit = git("-C", dir, "rev-parse", "HEAD");
      const files = filesOf(git("-C", dir, "ls-tree", "-r", "--name-only", "HEAD", p.at).split("\n").map((x) => x.slice(p.at.length)));
      const text = JSON.stringify({ v: 1, base: RAW + p.repo + "/" + commit + "/" + p.at, files }) + "\n";
      writeFileSync(join(looksRoot, "icons", p.id + ".json"), text);
      icons.push({ id: p.id, name: p.name, about: p.about, by: p.by, from: p.from, repo: p.repo, size: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), samples: samplesOf(files, RAW + p.repo + "/" + commit + "/" + p.at) });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  writeFileSync(join(looksRoot, "index.json"), JSON.stringify({ v: 1, themes, fonts, icons }, null, 1) + "\n");
  console.log("looks: " + sources.themes.length + " themes, " + fonts.length + " fonts, " + icons.length + " icon packs");
}
if (process.argv[1] && basename(process.argv[1]) === "looks.mjs") await main();
