#!/usr/bin/env node
// Builds the right-click "Move to «Space»" overrides from the installed Herdr's own files, and,
// with the sleep-tab mod installed, the "Sleep" row and the tab bar's "Sleeping N" chip, and with
// the tab-status mod installed, the "Status" row, the tab mark and the status chip.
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
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LAYOUT, MENU, MENU_FILES, MENU_HUNKS, RENAME_FILES, RENAME_MENU_HUNKS, RENAME_TABBAR_HUNKS, SLEEP_MENU_FILES, SLEEP_MENU_HUNKS, SLEEP_TABBAR_HUNKS, STAMP_ANCHOR,
  STATUS_MENU_FILES, STATUS_MENU_HUNKS, STATUS_TABBAR_FILES, STATUS_TABBAR_HUNKS, SUFFIX,
  TABBAR_ANCHOR, TABBAR_FILES, TABBAR_HUNKS,
} from "./patches.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const MENU_TO = MENU + SUFFIX;
const LAYOUT_TO = LAYOUT + SUFFIX;
const META = "overrides.json";
const STAGE = ".move-tab-stage-";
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
  if (!entry) return false;
  const [sorted, ordered = sorted] = layoutFingerprints(text);
  if (entry.json_ordered) return entry.json_ordered === ordered;
  return entry.json === sorted || entry.json === ordered;
}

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
      text = `// Generated by herdr-mods (overrides/apply.mjs) from Herdr ${version}, mod "${from}"\n`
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

function modHolders(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => modHolders(n, out));
  else if (node && typeof node === "object") {
    if (typeof node.mod === "string") out.push(node);
    Object.values(node).forEach((n) => modHolders(n, out));
  }
  return out;
}

// Optional user file in the Herdr home, applied at every build:
//   "layout_blocks": {"<block id>": {"mod": "<name>", "props": {…}}} gives a block of the generated
//     layout to another installed mod (a sidebar mod, for one);
//   "add_blocks": {"<new id>": {"into": "<row or column id>", "after": "<child id>", "mod": "<name>",
//     "props": {…}, "px": 340, "padding": [0, 8]}} adds a mod block ("after" optional: last child).
// Anything in it that cannot apply stops the build before the first write.
export const USER_FILE = "herdr-mods.json";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const NAME = /^[A-Za-z0-9_][\w.-]*$/;
const isPx = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;

function nodesIn(n, out = []) {
  if (Array.isArray(n)) n.forEach((x) => nodesIn(x, out));
  else if (n && typeof n === "object") {
    if (typeof n.type === "string" && typeof n.id === "string") out.push(n);
    Object.values(n).forEach((x) => nodesIn(x, out));
  }
  return out;
}

// The checks every entry shares: an installed mod folder, and props as an object.
function modContent(home, spec, no) {
  const { mod, props } = spec;
  if (typeof mod !== "string" || !NAME.test(mod)) no(`"mod" must be a mod folder name, got ${JSON.stringify(mod)}`);
  if (props !== undefined && !isObject(props)) no(`"props" must be an object`);
  if (!existsSync(join(home, "mods", mod, "mod.json"))) no(`no mods/${mod}/mod.json`);
  return { mod, ...(props ? { props } : {}) };
}

