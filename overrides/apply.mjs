#!/usr/bin/env node
// Builds the right-click "Move to «Space»" overrides from the installed Herdr's own files.
//
//   node overrides/apply.mjs            build (again after a Herdr upgrade) and show the layout
//   node overrides/apply.mjs --check    OK <version> | STALE … (exit 1) | NONE
//   node overrides/apply.mjs --remove   remove everything the build made, show Herdr's layout
//
// Herdr restores an edited shipped file at its next start, so nothing shipped is ever written.
// The build copies the shipped menu mod, the main layout's tab-bar mod and the main layout
// under new names, patches them at the anchors in patches.mjs, and switches to the copy.
// A source that is not as installed, or an anchor that does not match once, stops the build
// before anything is written. Every path is inside the Herdr home: HERDR_APP_HOME, as the app.

import { execFileSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LAYOUT, MENU, MENU_FILES, MENU_HUNKS, STAMP_ANCHOR, SUFFIX, TABBAR_ANCHOR, TABBAR_HUNKS,
} from "./patches.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const MENU_TO = MENU + SUFFIX;
const LAYOUT_TO = LAYOUT + SUFFIX;
const META = "overrides.json";
// gpui-shell writes these editor helpers into a mod folder when it loads the mod.
const HELPERS = new Set(["gpui-kit.d.ts", "jsconfig.json"]);

class Stop extends Error {}
const stop = (msg) => { throw new Stop(msg); };

// The app's own rule (mods.rs app_dir).
export function appHome(env = process.env) {
  if (env.HERDR_APP_HOME) return env.HERDR_APP_HOME;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
}

// FNV-1a 64, as installed.json stores it.
export function fnv(bytes) {
  let h = 0xcbf29ce484222325n;
  for (const b of bytes) h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return h.toString(16).padStart(16, "0");
}

// A layout's installed.json fingerprints: compact JSON with sorted keys ("json"), and the
// same with `options` in file order ("json_ordered", 0.1.20). Whole floats print as ints in
// both serde_json after normalize and JS.
export function layoutFingerprints(text) {
  let value;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return [fnv(Buffer.from(text))];
  }
  const canon = (v, sorted = true) => {
    if (Array.isArray(v)) return `[${v.map((x) => canon(x)).join(",")}]`;
    if (v && typeof v === "object") {
      const keys = sorted ? Object.keys(v).sort() : Object.keys(v);
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
    }
    return JSON.stringify(v);
  };
  const sorted = canon(value);
  const ordered = value.options && typeof value.options === "object" && !Array.isArray(value.options)
    ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${k === "options" ? canon(value.options, false) : canon(value[k])}`).join(",")}}`
    : sorted;
  return [fnv(Buffer.from(sorted)), fnv(Buffer.from(ordered))];
}

function layoutAsInstalled(text, entry) {
  const [sorted, ordered] = layoutFingerprints(text);
  if (!entry) return false;
  if (entry.json_ordered) return entry.json_ordered === (ordered ?? sorted);
  return entry.json === sorted || entry.json === ordered;
}

// Files of a folder, relative, without dotfiles.
function walk(dir, root = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) walk(path, root, out);
    else out.push(relative(root, path).split("\\").join("/"));
  }
  return out;
}

const count = (text, anchor) => text.split(anchor).length - 1;
const readJson = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null);
const sameJson = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

// A shipped mod as Herdr installed it (mods.rs as_shipped): every listed file unchanged, none added.
function shippedFiles(home, installed, name) {
  const listed = installed[name];
  const dir = join(home, "mods", name);
  if (!listed || !existsSync(dir)) stop(`mods/${name}: not a shipped mod in ${home}`);
  const found = walk(dir).filter((f) => !HELPERS.has(f) || f in listed);
  const extra = found.filter((f) => !(f in listed));
  const files = {};
  for (const [file, hash] of Object.entries(listed)) {
    const path = join(dir, file);
    const bytes = existsSync(path) ? readFileSync(path) : null;
    if (!bytes || fnv(bytes) !== hash) {
      stop(`mods/${name}/${file} is not as installed (edited, or Herdr has not restarted since its update)`);
    }
    files[file] = bytes;
  }
  if (extra.length) stop(`mods/${name} has files Herdr did not install: ${extra.join(", ")}`);
  return files;
}

