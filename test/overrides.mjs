// Offline tests of the right-click layer: `node test/overrides.mjs`.
// Part 1 checks the menu rows helper and the popup's props mode against a fake app.
// Part 2 runs overrides/apply.mjs in temporary Herdr homes only, built from the installed
// Herdr (read-only) and from Herdr's source tags v0.1.18 and v0.1.20 (HERDR_SRC, a clone of
// herdrdev/herdr-app; skipped when unset). No shipped file is committed.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { menuEntries } from "../mods/move-tab/move.js";
import { fnv, layoutFingerprints } from "../overrides/apply.mjs";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;
const REPO = fileURLToPath(new URL("..", import.meta.url));

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failures.push(name);
    console.log(`FAIL ${name}\n  ${String(err?.message ?? err).split("\n").join("\n  ")}`);
  }
}

const tab = (id, name = id) => ({ id, name, named: true });
const space = (id, name, tabs, machine = null) => ({ id, name, machine, tabs });

// ---- menuEntries ----

await test("space list rows for the other spaces, in space order", () => {
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Beta", []), space("s3", "Gamma", [])];
  assert.deepEqual(menuEntries(spaces, "t1"), [
    { label: "Beta", args: { tab: "t1", to: "s2" } },
    { label: "Gamma", args: { tab: "t1", to: "s3" } },
  ]);
});

await test("a space on another machine is not listed", () => {
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Remote", [], "m2"), space("s3", "Gamma", [])];
  assert.deepEqual(menuEntries(spaces, "t1").map((e) => e.args.to), ["s3"]);
});

await test("up to the cap every space gets a row", () => {
  const others = Array.from({ length: 8 }, (_, i) => space(`o${i}`, `Other ${i}`, []));
  const rows = menuEntries([space("s1", "Alpha", [tab("t1")]), ...others], "t1");
  assert.deepEqual(rows.map((e) => e.args.to), others.map((o) => o.id));
});

await test("past the cap the list ends with a More… row that opens the picker", () => {
  const others = Array.from({ length: 300 }, (_, i) => space(`o${i}`, `Other ${i}`, []));
  const rows = menuEntries([space("s1", "Alpha", [tab("t1")]), ...others], "t1");
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.slice(0, 7).map((e) => e.args.to), others.slice(0, 7).map((o) => o.id));
  assert.deepEqual(rows[7], { label: "More…", args: { tab: "t1" } });
});

await test("only one space gives no rows", () => {
  assert.deepEqual(menuEntries([space("s1", "Alpha", [tab("t1"), tab("t2")])], "t2"), []);
});

await test("a long space name is cut to a 24-character label", () => {
  const long = "x".repeat(40);
  const [row] = menuEntries([space("s1", "Alpha", [tab("t1")]), space("s2", long, [])], "t1");
  assert.equal(row.label, `${"x".repeat(23)}…`);
});

await test("a split tab still gets rows (the popup refuses it)", () => {
  // menuEntries does not look at panes: two panes in t1 change nothing.
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Beta", [])];
  assert.equal(menuEntries(spaces, "t1").length, 1);
});

// ---- the popup, opened with props ----

registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    // The build copies move.js next to the menu adapter; in the repo it lives in the mod.
    if (specifier === "./move.js" && context.parentURL?.endsWith("/overrides/move-tab-menu.js")) {
      return { url: new URL("../mods/move-tab/move.js", import.meta.url).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { default: MoveTab } = await import("../mods/move-tab/main.js");

// Alpha: two tabs. Beta: one tab and a split tab. Gamma: one tab (its last).
function world() {
  return {
    spaces: [
      space("s1", "Alpha", [tab("t1", "one"), tab("t2", "two")]),
      space("s2", "Beta", [tab("t3", "three"), tab("t4", "split")]),
      space("s3", "Gamma", [tab("t5", "five")]),
    ],
    panes: [
      { pane: "p1", tab: "t1", terminal: "term1", name: null },
      { pane: "p2", tab: "t2", terminal: "term2", name: null },
      { pane: "p3", tab: "t3", terminal: "term3", name: null },
      { pane: "p4a", tab: "t4", terminal: "term4a", name: null },
      { pane: "p4b", tab: "t4", terminal: "term4b", name: null },
      { pane: "p5", tab: "t5", terminal: "term5", name: null },
    ],
  };
}

// Opens the popup the way Herdr would and waits for its async work. `again`: keep the fake
// app as the last open left it (a second copy of the popup).
async function open(props, again = false) {
  if (again) fake.app.props = props;
  else fake.reset({ ...world(), focused: { space: "s1", tab: "t1" }, props });
  const work = [];
  const cx = {
    focus_handle: () => ({ focus() {} }),
    spawn: (fn) => work.push(fn(cx)),
    sleep: async () => {},
    notify() {},
    stop_propagation() {},
  };
  const view = new MoveTab();
  view.init(props, cx);
  const settle = async () => { while (work.length) await work.shift(); };
  await settle();
  return { view, cx, settle, text: () => fake.textOf(view.render(cx).node) };
}

// Where a terminal's tab is now: [space name, tab index, tab].
function placeOf(terminal) {
  const pane = fake.app.panes.find((p) => p.terminal === terminal);
  for (const s of fake.app.spaces) {
    const i = s.tabs.findIndex((t) => t.id === pane?.tab);
    if (i >= 0) return [s.name, i, s.tabs[i]];
  }
  return null;
}

await test("popup with a tab and a target moves that tab at once and closes", async () => {
  const { text } = await open({ tab: "t2", to: "s2", overlay: "o1" });
  const [where, i, t] = placeOf("term2");
  assert.equal(where, "Beta");
  assert.equal(i, 2, "lands last");
  assert.equal(t.name, "two");
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.equal(fake.app.toasts.length, 0);
  assert.ok(text().includes("Moving to «Beta»"));
});

await test("popup refuses a split tab with a toast and closes", async () => {
  await open({ tab: "t4", to: "s1", overlay: "o1" });
  assert.deepEqual(fake.app.sent, []);
  assert.match(fake.app.toasts[0]?.body ?? "", /one terminal pane/);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup asks before moving a space's last tab; Esc cancels", async () => {
  const { view, cx, text } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  assert.deepEqual(fake.app.sent, []);
  assert.ok(text().includes("«Gamma» has no other tab and will close."));
  assert.ok(text().includes("Move and close «Gamma»"));
  assert.ok(text().includes("Cancel"));
  view.key({ key: "escape" }, cx);
  assert.deepEqual(fake.app.sent, []);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup moves the last tab after Enter", async () => {
  const { view, cx, settle } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  view.key({ key: "enter" }, cx);
  await settle();
  assert.equal(placeOf("term5")[0], "Alpha");
  assert.ok(!fake.app.spaces.some((s) => s.name === "Gamma"), "the source space closed");
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup moves the last tab after a click on the confirm row", async () => {
  const { view, cx, settle } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  fake.findClick(view.render(cx).node, "Move and close")(null, cx);
  await settle();
  assert.equal(placeOf("term5")[0], "Alpha");
});

await test("popup with only a tab is the picker for that tab, not the focused one", async () => {
  const { view, text } = await open({ tab: "t2", overlay: "o1" });
  assert.equal(view.src.tab, "t2");
  assert.deepEqual(fake.app.sent, []);
  assert.ok(text().includes("Move «two» from «Alpha» to…"));
  assert.deepEqual(view.targets().map((s) => s.name), ["Beta", "Gamma"]);
});

await test("popup without a tab prop works on the focused tab", async () => {
  const { view } = await open({ overlay: "o1" });
  assert.equal(view.src.tab, "t1");
});

await test("popup opened without an overlay id does not close anything", async () => {
  await open({ tab: "t4", to: "s1" });
  assert.equal(fake.app.toasts.length, 1);
  assert.deepEqual(fake.app.closed, []);
});

await test("a picker row click on a last tab asks first; a double click does not move it", async () => {
  const { view, cx, text } = await open({ tab: "t5", overlay: "o1" });
  const click = fake.findClick(view.render(cx).node, "Alpha");
  click(null, cx);
  click(null, cx);
  assert.deepEqual(fake.app.sent, []);
  assert.ok(text().includes("Move and close «Gamma»"));
});

await test("a tab that became its space's last one since the popup opened asks first", async () => {
  const { view, cx, text } = await open({ tab: "t1", overlay: "o1" });
  fake.app.spaces[0].tabs = fake.app.spaces[0].tabs.filter((t) => t.id !== "t2");
  fake.app.panes = fake.app.panes.filter((p) => p.tab !== "t2");
  view.enter(cx);
  assert.deepEqual(fake.app.sent, []);
  assert.ok(text().includes("«Alpha» has no other tab and will close."));
});

const PENDING = "move-tab.pending";

await test("a keep that fails once is tried again and the tab lands", async () => {
  fake.reset({ ...world(), props: null });
  fake.app.fail["terminal.keep"] = 1;
  const { settle } = await open({ tab: "t2", to: "s2", overlay: "o1" }, true);
  await settle();
  assert.equal(placeOf("term2")?.[0], "Beta");
  assert.equal(placeOf("term2")[2].name, "two");
  assert.equal(fake.app.shared.get(PENDING), null);
  assert.equal(fake.app.toasts.length, 0);
});

await test("a keep that keeps failing names the terminal and the command; the next open finishes the move", async () => {
  fake.reset({ ...world(), props: null });
  fake.app.fail["terminal.keep"] = 2;
  await open({ tab: "t2", to: "s2", overlay: "o1" }, true);
  assert.equal(placeOf("term2"), null, "parked");
  assert.match(fake.app.toasts[0]?.body ?? "", /term2.*herdr-app do terminal\.keep/s);
  assert.equal(fake.app.shared.get(PENDING)?.at, 0, "the record stays, marked as not running");
  fake.app.toasts = [];
  await open({ overlay: "o2" }, true);
  assert.equal(placeOf("term2")?.[0], "Beta");
  assert.equal(placeOf("term2")[2].name, "two");
  assert.equal(fake.app.shared.get(PENDING), null);
  assert.match(fake.app.toasts[0]?.title ?? "", /Finished an interrupted move/);
});

await test("a tab that landed without its name gets it back on the next open", async () => {
  fake.reset({ ...world(), props: null });
  fake.app.spaces[1].tabs.push({ id: "tx", name: "term2", named: true });
  fake.app.spaces[0].tabs = fake.app.spaces[0].tabs.filter((t) => t.id !== "t2");
  fake.app.panes.find((p) => p.terminal === "term2").tab = "tx";
  fake.app.shared.set(PENDING, { terminal: "term2", from_space: "s1", to_space: "s2", tab_name: "two", tab_named: true, pane_name: null, at: 0 });
  await open({ overlay: "o1" }, true);
  assert.equal(placeOf("term2")[2].name, "two");
  assert.equal(fake.app.shared.get(PENDING), null);
});

await test("a record of a move still running is left alone, and no second move starts", async () => {
  fake.reset({ ...world(), props: null });
  fake.app.shared.set(PENDING, { terminal: "term3", from_space: "s2", to_space: "s1", tab_name: "three", tab_named: true, pane_name: null, at: Date.now() });
  await open({ tab: "t2", to: "s2", overlay: "o1" }, true);
  assert.deepEqual(fake.app.sent, []);
  assert.match(fake.app.toasts[0]?.body ?? "", /term3 has not finished/);
  assert.equal(fake.app.shared.get(PENDING).terminal, "term3");
});

// ---- the menu adapter ----

const menu = await import("../overrides/move-tab-menu.js");

await test("tab menu gets one move row whatever the number of spaces", () => {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" } });
  assert.deepEqual(menu.moveItems({ id: "t2", space: "s1" }), [["Move to space ▸", "move-tab", { tab: "t2", list: true }]]);
});

await test("the move row opens the space list next to it; a space row opens the popup", () => {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" } });
  menu.openMove(menu.moveItems({ id: "t2", space: "s1" })[0][2]);
  const list = fake.app.overlays[0];
  assert.equal(list.mod, "menu-move-tab");
  assert.equal(list.at, undefined, "at the pointer");
  assert.deepEqual(list.props, { tab: "move-tab", target: { id: "t2" } });
  const rows = menu.spaceItems(list.props.target);
  assert.deepEqual(rows, [
    ["‹ Back", "move-tab", { tab: "t2", back: true }],
    ["Beta", "move-tab", { tab: "t2", to: "s2" }],
    ["Gamma", "move-tab", { tab: "t2", to: "s3" }],
  ]);
  assert.equal(list.height, rows.length * 31 + 10);
  menu.openMove(rows[2][2]);
  assert.equal(fake.app.overlays[1].mod, "move-tab");
  assert.deepEqual(fake.app.overlays[1].props, { tab: "t2", to: "s3" });
  assert.equal(fake.app.toasts.length, 0, "an unbuilt adapter never warns");
});

await test("Back reopens the tab menu for the same tab; it is not one of the 8 capped rows", () => {
  const many = world();
  for (let i = 0; i < 10; i++) many.spaces.push({ id: `x${i}`, name: `X${i}`, machine: null, tabs: [] });
  fake.reset({ ...many, focused: { space: "s1", tab: "t1" } });
  const rows = menu.spaceItems({ id: "t2" });
  assert.equal(rows.length, 9);
  assert.equal(rows[0][0], "‹ Back");
  assert.equal(rows[8][0], "More…");
  menu.openMove(rows[0][2]);
  const back = fake.app.overlays[0];
  assert.equal(back.mod, "menu-move-tab");
  assert.equal(back.at, undefined, "at the pointer");
  assert.deepEqual(back.props, { tab: "tab", target: { id: "t2", space: "s1" } });
});

await test("icons: folder for the move row and spaces, chevron for Back, search for More…, never the terminal", () => {
  const icon = (args) => menu.moveIcon(args).match(/workspace-chrome\/(.+)\.svg$/)[1];
  assert.equal(icon({ tab: "t2", list: true }), "folder");
  assert.equal(icon({ tab: "t2", to: "s2" }), "folder");
  assert.equal(icon({ tab: "t2", back: true }), "chevron-left");
  assert.equal(icon({ tab: "t2" }), "search");
});

await test("resting on the move row opens the list after 300 ms; leaving first cancels; other rows never", () => {
  const timers = [];
  const cx = { timer: { after: (ms, fn) => { const t = { ms, fn, cancelled: false, cancel() { t.cancelled = true; } }; timers.push(t); return t; } } };
  const view = {};
  let opened = 0;
  const open = () => opened++;
  const moveRow = ["Move to space ▸", "move-tab", { tab: "t2", list: true }];
  menu.hoverMove(view, moveRow, true, cx, open);
  assert.equal(timers[0].ms, 300);
  menu.hoverMove(view, moveRow, false, cx, open);
  assert.ok(timers[0].cancelled, "leaving cancels");
  menu.hoverMove(view, ["Close", "tab.close", { id: "t2" }], true, cx, open);
  menu.hoverMove(view, ["Beta", "move-tab", { tab: "t2", to: "s2" }], true, cx, open);
  assert.equal(timers.length, 1, "no timer for other rows");
  menu.hoverMove(view, moveRow, true, cx, open);
  timers[1].fn();
  assert.equal(opened, 1);
});

// ---- overrides/apply.mjs in temporary homes ----

const APPLY = join(REPO, "overrides/apply.mjs");
const REAL_HOME = join(homedir(), ".config/herdr-app");
const SRC = process.env.HERDR_SRC ?? null;
const TMP = realpathSync(tmpdir());
const homes = [];
const skipped = [];

// Every home this test touches is a fresh folder in the system temp dir, never the real one,
// and has no app socket, so apply.mjs cannot reach a running Herdr from it.
function assertTempHome(home) {
  const real = realpathSync(home);
  const realApp = existsSync(REAL_HOME) ? realpathSync(REAL_HOME) : null;
  if (!real.startsWith(TMP + "/") || real === realApp || !homes.includes(home) || existsSync(join(home, "herdr-app.sock"))) {
    throw new Error(`ABORT: ${home} is not a temp home made by this test`);
  }
}

// A herdr-app binary of each version, for `herdr-app check` of that version's code:
// the installed one, and an update downloaded but not yet restarted into.
const BINS = {};
for (const bin of ["herdr-app", "/Applications/Herdr.app.new.noindex/Contents/MacOS/Herdr"]) {
  try {
    BINS[execFileSync(bin, ["--version"], { encoding: "utf8" }).trim().split(/\s+/).pop()] ??= bin;
  } catch {}
}

function apply(home, version, ...args) {
  assertTempHome(home);
  const env = { ...process.env, HERDR_APP_HOME: home, HERDR_APP_BIN: (version && BINS[version]) || "herdr-app" };
  delete env.HERDR_VERSION;
  if (version) env.HERDR_VERSION = version;
  const r = spawnSync(process.execPath, [APPLY, ...args], { env, encoding: "utf8" });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}

// Content hash of a folder (paths, bytes, empty folders): equal before and after = nothing changed.
function treeHash(dir, only = null) {
  const h = createHash("sha256");
  const visit = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(d, e.name);
      const rel = relative(dir, path);
      if (only && !only(rel)) continue;
      h.update(rel + "\0");
      if (e.isDirectory()) visit(path);
      else h.update(readFileSync(path));
    }
  };
  visit(dir);
  return h.digest("hex");
}