function addBlocks(home, layout, adds, bad) {
  if (!isObject(adds)) bad(`"add_blocks" must be an object`);
  const keys = ["into", "after", "mod", "props", "px", "padding"];
  const notes = [];
  for (const [id, spec] of Object.entries(adds)) {
    const no = (why) => bad(`add_blocks ${JSON.stringify(id)}: ${why}`);
    if (!NAME.test(id)) no("the block id must be a plain name");
    if (!isObject(spec)) no(`want {"into": "<row or column id>", "mod": "<mod folder name>", "px": <pixels>}`);
    const extra = Object.keys(spec).filter((k) => !keys.includes(k));
    if (extra.length) no(`unknown key ${JSON.stringify(extra[0])}, use ${keys.map((k) => `"${k}"`).join(", ")}`);
    const content = modContent(home, spec, no);
    if (!isPx(spec.px)) no(`"px" must be a number of pixels, 0 or more`);
    const { padding } = spec;
    if (padding !== undefined && !isPx(padding) && !(Array.isArray(padding) && padding.length === 2 && padding.every(isPx))) {
      no(`"padding" must be a number or [vertical, horizontal]`);
    }
    // Looked up again each time: an earlier entry can add or remove nodes.
    const nodes = nodesIn(layout);
    if (nodes.some((n) => n.id === id)) no(`the id is already used in layouts/${LAYOUT}.json`);
    const into = nodes.filter((n) => n.id === spec.into);
    if (into.length !== 1) no(`"into" ${JSON.stringify(spec.into)} found ${into.length} times in layouts/${LAYOUT}.json, want 1`);
    if (!["row", "column"].includes(into[0].type) || !Array.isArray(into[0].children)) no(`"into" must be a row or a column`);
    const children = into[0].children;
    let at = children.length;
    if (spec.after !== undefined) {
      at = children.findIndex((c) => c?.id === spec.after) + 1;
      if (at === 0) no(`"after" ${JSON.stringify(spec.after)} is not a child of "${spec.into}"`);
    }
    children.splice(at, 0, { id, type: "block", content, size: { px: spec.px }, ...(padding !== undefined ? { padding } : {}) });
    notes.push(`${USER_FILE}: block "${id}" with mod ${content.mod} added to "${spec.into}"`);
  }
  return notes;
}