function patch(path, text, hunks) {
  for (const h of hunks) {
    const n = count(text, h.anchor);
    if (n !== 1) stop(`${path}: anchor ${JSON.stringify(h.anchor)} found ${n} times, want 1`);
    text = text.replace(h.anchor, () => h.replace);
  }
  return text;
}

// A copy under a new name, rewritten as `mod.clone` does (mods.rs clone_mod_at), then patched.
function cloneMod(from, to, files, hunks, version) {
  const out = {};
  for (const [file, bytes] of Object.entries(files)) {
    let text = bytes.toString("utf8");
    if (!Buffer.from(text).equals(bytes)) {
      out[file] = bytes;
      continue;
    }
    text = text.replaceAll(`mods/${from}/`, `mods/${to}/`)
      .replaceAll(`"mods/${from}"`, `"mods/${to}"`)
      .replaceAll(`'mods/${from}'`, `'mods/${to}'`);
    for (const key of ["mod", '"mod"', "'mod'"]) {
      for (const space of ["", " "]) {
        for (const q of ['"', "'"]) text = text.replaceAll(`${key}:${space}${q}${from}${q}`, `${key}:${space}${q}${to}${q}`);
      }
    }
    if (file === "main.js") text = patch(`mods/${from}/main.js`, text, hunks);
    if (file.endsWith(".js")) {
      const changes = file === "main.js" ? hunks.map((h) => h.name).join("; ") : "none besides the name";
      text = `// Generated by herdr-move-tab (overrides/apply.mjs) from Herdr ${version}, mod "${from}"\n`
        + `// (Apache-2.0, https://github.com/herdrdev/herdr-app). Changes: renamed to "${to}"; ${changes}.\n`
        + `// Do not edit: run \`node overrides/apply.mjs\` to rebuild it.\n${text}`;
    }
    if (file === "mod.json") {
      text = JSON.stringify({ ...JSON.parse(text), cloned_from: { name: from, version } }, null, 2);
    }
    out[file] = Buffer.from(text);
  }
  if (!out["main.js"]) stop(`mods/${from} has no main.js`);
  return out;
}

// Every object in the layout that names a mod.
function modHolders(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => modHolders(n, out));
  else if (node && typeof node === "object") {
    if (typeof node.mod === "string") out.push(node);
    Object.values(node).forEach((n) => modHolders(n, out));
  }
  return out;
}

// Everything the build writes, in memory. Nothing is read from or written to the app's state.
export function build(home, version) {
  if (!existsSync(join(home, "mods/move-tab/mod.json"))) {
    stop(`mods/move-tab is not installed in ${home}; install the move-tab mod first (see README)`);
  }
  const installed = readJson(join(home, "installed.json")) ?? stop(`no installed.json in ${home}`);
  const layoutPath = join(home, "layouts", `${LAYOUT}.json`);
  const layoutText = existsSync(layoutPath) ? readFileSync(layoutPath, "utf8") : stop(`no layouts/${LAYOUT}.json in ${home}`);
  if (!layoutAsInstalled(layoutText, installed[`layout:${LAYOUT}`])) {
    stop(`layouts/${LAYOUT}.json is not as installed (edited, or Herdr has not restarted since its update)`);
  }
  const layout = JSON.parse(layoutText.replace(/^\uFEFF/, ""));
  const holders = modHolders(layout);
  const tabbars = [...new Set(holders.map((h) => h.mod))].filter((name) => {
    const main = join(home, "mods", name, "main.js");
    return name !== MENU && installed[name] && existsSync(main) && count(readFileSync(main, "utf8"), TABBAR_ANCHOR) > 0;
  });
  if (tabbars.length !== 1) {
    stop(`layouts/${LAYOUT}.json: ${tabbars.length} mods (${tabbars.join(", ") || "none"}) open the tab menu with ${JSON.stringify(TABBAR_ANCHOR)}, want 1`);
  }
  const tabbar = tabbars[0];
  const tabbarTo = tabbar + SUFFIX;
  const tabbarNodes = holders.filter((h) => h.mod === tabbar);
  if (tabbarNodes.length !== 1) stop(`layouts/${LAYOUT}.json uses ${tabbar} in ${tabbarNodes.length} places, want 1`);

  const menu = cloneMod(MENU, MENU_TO, shippedFiles(home, installed, MENU), MENU_HUNKS, version);
  for (const [from, to] of Object.entries(MENU_FILES)) {
    let text = readFileSync(join(REPO, from), "utf8");
    if (to === "move-tab-menu.js") {
      text = patch(from, text, [{ anchor: STAMP_ANCHOR, replace: `const STAMP = ${JSON.stringify({ version })};` }]);
    }
    menu[to] = Buffer.from(text);
  }
  const bar = cloneMod(tabbar, tabbarTo, shippedFiles(home, installed, tabbar), TABBAR_HUNKS, version);

  tabbarNodes[0].mod = tabbarTo;
  layout.cloned_from = { name: LAYOUT, version };
  const meta = {
    version, tabbar, mods: [MENU_TO, tabbarTo], layout: LAYOUT_TO,
    sources: Object.fromEntries([MENU, tabbar, `layout:${LAYOUT}`].map((k) => [k, installed[k]])),
  };
  menu[META] = Buffer.from(JSON.stringify(meta, null, 2) + "\n");
  return { meta, mods: { [MENU_TO]: menu, [tabbarTo]: bar }, layout: JSON.stringify(layout, null, 2) + "\n" };
}