const modNames = (layoutText) => {
  const out = new Set();
  const walk = (n) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object") {
      if (typeof n.mod === "string") out.add(n.mod);
      Object.values(n).forEach(walk);
    }
  };
  walk(JSON.parse(layoutText));
  return [...out];
};

// A source: the shipped files of `menu` and every mod of the main layout, the main layout,
// and installed.json entries for them.
function sourceFromTag(tag) {
  const git = (...args) => execFileSync("git", ["-C", SRC, ...args], { maxBuffer: 1 << 26 });
  const layout = git("show", `${tag}:defaults/layouts/main.json`).toString();
  const files = {};
  const installed = {};
  for (const name of new Set(["menu", ...modNames(layout)])) {
    installed[name] = {};
    for (const path of git("ls-tree", "-r", "--name-only", tag, `defaults/mods/${name}/`).toString().split("\n").filter(Boolean)) {
      const file = path.slice(`defaults/mods/${name}/`.length);
      files[`mods/${name}/${file}`] = git("show", `${tag}:${path}`);
      installed[name][file] = fnv(files[`mods/${name}/${file}`]);
    }
  }
  const [json, ordered] = layoutFingerprints(layout);
  // 0.1.18 records "json"; 0.1.20 records both (mods.rs sync_layouts).
  installed["layout:main"] = tag === "v0.1.18" ? { json } : { json, json_ordered: ordered };
  return { name: tag, version: tag.slice(1), files, layout, installed };
}