function swapBlocks(home, layout, keep) {
  const notes = [];
  const path = join(home, USER_FILE);
  if (!existsSync(path)) return notes;
  const bad = (why) => stop(`${USER_FILE}: ${why}. Fix it or delete it, then run this again`);
  let user;
  try {
    user = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (err) {
    bad(`not JSON (${err.message})`);
  }
  if (!isObject(user)) bad("want a JSON object");
  const unknown = Object.keys(user).filter((k) => k !== "layout_blocks" && k !== "add_blocks");
  if (unknown.length) bad(`unknown key ${JSON.stringify(unknown[0])}, the keys are "layout_blocks" and "add_blocks"`);
  const blocks = user.layout_blocks ?? {};
  if (!isObject(blocks)) bad(`"layout_blocks" must be an object`);
  for (const [id, spec] of Object.entries(blocks)) {
    const no = (why) => bad(`block ${JSON.stringify(id)}: ${why}`);
    if (!isObject(spec)) no(`want {"mod": "<mod folder name>"}`);
    const extra = Object.keys(spec).filter((k) => k !== "mod" && k !== "props");
    if (extra.length) no(`unknown key ${JSON.stringify(extra[0])}, use "mod" and "props"`);
    const content = modContent(home, spec, no);
    // Looked up again each time: a block inside one swapped earlier is gone.
    const found = nodesIn(layout).filter((n) => n.type === "block" && n.id === id);
    if (found.length !== 1) no(`found ${found.length} times in layouts/${LAYOUT}.json, want 1`);
    if (typeof found[0].content?.mod !== "string") no("it holds Herdr's own content, not a mod");
    if (modHolders(found[0]).includes(keep)) no("it holds the tab bar this build patches");
    found[0].content = content;
    notes.push(`${USER_FILE}: block "${id}" uses mod ${content.mod}`);
  }
  return [...notes, ...addBlocks(home, layout, user.add_blocks ?? {}, bad)];
}

// What the build adds besides the move row: the Sleep row and the Status row, each with its tab-bar part when the tab bar is sheet-tabs, and the rename popup's openers.
export function features(home, tabbar) {
  const has = (mod) => existsSync(join(home, "mods", mod, "mod.json"));
  return {
    ...(has("sleep-tab") ? { sleep_row: true, sleep_chip: tabbar === "sheet-tabs" } : {}),
    ...(has("rename-prefill") ? { rename: true } : {}),
    ...(has("tab-status") ? { status_row: true, status_chip: tabbar === "sheet-tabs" } : {}),
  };
}

// Copies our own files (repo path -> file name) into a generated mod; a name the mod already has stops the build.
function addFiles(mod, files, version) {
  for (const [from, to] of Object.entries(files)) {
    if (mod[to]) stop(`${to} is already a file of the generated mod`);
    let text = readFileSync(join(REPO, from), "utf8");
    if (to === "move-tab-menu.js") {
      text = patch(from, text, [{ anchor: STAMP_ANCHOR, replace: `const STAMP = ${JSON.stringify({ version })};` }]);
    }
    mod[to] = Buffer.from(text);
  }
}

// Herdr adds a mod with link rules (mod.json "link_handlers") to a personal layout's root
// "link_handlers" once, then records "links:<mod>" in seen.json and never adds it again
// (AGENTS.md, "Terminal link handlers"). Each build writes the layout anew from the shipped one,
// so the list is carried here: the previous build's order first (the shipped one's on a first
// build), then every installed mod with link rules not yet in it. A name whose mod is gone drops out.
function linkHandlers(home, layout) {
  const has = (name) => existsSync(join(home, "mods", name, "mod.json"));
  let base = layout.link_handlers ?? [];
  const oldPath = layoutFile(home);
  if (existsSync(oldPath)) {
    let old;
    try {
      old = JSON.parse(readFileSync(oldPath, "utf8").replace(/^﻿/, ""));
    } catch (err) {
      stop(`layouts/${LAYOUT_TO}.json: not JSON (${err.message}); move it away, then run this again`);
    }
    // A layout this script did not make is refused before any write (refuseForeign).
    if (old?.cloned_from && old.link_handlers !== undefined) base = old.link_handlers;
  }
  if (!Array.isArray(base) || !base.every((n) => typeof n === "string")) {
    stop(`layouts/${LAYOUT_TO}.json: "link_handlers" must be a list of mod names`);
  }
  const declared = readdirSync(join(home, "mods")).sort().filter((name) => {
    const path = join(home, "mods", name, "mod.json");
    if (name.startsWith(".") || !existsSync(path)) return false;
    let rules;
    try {
      rules = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "")).link_handlers;
    } catch (err) {
      stop(`mods/${name}/mod.json: not JSON (${err.message})`);
    }
    if (rules !== undefined && !Array.isArray(rules)) stop(`mods/${name}/mod.json: "link_handlers" must be a list of rules`);
    return !!rules?.length;
  });
  return [...new Set([...base.filter(has), ...declared])];
}