const generatedMeta = (home) => readJson(join(home, "mods", MENU_TO, META));
const layoutFile = (home) => join(home, "layouts", `${LAYOUT_TO}.json`);

// Whether the home already holds exactly this build.
function current(home, out, old) {
  if (!old || !sameJson(old.mods, out.meta.mods)) return false;
  if (!existsSync(layoutFile(home)) || readFileSync(layoutFile(home), "utf8") !== out.layout) return false;
  return Object.entries(out.mods).every(([name, files]) => {
    const dir = join(home, "mods", name);
    if (!existsSync(dir)) return false;
    const found = walk(dir).filter((f) => !HELPERS.has(f));
    return found.length === Object.keys(files).length
      && found.every((f) => files[f] && readFileSync(join(dir, f)).equals(files[f]));
  });
}

// The running app for this home, if any: `herdr-app` talks to $HERDR_APP_HOME/herdr-app.sock.
// HERDR_APP_BIN picks another herdr-app binary (to check against a Herdr not yet restarted into).
function herdr(home, args) {
  return execFileSync(process.env.HERDR_APP_BIN || "herdr-app", args, {
    env: { ...process.env, HERDR_APP_HOME: home }, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"],
  });
}
function appStatus(home) {
  if (!existsSync(join(home, "herdr-app.sock"))) return null;
  try {
    return JSON.parse(herdr(home, ["status"]));
  } catch {
    return null;
  }
}
function showLayout(home, name) {
  const status = appStatus(home);
  if (!status || status.layout === name) return false;
  herdr(home, ["do", "layout.switch", JSON.stringify({ name })]);
  return true;
}

function herdrVersion(home) {
  if (process.env.HERDR_VERSION) return process.env.HERDR_VERSION;
  const out = herdr(home, ["--version"]).trim();
  return out.split(/\s+/).pop() || stop(`cannot read the Herdr version from "${out}"`);
}