// The installed Herdr, read-only: its installed.json was written by the app itself, so a build
// on it also proves this test's FNV and layout fingerprints match Herdr's.
function sourceFromInstalled() {
  const all = JSON.parse(readFileSync(join(REAL_HOME, "installed.json"), "utf8"));
  const layout = readFileSync(join(REAL_HOME, "layouts/main.json"), "utf8");
  const files = {};
  const installed = { "layout:main": all["layout:main"] };
  for (const name of new Set(["menu", ...modNames(layout)])) {
    if (!all[name]) continue;
    installed[name] = all[name];
    for (const file of Object.keys(all[name])) files[`mods/${name}/${file}`] = readFileSync(join(REAL_HOME, "mods", name, file));
  }
  const version = execFileSync("herdr-app", ["--version"], { encoding: "utf8" }).trim().split(/\s+/).pop();
  return { name: "installed", version, files, layout, installed, ownVersion: true };
}

// Puts a source's shipped files in a home, as Herdr's install (or upgrade) would.
function install(home, src) {
  for (const name of Object.keys(src.installed).filter((k) => !k.startsWith("layout:"))) {
    rmSync(join(home, "mods", name), { recursive: true, force: true });
  }
  for (const [path, bytes] of Object.entries(src.files)) {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), bytes);
  }
  mkdirSync(join(home, "layouts"), { recursive: true });
  writeFileSync(join(home, "layouts/main.json"), src.layout);
  writeFileSync(join(home, "installed.json"), JSON.stringify(src.installed, null, 2) + "\n");
}