// Everything the build writes, in memory. Of the app's state it reads only the previous build's layout.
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

  const on = features(home, tabbar);
  const menu = cloneMod(MENU, MENU_TO, shippedFiles(home, installed, MENU),
    [...MENU_HUNKS, ...(on.sleep_row ? SLEEP_MENU_HUNKS : []), ...(on.rename ? RENAME_MENU_HUNKS : []), ...(on.status_row ? STATUS_MENU_HUNKS : [])], version);
  addFiles(menu, {
    ...MENU_FILES, ...(on.sleep_row ? SLEEP_MENU_FILES : {}), ...(on.rename ? RENAME_FILES : {}), ...(on.status_row ? STATUS_MENU_FILES : {}),
  }, version);
  const bar = cloneMod(tabbar, tabbarTo, shippedFiles(home, installed, tabbar),
    [...TABBAR_HUNKS, ...(on.sleep_chip ? SLEEP_TABBAR_HUNKS : []), ...(on.rename ? RENAME_TABBAR_HUNKS : []), ...(on.status_chip ? STATUS_TABBAR_HUNKS : [])], version);
  addFiles(bar, {
    ...(on.sleep_chip ? TABBAR_FILES : {}), ...(on.rename ? RENAME_FILES : {}), ...(on.status_chip ? STATUS_TABBAR_FILES : {}),
  }, version);

  tabbarNodes[0].mod = tabbarTo;
  const notes = swapBlocks(home, layout, tabbarNodes[0]);
  if (on.sleep_row && !on.sleep_chip) notes.push(`the Sleeping chip needs the sheet-tabs tab bar (Herdr 0.1.20); ${tabbar} gets none`);
  if (on.status_row && !on.status_chip) notes.push(`the status mark and chip need the sheet-tabs tab bar (Herdr 0.1.20); ${tabbar} gets none`);
  const links = linkHandlers(home, layout);
  // Only with a link mod, so a build without one stays byte-identical to the builds before it.
  if (links.length) layout.link_handlers = links;
  else delete layout.link_handlers;
  if (links.length) notes.push(`link handlers: ${links.join(", ")}`);
  layout.cloned_from = { name: LAYOUT, version };
  const meta = {
    version, tabbar, mods: [MENU_TO, tabbarTo], layout: LAYOUT_TO,
    // Only with a feature on, so a build without sleep-tab, rename-prefill and tab-status stays byte-identical to the builds before it.
    ...(Object.keys(on).length ? { features: on } : {}),
    sources: Object.fromEntries([MENU, tabbar, `layout:${LAYOUT}`].map((k) => [k, installed[k]])),
  };
  menu[META] = Buffer.from(JSON.stringify(meta, null, 2) + "\n");
  return { meta, notes, mods: { [MENU_TO]: menu, [tabbarTo]: bar }, layout: JSON.stringify(layout, null, 2) + "\n" };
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
// null: no Herdr runs on this home (no socket, or a socket nobody answers on).
function appStatus(home) {
  if (!existsSync(join(home, "herdr-app.sock"))) return null;
  try {
    return JSON.parse(herdr(home, ["status"]));
  } catch {
    return null;
  }
}
// Herdr's default layout.switch key.
const LAYOUT_KEY = process.platform === "darwin" ? "Cmd+Shift+L" : "Ctrl+Shift+L";
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ourErrors = (status, names) => (status?.errors ?? []).filter((e) => names.some((n) => String(e).includes(n)));

// Shows layout `name` when Herdr runs and shows layout `from` (any layout but `name` when
// `from` is null). Herdr learns of new mod folders from file events, a moment after they
// appear: wait until it reports no load error for `names` before saying the switch is done.
function showLayout(home, name, { from = null, names = [] } = {}) {
  const status = appStatus(home);
  if (!status) return `Herdr is not running: start it and run this again, or pick the layout with ${LAYOUT_KEY}`;
  if (status.layout === name || (from && status.layout !== from)) return null;
  sleep(1000);
  try {
    herdr(home, ["do", "layout.switch", JSON.stringify({ name })]);
  } catch (err) {
    return `layout.switch to ${name} failed: ${String(err.stderr || err.message).trim()}. Press ${LAYOUT_KEY}, or run this again`;
  }
  let errors = [];
  for (let i = 0; i < 25; i++) {
    errors = ourErrors(appStatus(home), names);
    if (!errors.length) break;
    sleep(200);
  }
  const note = "switched; kept windows of other mods on the old layout (reopen-tab, for one) closed: start them again from the palette";
  return errors.length ? `${note}\nerrors: ${errors.join("; ")}. Press ${LAYOUT_KEY} until Herdr's main shows, or run --remove` : note;
}

function herdrVersion(home) {
  if (process.env.HERDR_VERSION) return process.env.HERDR_VERSION;
  const out = herdr(home, ["--version"]).trim();
  return out.split(/\s+/).pop() || stop(`cannot read the Herdr version from "${out}"`);
}

// Leftovers of a build that was killed mid-way.
const sweepStages = (home) => readdirSync(home).filter((n) => n.startsWith(STAGE)).forEach((n) => rmSync(join(home, n), { recursive: true, force: true }));