function runBuild(home) {
  const version = herdrVersion(home);
  const out = build(home, version);
  const old = generatedMeta(home);
  const names = `${out.meta.mods.join(", ")}, layouts/${LAYOUT_TO}.json`;
  if (current(home, out, old)) {
    console.log(`${names} for Herdr ${version}`);
    console.log(showLayout(home, LAYOUT_TO) ? "unchanged, switched" : "unchanged");
    return;
  }

  // Stage and check every mod before the first write to the home.
  const stage = mkdtempSync(join(home, ".move-tab-stage-"));
  const undo = [];
  try {
    for (const [name, files] of Object.entries(out.mods)) {
      for (const [file, bytes] of Object.entries(files)) {
        mkdirSync(join(stage, name, file, ".."), { recursive: true });
        writeFileSync(join(stage, name, file), bytes);
      }
      try {
        herdr(home, ["check", join(stage, name)]);
      } catch (err) {
        stop(`herdr-app check failed for the generated ${name}:\n${String(err.stderr || err.stdout || err.message).trim()}`);
      }
    }

    const aside = join(stage, ".old");
    mkdirSync(aside);
    const put = (path, make) => {
      const kept = join(aside, String(undo.length));
      if (existsSync(path)) {
        renameSync(path, kept);
        undo.push(() => { rmSync(path, { recursive: true, force: true }); renameSync(kept, path); });
      } else {
        undo.push(() => rmSync(path, { recursive: true, force: true }));
      }
      make?.(path);
    };
    const first = !old;
    for (const name of Object.keys(out.mods)) put(join(home, "mods", name), (p) => renameSync(join(stage, name), p));
    mkdirSync(join(home, "layouts"), { recursive: true });
    put(layoutFile(home), (p) => writeFileSync(p, out.layout));
    // Names the old build made and this one does not (the old tab bar after an upgrade).
    for (const name of (old?.mods ?? []).filter((n) => !out.meta.mods.includes(n))) {
      put(join(home, "mods", name));
      put(join(home, "data", name));
    }
    if (first) {
      // Start the copies with the shipped ones' state, as layout.clone does.
      const copy = (from, to, what) => {
        if (!existsSync(from)) return console.log(`note: no ${what} to copy (${relative(home, from)})`);
        if (existsSync(to)) return;
        put(to, (p) => { mkdirSync(join(p, ".."), { recursive: true }); copyFileSync(from, p); });
      };
      copy(join(home, "data", out.meta.tabbar, "store.json"), join(home, "data", out.meta.mods[1], "store.json"), "tab-bar store");
      copy(join(home, "layouts/.state", `${LAYOUT}.json`), join(home, "layouts/.state", `${LAYOUT_TO}.json`), "layout state");
    }
  } catch (err) {
    for (const back of undo.reverse()) back();
    rmSync(stage, { recursive: true, force: true });
    throw err instanceof Stop ? err : new Stop(`${err.message}`);
  }
  rmSync(stage, { recursive: true, force: true });

  console.log(`${names} for Herdr ${version}`);
  if (readJson(join(home, "settings.json"))?.layouts?.[LAYOUT]) {
    console.log(`note: layout options chosen for "${LAYOUT}" in settings.json must be picked again for "${LAYOUT_TO}"`);
  }
  console.log(showLayout(home, LAYOUT_TO) ? "switched" : "written");
}

function runCheck(home) {
  const meta = generatedMeta(home);
  if (!meta) return console.log("NONE");
  const installed = readJson(join(home, "installed.json")) ?? {};
  const changed = Object.keys(meta.sources).filter((k) => !sameJson(installed[k] ?? null, meta.sources[k]));
  const missing = [...meta.mods.map((n) => `mods/${n}`), `layouts/${LAYOUT_TO}.json`].filter((p) => !existsSync(join(home, p)));
  if (!changed.length && !missing.length) return console.log(`OK ${meta.version}`);
  const why = [changed.length && `changed since the build: ${changed.join(", ")}`, missing.length && `missing: ${missing.join(", ")}`];
  console.log(`STALE built for Herdr ${meta.version}; ${why.filter(Boolean).join("; ")}. Run node overrides/apply.mjs`);
  process.exitCode = 1;
}

function runRemove(home) {
  const meta = generatedMeta(home);
  if (!meta) return console.log("NONE");
  if (showLayout(home, LAYOUT)) console.log(`switched to ${LAYOUT}`);
  const ours = (path) => readJson(path)?.cloned_from;
  if (existsSync(layoutFile(home)) && ours(layoutFile(home))) rmSync(layoutFile(home));
  rmSync(join(home, "layouts/.state", `${LAYOUT_TO}.json`), { force: true });
  // The menu last: it holds the record of what was built.
  for (const name of [...meta.mods].reverse()) {
    const dir = join(home, "mods", name);
    if (existsSync(dir) && ours(join(dir, "mod.json"))) rmSync(dir, { recursive: true });
    rmSync(join(home, "data", name), { recursive: true, force: true });
  }
  console.log(`removed ${meta.mods.join(", ")}, layouts/${LAYOUT_TO}.json`);
}

if (import.meta.main) {
  const home = appHome();
  const mode = process.argv[2];
  try {
    if (!existsSync(home) || !statSync(home).isDirectory()) stop(`no Herdr home at ${home}`);
    if (mode === "--check") runCheck(home);
    else if (mode === "--remove") runRemove(home);
    else if (mode === undefined) runBuild(home);
    else stop(`unknown argument ${mode}; use --check, --remove or nothing`);
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    console.error(`${err.message}\nnothing changed`);
    process.exitCode = 1;
  }
}