function newHome(src) {
  const home = mkdtempSync(join(tmpdir(), "zz-move-tab-home-"));
  homes.push(home);
  assertTempHome(home);
  cpSync(join(REPO, "mods/move-tab"), join(home, "mods/move-tab"), { recursive: true });
  install(home, src);
  return home;
}

const tabbarOf = (src) => modNames(src.layout).find((n) => src.files[`mods/${n}/main.js`]?.includes('mod: "menu", kind: "popup", width: 200, props: { tab: "tab"'));
const shippedOnly = (src) => (rel) => ["installed.json", "layouts", "layouts/main.json", "mods"].includes(rel)
  || Object.keys(src.installed).some((n) => rel === `mods/${n}` || rel.startsWith(`mods/${n}/`));
const once = (text, part) => text.split(part).length - 1 === 1;

function buildCases(src) {
  const version = src.ownVersion ? null : src.version;
  const tabbar = tabbarOf(src);
  const clone = `${tabbar}-move-tab`;
  const read = (home, path) => readFileSync(join(home, path), "utf8");

  return test(`[${src.name}] build, check, rerun, stale toast, remove`, async () => {
    const home = newHome(src);
    mkdirSync(join(home, "data", tabbar), { recursive: true });
    writeFileSync(join(home, "data", tabbar, "store.json"), '{"panels":1}');
    const shippedBefore = treeHash(home, shippedOnly(src));

    const built = apply(home, version);
    assert.equal(built.code, 0, built.out);
    assert.match(built.out, new RegExp(`menu-move-tab, ${clone}, layouts/main-move-tab.json for Herdr ${src.version.replaceAll(".", "\\.")}`));
    assert.match(built.out, /written; Herdr is not running/, "no app on a temp home: no switch");

    const menuJs = read(home, "mods/menu-move-tab/main.js");
    for (const part of ['import { moveItems, spaceItems, openMove, hoverMove, moveIcon } from "./move-tab-menu.js";', 'if (command === "move-tab") return moveIcon(args);', ".on_hover((on, cx) => hoverMove(this, it, on, cx, () => this.choose(i, cx)))", "...moveItems(tg), [\"Close\", \"tab.close\"", 'case "move-tab":\n      return spaceItems(tg);\n    case "space":', 'if (it[1] === "move-tab") openMove(it[2]); else if (it[1] === "worktree")']) {
      assert.ok(once(menuJs, part), `menu clone has ${part} once`);
    }
    assert.ok(menuJs.startsWith(`// Generated by herdr-move-tab (overrides/apply.mjs) from Herdr ${src.version}, mod "menu"`));
    assert.ok(read(home, "mods/menu-move-tab/move-tab-menu.js").includes(`const STAMP = {"version":"${src.version}"};`));
    assert.equal(read(home, "mods/menu-move-tab/move.js"), read(REPO, "mods/move-tab/move.js"));
    assert.deepEqual(JSON.parse(read(home, "mods/menu-move-tab/mod.json")).cloned_from, { name: "menu", version: src.version });

    const barJs = read(home, `mods/${clone}/main.js`);
    assert.ok(once(barJs, 'mod: "menu-move-tab", kind: "popup", width: 200, props: { tab: "tab"'), "tab bar opens the generated menu");
    assert.ok(!barJs.includes(`mods/${tabbar}/`), "own asset paths renamed");
    if (tabbar === "sheet-tabs") assert.ok(barJs.includes("mods/sheet-tabs-move-tab/foot-"), "sheet-tabs asset paths point at the clone");

    const layout = JSON.parse(read(home, "layouts/main-move-tab.json"));
    assert.deepEqual(layout.cloned_from, { name: "main", version: src.version });
    const text = JSON.stringify(layout);
    assert.ok(once(text, `"mod":"${clone}"`), "one node uses the tab-bar clone");
    delete layout.cloned_from;
    assert.deepEqual(JSON.parse(JSON.stringify(layout).replace(`"mod":"${clone}"`, `"mod":"${tabbar}"`)), JSON.parse(src.layout), "every other node as shipped");
    assert.equal(read(home, `data/${clone}/store.json`), '{"panels":1}', "tab-bar store copied");
    assert.equal(treeHash(home, shippedOnly(src)), shippedBefore, "shipped files unchanged");
    assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);

    // Rerun with nothing changed: no write at all.
    const genFiles = ["mods/menu-move-tab", `mods/${clone}`].flatMap((d) => readdirSync(join(home, d)).map((f) => join(home, d, f)));
    const mtimes = genFiles.map((f) => statSync(f).mtimeMs);
    const again = apply(home, version);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /unchanged; Herdr is not running/);
    assert.deepEqual(genFiles.map((f) => statSync(f).mtimeMs), mtimes);

    // The built adapter warns once per running Herdr version that differs from the build.
    const built_ = await import(`${join(home, "mods/menu-move-tab/move-tab-menu.js")}?${src.name}`);
    fake.reset({ ...world(), version: "9.9.9" });
    built_.moveItems({ id: "t1" });
    built_.moveItems({ id: "t1" });
    assert.equal(fake.app.toasts.length, 1);
    assert.match(fake.app.toasts[0].body, new RegExp(`Built for Herdr ${src.version.replaceAll(".", "\\.")}, running 9\\.9\\.9`));
    fake.reset({ ...world(), version: src.version });
    built_.moveItems({ id: "t1" });
    assert.equal(fake.app.toasts.length, 0);

    const removed = apply(home, version, "--remove");
    assert.equal(removed.code, 0, removed.out);
    const left = [
      ...readdirSync(join(home, "mods")), ...readdirSync(join(home, "layouts")), ...readdirSync(join(home, "data")),
      ...(existsSync(join(home, "layouts/.state")) ? readdirSync(join(home, "layouts/.state")) : []),
    ].filter((n) => n.includes("move-tab") && n !== "move-tab");
    assert.deepEqual(left, []);
    assert.equal(treeHash(home, shippedOnly(src)), shippedBefore, "shipped files unchanged after remove");
    assert.equal(apply(home, version, "--check").out, "NONE");
  });
}