// A mod or layout under one of our names that this script did not make is never replaced.
function refuseForeign(home, out) {
  const paths = [...Object.keys(out.mods).map((n) => join(home, "mods", n, "mod.json")), layoutFile(home)];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    let ours = false;
    try { ours = !!readJson(path)?.cloned_from; } catch {}
    if (!ours) stop(`${relative(home, path)} exists and was not made by this script; move it away first`);
  }
}

function runBuild(home) {
  const version = herdrVersion(home);
  const out = build(home, version);
  const old = generatedMeta(home);
  const names = `${out.meta.mods.join(", ")}, layouts/${LAYOUT_TO}.json`;
  const switchTo = () => showLayout(home, LAYOUT_TO, { names: out.meta.mods });
  for (const note of out.notes) console.log(`note: ${note}`);
  if (current(home, out, old)) {
    console.log(`${names} for Herdr ${version}`);
    console.log(["unchanged", switchTo()].filter(Boolean).join("; "));
    return;
  }
  refuseForeign(home, out);
  sweepStages(home);

  // Stage and check every mod before the first write to the home.
  const stage = mkdtempSync(join(home, STAGE));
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
    for (const back of undo.reverse()) {
      try { back(); } catch (e) { console.error(`could not put back a file: ${e.message}`); }
    }
    throw err instanceof Stop ? err : new Stop(err.message);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  console.log(`${names} for Herdr ${version}`);
  if (readJson(join(home, "settings.json"))?.layouts?.[LAYOUT]) {
    console.log(`note: layout options chosen for "${LAYOUT}" in settings.json must be picked again for "${LAYOUT_TO}"`);
  }
  console.log(["written", switchTo()].filter(Boolean).join("; "));
}

function runCheck(home) {
  const meta = generatedMeta(home);
  if (!meta) return console.log("NONE");
  const installed = readJson(join(home, "installed.json")) ?? {};
  const changed = Object.keys(meta.sources).filter((k) => !sameJson(installed[k] ?? null, meta.sources[k]));
  const missing = [...meta.mods.map((n) => `mods/${n}`), `layouts/${LAYOUT_TO}.json`].filter((p) => !existsSync(join(home, p)));
  const want = features(home, meta.tabbar);
  const drifted = (keys) => keys.filter((k) => !!want[k] !== !!meta.features?.[k]);
  const sleepDrift = drifted(["sleep_row", "sleep_chip"]);
  const renameDrift = drifted(["rename"]);
  const statusDrift = drifted(["status_row", "status_chip"]);
  if (!changed.length && !missing.length && !sleepDrift.length && !renameDrift.length && !statusDrift.length) return console.log(`OK ${meta.version}`);
  const why = [
    changed.length && `changed since the build: ${changed.join(", ")}`, missing.length && `missing: ${missing.join(", ")}`,
    sleepDrift.length && `sleep-tab ${want.sleep_row ? "installed" : "removed"} since the build (${sleepDrift.join(", ")})`,
    renameDrift.length && `rename-prefill ${want.rename ? "installed" : "removed"} since the build (rename)`,
    statusDrift.length && `tab-status ${want.status_row ? "installed" : "removed"} since the build (${statusDrift.join(", ")})`,
  ];
  console.log(`STALE built for Herdr ${meta.version}; ${why.filter(Boolean).join("; ")}. Run node overrides/apply.mjs`);
  process.exitCode = 1;
}

function runRemove(home) {
  const meta = generatedMeta(home);
  if (!meta) return console.log("NONE");
  if (existsSync(join(home, "herdr-app.sock")) && !appStatus(home)) {
    console.log(`note: Herdr did not answer; if it runs on main-move-tab, its tab bar goes blank until you press ${LAYOUT_KEY}`);
  }
  const switched = showLayout(home, LAYOUT, { from: LAYOUT_TO });
  if (switched?.startsWith("layout.switch")) stop(switched);
  if (switched && !switched.startsWith("Herdr is not running")) console.log(`${LAYOUT}: ${switched}`);
  sweepStages(home);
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

// Run as a script, not imported by the tests (import.meta.main is too new for Node 22).
const isMain = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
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