// A failed build changes nothing: the whole home hashes the same before and after.
function failCases(src) {
  const version = src.ownVersion ? null : src.version;
  const tabbar = tabbarOf(src);
  const closeLine = '["Close", "tab.close", { id: tg.id }],';
  return Promise.all([
    test(`[${src.name}] a missing anchor stops the build and changes nothing`, () => {
      const home = newHome(src);
      const path = join(home, "mods/menu/main.js");
      const text = readFileSync(path, "utf8").split("\n").filter((l) => !l.includes(closeLine)).join("\n");
      writeFileSync(path, text);
      const installed = JSON.parse(readFileSync(join(home, "installed.json"), "utf8"));
      installed.menu["main.js"] = fnv(Buffer.from(text));
      writeFileSync(join(home, "installed.json"), JSON.stringify(installed, null, 2));
      const before = treeHash(home);
      const r = apply(home, version);
      assert.equal(r.code, 1);
      assert.ok(r.out.includes(`anchor ${JSON.stringify(closeLine)} found 0 times, want 1`), r.out);
      assert.match(r.out, /nothing changed$/);
      assert.equal(treeHash(home), before);
    }),
    test(`[${src.name}] a menu-move-tab the script did not make stops the build and changes nothing`, () => {
      const home = newHome(src);
      mkdirSync(join(home, "mods/menu-move-tab"), { recursive: true });
      writeFileSync(join(home, "mods/menu-move-tab/mod.json"), "{}");
      const before = treeHash(home);
      const r = apply(home, version);
      assert.equal(r.code, 1);
      assert.ok(r.out.includes("mods/menu-move-tab/mod.json exists and was not made by this script"), r.out);
      assert.equal(treeHash(home), before);
    }),
    test(`[${src.name}] an edited shipped file stops the build and changes nothing`, () => {
      const home = newHome(src);
      writeFileSync(join(home, "mods", tabbar, "main.js"), readFileSync(join(home, "mods", tabbar, "main.js"), "utf8") + " ");
      const before = treeHash(home);
      const r = apply(home, version);
      assert.equal(r.code, 1);
      assert.ok(r.out.includes(`mods/${tabbar}/main.js is not as installed`), r.out);
      assert.equal(treeHash(home), before);
    }),
  ]);
}

const sources = [];
if (existsSync(join(REAL_HOME, "installed.json"))) sources.push(sourceFromInstalled());
else skipped.push("installed (no Herdr home)");
for (const tag of ["v0.1.18", "v0.1.20"]) {
  if (!SRC) {
    skipped.push(`${tag} (HERDR_SRC not set)`);
    continue;
  }
  try {
    sources.push(sourceFromTag(tag));
  } catch {
    skipped.push(`${tag} (no ${tag} in ${SRC})`);
  }
}

await test("FNV and layout fingerprints match the installed Herdr's installed.json", () => {
  const src = sources.find((s) => s.name === "installed");
  if (!src) return;
  assert.equal(fnv(src.files["mods/menu/main.js"]), src.installed.menu["main.js"]);
  assert.ok(layoutFingerprints(src.layout).includes(src.installed["layout:main"].json));
});

for (const src of sources) {
  if (!BINS[src.version]) {
    skipped.push(`${src.name} (no herdr-app ${src.version} binary to check its mods)`);
    continue;
  }
  await buildCases(src);
  await failCases(src);
}

const v18 = sources.find((s) => s.name === "v0.1.18");
const v20 = sources.find((s) => s.name === "v0.1.20");
if (v18 && v20 && BINS["0.1.18"] && BINS["0.1.20"]) {
  await test("[upgrade v0.1.18 -> v0.1.20] --check says STALE; a rebuild replaces the tab-bar clone", () => {
    const home = newHome(v18);
    assert.equal(apply(home, "0.1.18").code, 0);
    install(home, v20);
    const stale = apply(home, "0.1.20", "--check");
    assert.equal(stale.code, 1);
    assert.match(stale.out, /^STALE built for Herdr 0\.1\.18/);
    const rebuilt = apply(home, "0.1.20");
    assert.equal(rebuilt.code, 0, rebuilt.out);
    assert.ok(existsSync(join(home, "mods/sheet-tabs-move-tab/main.js")));
    assert.ok(!existsSync(join(home, "mods/tabs-move-tab")), "the old tab-bar clone is gone");
    assert.ok(!existsSync(join(home, "data/tabs-move-tab")), "and its store");
    assert.equal(apply(home, "0.1.20", "--check").out, "OK 0.1.20");
  });
}

for (const home of homes) rmSync(home, { recursive: true, force: true });
if (skipped.length) console.log(`skipped sources: ${skipped.join("; ")}`);
console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests, ${skipped.length} skipped sources`);
process.exitCode = failures.length ? 1 : 0;
