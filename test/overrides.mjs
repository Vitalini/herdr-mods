// Offline tests of the right-click layer: `node test/overrides.mjs`.
// Part 1 checks the menu rows helper, the popup and the menu adapter against a fake app, and
// the move runner (a shell script) against a fake herdr-app CLI.
// Part 2 runs overrides/apply.mjs in temporary Herdr homes only, built from the installed
// Herdr (read-only) and from Herdr's source tags v0.1.18, v0.1.20 and v0.1.21 (HERDR_SRC, a clone of
// herdrdev/herdr-app; skipped when unset). No shipped file is committed.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { menuEntries, RUNNER, runnerArgs } from "../mods/move-tab/move.js";
import { build, fnv, layoutFingerprints } from "../overrides/apply.mjs";
import {
  MENU_HUNKS, RENAME_MENU_HUNKS, RENAME_TABBAR_HUNKS, SLEEP_MENU_HUNKS, SLEEP_TABBAR_HUNKS, STATUS_MENU_HUNKS, STATUS_TABBAR_HUNKS, TABBAR_ANCHOR,
} from "../overrides/patches.mjs";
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

await test("space list rows for every space of the machine in space order, the tab's own marked current", () => {
  const spaces = [space("s1", "Alpha", []), space("s2", "Beta", [tab("t1")]), space("s3", "Gamma", [])];
  assert.deepEqual(menuEntries(spaces, "t1"), [
    { label: "Alpha", args: { tab: "t1", to: "s1" } },
    { label: "Beta", args: { tab: "t1", to: "s2" }, current: true },
    { label: "Gamma", args: { tab: "t1", to: "s3" } },
  ]);
});

await test("a space on another machine is not listed", () => {
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Remote", [], "m2"), space("s3", "Gamma", [])];
  assert.deepEqual(menuEntries(spaces, "t1").map((e) => e.args.to), ["s1", "s3"]);
});

await test("up to the cap every space gets a row", () => {
  const others = Array.from({ length: 7 }, (_, i) => space(`o${i}`, `Other ${i}`, []));
  const rows = menuEntries([space("s1", "Alpha", [tab("t1")]), ...others], "t1");
  assert.deepEqual(rows.map((e) => e.args.to), ["s1", ...others.map((o) => o.id)]);
});

await test("past the cap the list ends with a More… row that opens the picker", () => {
  const others = Array.from({ length: 300 }, (_, i) => space(`o${i}`, `Other ${i}`, []));
  const rows = menuEntries([space("s1", "Alpha", [tab("t1")]), ...others], "t1");
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.slice(0, 7).map((e) => e.args.to), ["s1", ...others.slice(0, 6).map((o) => o.id)]);
  assert.deepEqual(rows[7], { label: "More…", args: { tab: "t1" } });
});

await test("past the cap the tab's own space stays listed: it takes the last space row", () => {
  const others = Array.from({ length: 30 }, (_, i) => space(`o${i}`, `Other ${i}`, []));
  others.splice(20, 0, space("s1", "Alpha", [tab("t1")]));
  const rows = menuEntries(others, "t1");
  assert.deepEqual(rows.map((e) => e.args.to), ["o0", "o1", "o2", "o3", "o4", "o5", "s1", undefined]);
  assert.equal(rows[6].current, true);
  assert.equal(rows[7].label, "More…");
});

await test("only one space gives no rows", () => {
  assert.deepEqual(menuEntries([space("s1", "Alpha", [tab("t1"), tab("t2")])], "t2"), []);
});

await test("a long space name stays whole: the row cuts it to its width", () => {
  const long = "x".repeat(40);
  const [, row] = menuEntries([space("s1", "Alpha", [tab("t1")]), space("s2", long, [])], "t1");
  assert.equal(row.label, long);
});

await test("a split tab still gets rows (the popup refuses it)", () => {
  // menuEntries does not look at panes: two panes in t1 change nothing.
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Beta", [])];
  assert.equal(menuEntries(spaces, "t1").length, 2);
});

// ---- the popup, opened with props ----

registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    // The build copies move.js next to the menu adapter; in the repo it lives in the mod.
    if (specifier === "./move.js" && context.parentURL?.endsWith("/overrides/move-tab-menu.js")) {
      return { url: new URL("../mods/move-tab/move.js", import.meta.url).href, shortCircuit: true };
    }
    if (specifier === "./sleep.js" && /\/overrides\/sleep-tab-(menu|bar)\.js$/.test(context.parentURL ?? "")) {
      return { url: new URL("../mods/sleep-tab/sleep.js", import.meta.url).href, shortCircuit: true };
    }
    if (specifier === "./status.js" && /\/overrides\/tab-status-(menu|bar)\.js$/.test(context.parentURL ?? "")) {
      return { url: new URL("../mods/tab-status/status.js", import.meta.url).href, shortCircuit: true };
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

// Opens the popup the way Herdr would and waits for its async work.
async function open(props) {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" }, props });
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

await test("popup with a tab and a target starts the runner for that tab and closes, with nothing in between", async () => {
  const { text } = await open({ tab: "t2", to: "s2", overlay: "o1" });
  assert.deepEqual(fake.moves(), [["term2", "s1", "s2", '"two"', ""]]);
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.equal(fake.app.toasts.length, 0);
  assert.ok(!text().includes("Moving"), "no status view");
  assert.ok(fake.app.runs.every((r) => r.opts?.timeout >= 60000), "the runner is not cut off at exec's 30 s default");
});

await test("an unnamed tab moves as unnamed; a named pane keeps its name", async () => {
  fake.reset({ ...world(), props: null });
  const w = world();
  w.spaces[0].tabs[1] = { id: "t2", name: "2", named: false };
  w.panes[1].name = "logs";
  fake.reset({ ...w, focused: { space: "s1", tab: "t1" }, props: { tab: "t2", to: "s2", overlay: "o1" } });
  const view = new MoveTab();
  view.init(null, { focus_handle: () => ({ focus() {} }), spawn() {}, notify() {} });
  assert.deepEqual(fake.moves(), [["term2", "s1", "s2", '""', '"logs"']]);
});

await test("popup refuses a split tab with a toast and closes", async () => {
  await open({ tab: "t4", to: "s1", overlay: "o1" });
  assert.deepEqual(fake.moves(), []);
  assert.match(fake.app.toasts[0]?.body ?? "", /one terminal pane/);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup asks before moving a space's last tab; Esc cancels", async () => {
  const { view, cx, text } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  assert.deepEqual(fake.moves(), []);
  assert.ok(text().includes("«Gamma» has no other tab and will close."));
  assert.ok(text().includes("Move and close «Gamma»"));
  assert.ok(text().includes("Cancel"));
  view.key({ key: "escape" }, cx);
  assert.deepEqual(fake.moves(), []);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup moves the last tab after Enter", async () => {
  const { view, cx } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  view.key({ key: "enter" }, cx);
  assert.deepEqual(fake.moves(), [["term5", "s3", "s1", '"five"', ""]]);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup moves the last tab after a click on the confirm row", async () => {
  const { view, cx } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  fake.findClick(view.render(cx).node, "Move and close")(null, cx);
  assert.deepEqual(fake.moves(), [["term5", "s3", "s1", '"five"', ""]]);
});

await test("popup with only a tab is the picker for that tab, not the focused one", async () => {
  const { view, text } = await open({ tab: "t2", overlay: "o1" });
  assert.equal(view.src.tab, "t2");
  assert.deepEqual(fake.moves(), []);
  assert.ok(text().includes("Move «two» from «Alpha» to…"));
  assert.deepEqual(view.targets().map((s) => s.name), ["Alpha", "Beta", "Gamma"]);
});

await test("picker: the tab's own space is listed with a check and the cursor; other spaces have a folder", async () => {
  const { view, cx } = await open({ tab: "t3", overlay: "o1" });
  assert.equal(view.targets()[view.at].name, "Beta", "the cursor starts on the tab's own space");
  const node = view.render(cx).node;
  assert.match(fake.iconOf(fake.findRow(node, "Beta")), /workspace-chrome\/check\.svg$/);
  assert.match(fake.iconOf(fake.findRow(node, "Alpha")), /workspace-chrome\/folder\.svg$/);
  assert.match(fake.iconOf(fake.findRow(node, "Gamma")), /workspace-chrome\/folder\.svg$/);
});

await test("picker: Enter or a click on the tab's own space closes the popup and moves nothing", async () => {
  const enter = await open({ tab: "t2", overlay: "o1" });
  enter.view.enter(enter.cx);
  assert.deepEqual(fake.moves(), []);
  assert.deepEqual(fake.app.toasts, []);
  assert.deepEqual(fake.app.closed, ["o1"]);
  // A space's last tab: no "Move and close" question for its own space.
  const last = await open({ tab: "t5", overlay: "o2" });
  fake.findClick(last.view.render(last.cx).node, "Gamma")(null, last.cx);
  assert.deepEqual(fake.moves(), []);
  assert.deepEqual(fake.app.toasts, []);
  assert.deepEqual(fake.app.closed, ["o2"]);
  assert.ok(!last.text().includes("Move and close"));
  // Opened with the own space as the target, as the menu never does.
  await open({ tab: "t5", to: "s3", overlay: "o3" });
  assert.deepEqual(fake.moves(), []);
  assert.deepEqual(fake.app.toasts, []);
  assert.deepEqual(fake.app.closed, ["o3"]);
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
  assert.deepEqual(fake.moves(), []);
  assert.ok(text().includes("Move and close «Gamma»"));
});

await test("a tab that became its space's last one since the popup opened asks first", async () => {
  const { view, cx, text } = await open({ tab: "t1", overlay: "o1" });
  fake.app.spaces[0].tabs = fake.app.spaces[0].tabs.filter((t) => t.id !== "t2");
  fake.app.panes = fake.app.panes.filter((p) => p.tab !== "t2");
  view.at = 1;
  view.enter(cx);
  assert.deepEqual(fake.moves(), []);
  assert.ok(text().includes("«Alpha» has no other tab and will close."));
});

await test("every open runs a sweep; failures it prints become toasts, and a plain open then closes", async () => {
  const work = [];
  const cx = { focus_handle: () => ({ focus() {} }), spawn: (fn) => work.push(fn(cx)), sleep: async () => {}, notify() {} };
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" }, props: { overlay: "o9" } });
  fake.app.failures = "Terminal term2 has ended.\n";
  new MoveTab().init(null, cx);
  while (work.length) await work.shift();
  assert.deepEqual(fake.app.runs.map((r) => r.args[0]), ["sweep"]);
  assert.equal(fake.app.toasts[0]?.body, "Terminal term2 has ended.");
  assert.equal(fake.app.toasts[0]?.level, "error");
  assert.deepEqual(fake.app.closed, ["o9"]);
});

// ---- the runner, against a fake herdr-app ----

const RUN_DIR = realpathSync(mkdtempSync(join(tmpdir(), "move-tab-runner-")));
const BIN = join(RUN_DIR, "bin");
mkdirSync(BIN);
writeFileSync(join(BIN, "herdr-app"), `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(new URL("./fake-herdr-app.mjs", import.meta.url))}" "$@"\n`, { mode: 0o755 });
const STATE = join(RUN_DIR, "state.json");
const RECORDS = join(RUN_DIR, "records");

// Alpha: two tabs (tb2 is unnamed "2"); Beta: one tab. term2 runs in tb2.
function window(extra = {}) {
  rmSync(RECORDS, { recursive: true, force: true });
  const state = {
    spaces: [
      { id: "spA", name: "Alpha", tabs: [{ id: "tb1", name: "one", terminals: [{ terminal: "term1", pane: "p1" }] }, { id: "tb2", name: "2", terminals: [{ terminal: "term2", pane: "p2" }] }] },
      { id: "spB", name: "Beta", tabs: [{ id: "tb3", name: "three", terminals: [{ terminal: "term3", pane: "p3" }] }] },
    ],
    shown: "spA", live: ["term1", "term2", "term3"], fail: {}, seq: 0, sent: [], ...extra,
  };
  writeFileSync(STATE, JSON.stringify(state));
}
const runner = (...args) => spawnSync("/bin/sh", ["-c", RUNNER, "move-tab", ...args], {
  encoding: "utf8", env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, FAKE_HERDR_STATE: STATE, HERDR_MOVE_TAB_DIR: RECORDS },
});
const stateNow = () => JSON.parse(readFileSync(STATE, "utf8"));
const whereIs = (terminal) => {
  for (const s of stateNow().spaces) for (const [i, t] of s.tabs.entries()) {
    if (t.terminals.some((x) => x.terminal === terminal)) return { space: s.id, index: i, tab: t };
  }
  return null;
};
const sentNames = () => stateNow().sent.map(([n]) => n);
const records = () => (existsSync(RECORDS) ? readdirSync(RECORDS) : []);

await test("runner: park, select, keep, names, select the tab; nothing left behind", () => {
  window();
  const r = runner("move", "term2", "spA", "spB", '""', '"logs"');
  assert.equal(r.status, 0, r.stderr);
  const at = whereIs("term2");
  assert.equal(at.space, "spB");
  assert.equal(at.index, 1, "lands last");
  assert.equal(at.tab.name, "2", "unnamed again: called by its number");
  assert.deepEqual(sentNames(), ["terminal.park", "space.select", "terminal.keep", "tab.rename", "pane.rename", "tab.select", "pane.focus"]);
  assert.deepEqual(stateNow().sent[4][1], { pane: at.tab.terminals[0].pane, name: "logs" });
  assert.deepEqual(records(), [], "no record, no lock, no failure note");
});

await test("runner: a keep that fails in the target puts the tab back in the source space and says so", () => {
  window({ fail: { "terminal.keep": 1 } });
  const r = runner("move", "term2", "spA", "spB", '"two"', "");
  assert.equal(r.status, 1);
  assert.equal(whereIs("term2").space, "spA");
  assert.equal(whereIs("term2").tab.name, "two");
  assert.match(r.stderr, /back where it was/);
  assert.ok(!sentNames().includes("mod.open"), "with its own folder the runner opens no popup");
  assert.match(runner("sweep").stdout, /back where it was/, "the next sweep prints the note once");
  assert.equal(runner("sweep").stdout, "");
});

await test("runner: a target space that is gone also ends in the source space", () => {
  window();
  const r = runner("move", "term2", "spA", "spGone", '"two"', "");
  assert.equal(r.status, 1);
  assert.equal(whereIs("term2").space, "spA");
});

await test("runner: the last tab of a space moves (its space closes) and lands in the target", () => {
  window();
  const r = runner("move", "term3", "spB", "spA", '"three"', "");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(whereIs("term3").space, "spA");
  assert.ok(!stateNow().spaces.some((s) => s.id === "spB"));
});

await test("runner: when target and source both refuse, the tab is shown in the space that is shown", () => {
  window({ fail: { "terminal.keep": 2 } });
  const r = runner("move", "term2", "spA", "spB", '"two"', "");
  assert.equal(r.status, 1);
  assert.ok(whereIs("term2"), "the terminal has a pane");
});

await test("runner: a terminal that never gets a pane is named, with the command that shows it", () => {
  window({ fail: { "terminal.keep": 9 } });
  const r = runner("move", "term2", "spA", "spB", '"two"', "");
  assert.equal(r.status, 1);
  assert.equal(whereIs("term2"), null);
  assert.match(r.stderr, /term2 is running but has no pane.*herdr-app do terminal\.keep/s);
  assert.deepEqual(records().sort(), ["failed", "term2.lock"], "the record stays for the next sweep");
});

await test("runner: a second request for a terminal that is being moved does nothing (hover and click)", () => {
  window();
  mkdirSync(join(RECORDS, "term2.lock"), { recursive: true });
  writeFileSync(join(RECORDS, "term2.lock/pid"), String(process.pid));
  const r = runner("move", "term2", "spA", "spB", '"two"', "");
  assert.equal(r.status, 3);
  assert.deepEqual(stateNow().sent, []);
});

await test("runner: a sweep finishes a move whose runner died, with the tab's names", () => {
  window();
  // The runner was killed after the park: the terminal has no pane, its record names a dead pid.
  const s = stateNow();
  s.spaces[0].tabs = s.spaces[0].tabs.filter((t) => t.id !== "tb2");
  writeFileSync(STATE, JSON.stringify(s));
  mkdirSync(join(RECORDS, "term2.lock"), { recursive: true });
  writeFileSync(join(RECORDS, "term2.lock/pid"), "999999");
  writeFileSync(join(RECORDS, "term2.lock/args"), ["term2", "spA", "spB", '"two"', ""].join("\n") + "\n");
  const r = runner("sweep");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(whereIs("term2").space, "spB");
  assert.equal(whereIs("term2").tab.name, "two");
  assert.deepEqual(records(), []);
});

await test("runner: a terminal that ended is reported, not waited for", () => {
  window({ live: ["term1", "term3"] });
  const r = runner("move", "term2", "spA", "spB", '"two"', "");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /term2 has ended/);
  assert.deepEqual(records(), ["failed"]);
});

await test("runner: names and ids with quotes, $(), backticks, ;, newlines and a leading - run nothing and move as asked", () => {
  const hit = join(RUN_DIR, "hit");
  const evil = (tag) => `-${tag} "q" 'q' $(touch ${hit}-${tag}-a) \`touch ${hit}-${tag}-b\` ; touch ${hit}-${tag}-c \\ $HOME\nline2 | & > ${hit}-${tag}-d`;
  // Herdr ids are [a-z0-9]; these add the shell characters that fit in a JSON string and a file name.
  const id = (base) => `${base}-$(touch hit-id)\`touch hit-id2\`;&|*?~`;
  const [T, A, B] = ["-" + id("t"), id("spA"), id("spB")];
  window();
  const s = stateNow();
  s.spaces[0].id = A;
  s.spaces[1].id = B;
  s.spaces[0].tabs[1].terminals[0].terminal = T;
  s.shown = A;
  s.live = ["term1", T, "term3"];
  writeFileSync(STATE, JSON.stringify(s));
  const source = { terminal: T, space: A, tab_named: true, tab_name: evil("tab"), pane_name: evil("pane") };
  const r = spawnSync("/bin/sh", runnerArgs("move", source, B), {
    cwd: RUN_DIR, encoding: "utf8", env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, FAKE_HERDR_STATE: STATE, HERDR_MOVE_TAB_DIR: RECORDS },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(RUN_DIR).filter((f) => f.startsWith("hit")), [], "no command in a name or id ran");
  const at = whereIs(T);
  assert.equal(at.space, B);
  assert.equal(at.tab.name, evil("tab"), "the tab keeps its exact name");
  const pane = stateNow().sent.find(([n]) => n === "pane.rename")[1];
  assert.deepEqual(pane, { pane: at.tab.terminals[0].pane, name: evil("pane") });
  assert.deepEqual(records(), []);
});

await test("runner: ids of another machine (machine/id) move and land in the target", () => {
  window();
  const s = stateNow();
  for (const sp of s.spaces) {
    sp.id = `box/${sp.id}`;
    for (const t of sp.tabs) { t.id = `box/${t.id}`; for (const x of t.terminals) { x.terminal = `box/${x.terminal}`; x.pane = `box/${x.pane}`; } }
  }
  s.shown = "box/spA";
  s.live = s.live.map((t) => `box/${t}`);
  writeFileSync(STATE, JSON.stringify(s));
  const r = runner("move", "box/term2", "box/spA", "box/spB", '"two"', "");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(whereIs("box/term2").space, "box/spB");
  assert.deepEqual(records(), []);
});

await test("runner: a park that fails moves nothing and leaves a note for the popup", () => {
  window({ fail: { "terminal.park": 1 } });
  const r = runner("move", "term2", "spA", "spB", '"two"', "");
  assert.equal(r.status, 1);
  assert.equal(whereIs("term2").space, "spA");
  assert.match(runner("sweep").stdout, /^Nothing was moved: .*terminal\.park failed/);
  assert.deepEqual(records(), []);
});

await test("runner: a terminal that never gets a pane is tried by three sweeps, then left to its note", () => {
  window({ fail: { "terminal.keep": 99 } });
  runner("move", "term2", "spA", "spB", '"two"', "");
  runner("sweep");
  assert.ok(records().includes("term2.lock"));
  runner("sweep");
  assert.deepEqual(records(), [], "the third try drops the record");
  assert.equal(runner("sweep").stdout, "");
});

await test("runner: its default folder is per user, made 700, and a symlink there is refused", () => {
  const tmp = join(RUN_DIR, "tmpdir");
  mkdirSync(tmp);
  const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, FAKE_HERDR_STATE: STATE, TMPDIR: tmp };
  delete env.HERDR_MOVE_TAB_DIR;
  const dir = join(tmp, `herdr-move-tab-${process.getuid()}`);
  window();
  assert.equal(spawnSync("/bin/sh", ["-c", RUNNER, "move-tab", "sweep"], { env }).status, 0);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  rmSync(dir, { recursive: true });
  mkdirSync(join(tmp, "elsewhere"));
  symlinkSync(join(tmp, "elsewhere"), dir);
  const r = spawnSync("/bin/sh", ["-c", RUNNER, "move-tab", "sweep"], { env, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a folder of this user/);
  assert.deepEqual(stateNow().sent, []);
});

rmSync(RUN_DIR, { recursive: true, force: true });

// ---- the menu adapter ----

const menu = await import("../overrides/move-tab-menu.js");

await test("tab menu gets one move row whatever the number of spaces", () => {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" } });
  assert.deepEqual(menu.moveItems({ id: "t2", space: "s1" }), [["Move to space", "move-tab", { tab: "t2", list: true }]]);
});

await test("the space list has a row per space and no Back; a space row starts the move with no popup", () => {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" } });
  const rows = menu.spaceRows("t2");
  assert.deepEqual(rows.map((r) => [r.label, r.args, !!r.current]), [
    ["Alpha", { tab: "t2", to: "s1" }, true], ["Beta", { tab: "t2", to: "s2" }, false], ["Gamma", { tab: "t2", to: "s3" }, false],
  ]);
  menu.openMove(rows[2].args);
  assert.equal(fake.app.overlays.length, 0, "no popup");
  assert.deepEqual(fake.moves(), [["term2", "s1", "s3", '"two"', ""]]);
  assert.equal(fake.app.toasts.length, 0, "an unbuilt adapter never warns");
});

await test("a space row for a split tab says why with a toast; for a last tab it opens the popup to ask", () => {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" } });
  menu.openMove({ tab: "t4", to: "s1" });
  assert.match(fake.app.toasts[0]?.body ?? "", /one terminal pane/);
  menu.openMove({ tab: "t5", to: "s1" });
  assert.equal(fake.app.overlays[0].mod, "move-tab");
  assert.deepEqual(fake.app.overlays[0].props, { tab: "t5", to: "s1" });
  assert.deepEqual(fake.moves(), []);
});

await test("past 8 spaces the list ends with More…, which opens the popup's picker for the tab", () => {
  const many = world();
  for (let i = 0; i < 10; i++) many.spaces.push({ id: `x${i}`, name: `X${i}`, machine: null, tabs: [] });
  fake.reset({ ...many, focused: { space: "s1", tab: "t1" } });
  const rows = menu.spaceRows("t2");
  assert.equal(rows.length, 8);
  assert.equal(rows[7].label, "More…");
  menu.openMove(rows[7].args);
  assert.equal(fake.app.overlays[0].mod, "move-tab");
  assert.deepEqual(fake.app.overlays[0].props, { tab: "t2" });
});

await test("icons: folder for the move row and spaces, search for More…, never the terminal", () => {
  const icon = (args) => menu.moveIcon(args).match(/workspace-chrome\/(.+)\.svg$/)[1];
  assert.equal(icon({ tab: "t2", list: true }), "folder");
  assert.equal(icon({ tab: "t2", to: "s2" }), "folder");
  assert.equal(icon({ tab: "t2" }), "search");
});

await test("the move row ends in a chevron, as a row that opens a list does", () => {
  assert.match(fake.iconOf(menu.moveTrail(fake.theme()).node), /workspace-chrome\/chevron-right\.svg$/);
});

// The tab menu as the generated menu has it, and a menu view with fake timers.
const TAB_MENU = [["Rename", "tab.rename", { id: "t2" }], ["New tab", "tab.new", { space: "s1" }], ["Move to space", "move-tab", { tab: "t2", list: true }], ["Close", "tab.close", { id: "t2" }]];
const MOVE = 2;
const words = (node) => fake.textOf(node).split(/\s+/).filter(Boolean).join(" ");
function menuView({ pointer = { x: 100, y: 40 }, viewport = { width: 1400, height: 900 }, props: p = { overlay: "o1" }, list = TAB_MENU } = {}) {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" }, props: p });
  const timers = [];
  const view = { at: 0, redraws: 0 };
  const cx = {
    timer: { after: (ms, fn) => { const t = { ms, cancelled: false, cancel() { t.cancelled = true; }, fire() { if (!t.cancelled) fn(cx); } }; timers.push(t); return t; } },
    notify() { view.redraws++; },
    mouse_position: () => pointer,
    viewport_size: () => viewport,
    stop_propagation() {},
  };
  const hover = (i, on) => menu.hoverMove(view, i, list[i], on, cx);
  const key = (k) => menu.moveKey(view, { key: k }, list, cx);
  // `choose` of the generated menu: the move row opens the list, any other row chooses once.
  const choose = (i) => menu.openSide(view, i, list[i], cx) || menu.chooseOnce(view);
  const frame = () => menu.moveFrame(view, cx, () => fake.div().child("MENU"), list).node;
  return { view, cx, timers, hover, key, choose, frame, pending: () => timers.filter((t) => !t.cancelled) };
}

await test("resting on the move row opens the list after 300 ms and keeps the row highlighted; leaving first cancels", () => {
  const m = menuView();
  m.hover(MOVE, true);
  assert.equal(m.timers[0].ms, 300);
  m.hover(MOVE, false);
  m.timers[0].fire();
  assert.ok(!m.view.moveOpen, "left before 300 ms: no list");
  m.hover(MOVE, true);
  m.timers[1].fire();
  assert.equal(m.view.moveOpen, true);
  assert.equal(m.view.at, MOVE, "the move row is the selected one while the list is open");
  assert.ok(m.view.redraws > 0);
  m.hover(0, true);
  m.hover(MOVE - 1, true);
  assert.equal(m.timers.length, 4, "other rows start only the grace timer");
});

await test("another row of the menu closes the list after the grace delay; the list or the move row again keeps it", () => {
  const m = menuView();
  m.choose(MOVE);
  assert.equal(m.view.moveOpen, true, "a click opens it at once");
  m.hover(3, true);
  assert.equal(m.pending()[0].ms, 180);
  menu.hoverList(m.view, true);
  assert.equal(m.pending().length, 0, "pointer reached the list in time");
  m.hover(3, true);
  m.hover(MOVE, true);
  assert.equal(m.pending().length, 0, "back on the move row");
  m.hover(0, true);
  m.pending()[0].fire();
  assert.equal(m.view.moveOpen, false, "grace passed on another row: closed");
});

await test("one hover and one click give one list and one move", () => {
  const m = menuView();
  m.hover(MOVE, true);
  m.choose(MOVE);
  assert.equal(m.pending().length, 0, "the click took over the hover timer");
  const node = m.frame();
  const gamma = fake.findClick(node, "Gamma");
  gamma(null, m.cx);
  gamma(null, m.cx);
  assert.deepEqual(fake.moves(), [["term2", "s1", "s3", '"two"', ""]]);
  assert.deepEqual(fake.app.closed, ["o1"], "the popup closed once");
  assert.equal(m.choose(0), false, "nothing else is chosen after the pick");
});

await test("keys: Right or Enter on the move row opens the list on the tab's own space, Up/Down move in it, Enter picks; Left closes; Esc stays the menu's", () => {
  const m = menuView();
  m.view.at = MOVE;
  assert.equal(m.key("right"), true);
  assert.equal(m.view.moveOpen, true);
  assert.equal(m.view.moveAt, 0, "the cursor starts on Alpha, the tab's own space");
  assert.equal(m.key("down"), true);
  assert.equal(m.view.moveAt, 1);
  assert.equal(m.key("up"), true);
  assert.equal(m.view.moveAt, 0);
  assert.equal(m.key("up"), true);
  assert.equal(m.view.moveAt, 2, "wraps");
  assert.equal(m.key("left"), true);
  assert.equal(m.view.moveOpen, false);
  assert.equal(m.key("enter"), true);
  assert.equal(m.view.moveAt, 0, "opened again on the tab's own space");
  assert.equal(m.key("escape"), false, "the menu's own Esc closes the whole popup");
  m.key("down");
  m.key("down");
  assert.equal(m.key("enter"), true);
  assert.deepEqual(fake.moves(), [["term2", "s1", "s3", '"two"', ""]]);
  const other = menuView();
  assert.equal(other.key("right") || other.key("enter") || other.key("left"), false, "other rows: the menu's own keys");
  assert.ok(!other.view.moveOpen);
});

await test("the frame draws the menu, and the list beside it: right of it, left of it near the window's right edge", () => {
  const right = menuView();
  assert.ok(!fake.textOf(right.frame()).includes("Beta"), "closed: menu only");
  right.choose(MOVE);
  const kids = right.frame().kids;
  assert.deepEqual(kids.map(words), ["MENU", "Alpha Beta Gamma"]);
  const left = menuView({ pointer: { x: 1100, y: 40 } });
  left.choose(MOVE);
  assert.deepEqual(left.frame().kids.map(words), ["Alpha Beta Gamma", "MENU"]);
  assert.equal(menu.listSide({ x: 1100 }, { width: 1400 }), "left");
  assert.equal(menu.listSide({ x: 900 }, { width: 1400 }), "right");
  assert.equal(menu.listSide({ x: 900 }, { width: 1400 }, 2), "left", "zoom: the panels take twice the window px");
});

await test("the list marks the tab's own space: a check in the accent color, the cursor on it; other spaces a folder", () => {
  const m = menuView();
  m.choose(MOVE);
  const list = m.frame().kids[1];
  const alpha = fake.findRow(list, "Alpha");
  const beta = fake.findRow(list, "Beta");
  assert.match(fake.iconOf(alpha), /workspace-chrome\/check\.svg$/);
  assert.match(fake.iconOf(beta), /workspace-chrome\/folder\.svg$/);
  assert.equal(alpha.bg, "selected", "the cursor row, before any key");
  assert.equal(beta.bg, undefined);
});

await test("a click or Enter on the tab's own space closes the menu and moves nothing", () => {
  const click = menuView();
  click.choose(MOVE);
  fake.findClick(click.frame().kids[1], "Alpha")(null, click.cx);
  assert.deepEqual(fake.moves(), []);
  assert.deepEqual(fake.app.toasts, []);
  assert.deepEqual(fake.app.overlays, []);
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.equal(click.choose(0), false, "the menu acted once");
  const enter = menuView();
  enter.view.at = MOVE;
  enter.key("right");
  enter.key("enter");
  assert.deepEqual(fake.moves(), []);
  assert.deepEqual(fake.app.toasts, []);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("past 8 spaces a rule sits above More…, as above New list… in Move to List", () => {
  const m = menuView();
  for (let i = 0; i < 10; i++) fake.app.spaces.push({ id: `x${i}`, name: `X${i}`, machine: null, tabs: [] });
  m.choose(MOVE);
  const list = m.frame().kids[1];
  const rules = fake.nodesOf(list).filter((n) => n.bg === "border");
  assert.equal(rules.length, 1);
  assert.ok(fake.nodesOf(list).some((n) => n.kids.includes(rules[0]) && fake.textOf(n).trim() === "More…"));
});

await test("the listOpen prop (probe only) opens the menu as a click on the move row leaves it", () => {
  const m = menuView({ props: { overlay: "o1", listOpen: true } });
  const list = m.frame().kids[1];
  assert.ok(fake.textOf(list).includes("Beta"));
  assert.equal(m.view.at, MOVE);
  assert.equal(fake.findRow(list, "Alpha").bg, "selected");
  m.view.moveOpen = false;
  assert.equal(m.frame().kids.length, 1, "closed once, the prop does not open it again");
});

// ---- the Sleep row and the Sleeping chip ----

const sleepMenu = await import("../overrides/sleep-tab-menu.js");
const chip = await import("../overrides/sleep-tab-bar.js");
const SL = await import("../mods/sleep-tab/sleep.js");

// world() with Claude Code in t2 (by its program), t3 (by its app) and t6 on another machine.
function sleepWorld() {
  const w = world();
  w.panes[1] = { ...w.panes[1], program: { key: "claude" } };
  w.panes[2] = { ...w.panes[2], app: "claude-code" };
  w.spaces.push(space("r1", "Remote", [tab("t6")], "m2"));
  w.panes.push({ pane: "p6", tab: "t6", terminal: "term6", program: { key: "claude" } });
  return w;
}

await test("the Sleep row is there for a tab on this computer that runs Claude Code, and for no other tab", () => {
  fake.reset({ ...sleepWorld(), props: { overlay: "o1" } });
  assert.deepEqual(sleepMenu.sleepItems({ id: "t2", space: "s1" }), [["Sleep", "sleep-tab", { tab: "t2" }]]);
  assert.deepEqual(sleepMenu.sleepItems({ id: "t3", space: "s2" }), [["Sleep", "sleep-tab", { tab: "t3" }]]);
  assert.deepEqual(sleepMenu.sleepItems({ id: "t1", space: "s1" }), [], "a shell tab");
  assert.deepEqual(sleepMenu.sleepItems({ id: "t6", space: "r1" }), [], "a tab on another machine");
  fake.app.panes[1].terminal = null;
  assert.deepEqual(sleepMenu.sleepItems({ id: "t2", space: "s1" }), [], "a Claude pane without a terminal");
  assert.equal(sleepMenu.sleepIcon(), "mods/sleep-tab/moon.svg");
});

await test("choosing Sleep closes the menu and opens the sleep popup for that tab; other rows are left to the menu", () => {
  fake.reset({ ...sleepWorld(), props: { overlay: "o1" } });
  assert.equal(sleepMenu.chooseSleep(["Close", "tab.close", { id: "t2" }]), false);
  assert.equal(sleepMenu.chooseSleep(undefined), false);
  assert.deepEqual([fake.app.closed, fake.app.overlays], [[], []]);
  assert.equal(sleepMenu.chooseSleep(["Sleep", "sleep-tab", { tab: "t2" }]), true);
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.deepEqual(fake.app.overlays, [SL.sleepSpec("t2")]);
});

const sleeper = (id, space_id, more = {}) => ({
  id, slept_at: Date.now() - 60000, space_id, space_name: "x", space_named: true, tab_id: `gone-${id}`, tab_name: id, tab_named: true, ...more,
});
// The chip with s1 shown: two entries asleep in s1, one in s2, one waking and one whose tab is still open.
function chipWorld(entries) {
  fake.reset({ ...world(), props: null });
  fake.app.shared.set(SL.KEY, { v: 1, rev: 4, entries });
  return fake.app.spaces[0];
}
const chipEntries = () => [
  sleeper("aaaaaaa1", "s1"), sleeper("aaaaaaa2", "s1"), sleeper("bbbbbbb1", "s2"),
  sleeper("ccccccc1", "s1", { waking_at: Date.now() }), sleeper("ddddddd1", "s1", { tab_id: "t1" }),
];

await test("the chip shows the shown space's sleeping tabs: Sleeping 2, or the count alone when compact; none, no chip", () => {
  const s1 = chipWorld(chipEntries());
  const full = chip.sleepChip(s1, false).node;
  assert.equal(words(full), "Sleeping 2");
  assert.match(fake.iconOf(full), /mods\/sleep-tab\/moon\.svg$/);
  assert.equal(words(chip.sleepChip(s1, true).node), "2");
  assert.ok(chip.sleepWidth(s1, false) > chip.sleepWidth(s1, true) && chip.sleepWidth(s1, true) > 0);
  assert.equal(words(chip.sleepChip(fake.app.spaces[2], false).node), "", "Gamma has none");
  assert.equal(chip.sleepWidth(fake.app.spaces[2], false), 0);
  assert.equal(chip.sleepWidth(undefined, false), 0, "no space shown");
  chipWorld([]);
  assert.equal(words(chip.sleepChip(s1, false).node), "");
  fake.app.shared.set(SL.KEY, { v: 2, entries: [] });
  assert.equal(words(chip.sleepChip(s1, false).node), "", "an unreadable list shows nothing");
});

await test("a click on the chip opens the list of its space beside it, but not right after the list closed", () => {
  const s1 = chipWorld(chipEntries());
  const click = fake.findClick(chip.sleepChip(s1, false).node, "Sleeping");
  fake.app.shared.set(SL.CLOSED_KEY, Date.now() - 100);
  click(null, {});
  assert.deepEqual(fake.app.overlays, [], "the press that closed the list");
  fake.app.shared.set(SL.CLOSED_KEY, Date.now() - 1000);
  click(null, {});
  assert.deepEqual(fake.app.overlays, [SL.listSpec("s1")]);
});

// ---- the rename popup's openers ----

const renameOpen = await import("../overrides/rename-open.js");

await test("the Rename rows close the menu and open rename-prefill for that tab or space; other rows are left to the menu", () => {
  fake.reset({ ...world(), props: { overlay: "o1" } });
  assert.equal(renameOpen.chooseRename(["Close", "tab.close", { id: "t2" }]), false);
  assert.equal(renameOpen.chooseRename(undefined), false);
  assert.deepEqual([fake.app.closed, fake.app.overlays], [[], []]);
  assert.equal(renameOpen.chooseRename(["Rename", "tab.rename", { id: "t2" }]), true);
  assert.equal(renameOpen.chooseRename(["Rename", "space.rename", { id: "s1" }]), true);
  assert.deepEqual(fake.app.closed, ["o1", "o1"]);
  assert.deepEqual(fake.app.overlays, [renameOpen.renameSpec("tab", "t2"), renameOpen.renameSpec("space", "s1")]);
  assert.deepEqual(renameOpen.renameSpec("tab", "t2"), { mod: "rename-prefill", kind: "popup", width: 380, height: 200, props: { kind: "tab", id: "t2" } });
  assert.deepEqual(fake.app.log, [], "no tab.rename or space.rename runs");
});

// ---- the Status row, its list of states, the tab mark and the status chip ----

const statusMenu = await import("../overrides/tab-status-menu.js");
const statusBar = await import("../overrides/tab-status-bar.js");

// The tab menu with the Status row before the move row, as the generated menu has it with tab-status installed.
const STATUS_MENU = [TAB_MENU[0], TAB_MENU[1], ["Status", "tab-status", { tab: "t2", list: true }], TAB_MENU[2], TAB_MENU[3]];
const ST = 2;
const label = (terminal, value) => { fake.app.terminals.find((t) => t.address === terminal).labels = { "tab-status": value }; };

await test("the Status row is there for any tab on this computer, and for no other tab", () => {
  fake.reset({ ...sleepWorld(), props: { overlay: "o1" } });
  assert.deepEqual(statusMenu.statusItems({ id: "t1", space: "s1" }), [["Status", "tab-status", { tab: "t1", list: true }]]);
  assert.deepEqual(statusMenu.statusItems({ id: "t4", space: "s2" }), [["Status", "tab-status", { tab: "t4", list: true }]]);
  assert.deepEqual(statusMenu.statusItems({ id: "t6", space: "r1" }), [], "a tab on another machine");
  assert.deepEqual(statusMenu.statusItems(undefined), []);
  assert.equal(statusMenu.statusIcon(), "mods/workspace-chrome/circle-check.svg");
});

await test("the Status row opens the states beside the menu; a check on the tab's own state, its mark on the others, Clear under a rule only when set", () => {
  const m = menuView({ list: STATUS_MENU });
  m.choose(ST);
  assert.equal(m.view.moveOpen, true);
  let list = m.frame().kids[1];
  assert.equal(words(list), "Waits for you Ready to merge Done");
  assert.equal(fake.nodesOf(list).filter((n) => n.bg === "border").length, 0, "no rule without Clear");
  assert.equal(fake.iconOf(fake.findRow(list, "Waits")), undefined, "a mark, not an icon");
  assert.ok(fake.nodesOf(fake.findRow(list, "Waits")).some((n) => n.bg === "ansi3"), "the wait mark");
  label("term2", "ready");
  list = m.frame().kids[1];
  assert.equal(words(list), "Waits for you Ready to merge Done Clear");
  assert.match(fake.iconOf(fake.findRow(list, "Ready")), /workspace-chrome\/check\.svg$/);
  assert.match(fake.iconOf(fake.findRow(list, "Clear")), /workspace-chrome\/x\.svg$/);
  const rules = fake.nodesOf(list).filter((n) => n.bg === "border");
  assert.equal(rules.length, 1);
  assert.ok(fake.nodesOf(list).some((n) => n.kids.includes(rules[0]) && fake.textOf(n).trim() === "Clear"));
});

await test("a state picked sets it on the tab's terminals and closes the menu once; Clear clears; the current state changes nothing", async () => {
  const m = menuView({ list: STATUS_MENU });
  m.choose(ST);
  const ready = fake.findClick(m.frame().kids[1], "Ready");
  ready(null, m.cx);
  ready(null, m.cx);
  assert.deepEqual(fake.app.hc, [["label", "term2", "tab-status=ready"]]);
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.deepEqual(fake.moves(), []);
  const clear = menuView({ list: STATUS_MENU });
  label("term2", "wait");
  clear.choose(ST);
  fake.findClick(clear.frame().kids[1], "Clear")(null, clear.cx);
  assert.deepEqual(fake.app.hc, [["label", "term2", "tab-status="]]);
  const same = menuView({ list: STATUS_MENU });
  label("term2", "wait");
  same.choose(ST);
  fake.findClick(same.frame().kids[1], "Waits")(null, same.cx);
  assert.deepEqual(fake.app.hc, []);
  assert.deepEqual(fake.app.closed, ["o1"]);
  // A failed call says so.
  const failed = menuView({ list: STATUS_MENU });
  fake.app.hcResult = { code: 1, stdout: "", stderr: "no" };
  failed.choose(ST);
  fake.findClick(failed.frame().kids[1], "Done")(null, failed.cx);
  await new Promise((r) => setImmediate(r));
  assert.equal(fake.app.toasts[0]?.title, "Tab status");
});

await test("keys on the Status row: Right opens the states on the tab's own one, Down and Enter pick the next", () => {
  const m = menuView({ list: STATUS_MENU });
  label("term2", "ready");
  m.view.at = ST;
  assert.equal(m.key("right"), true);
  assert.equal(m.view.moveAt, 1, "on Ready to merge");
  m.key("down");
  m.key("enter");
  assert.deepEqual(fake.app.hc, [["label", "term2", "tab-status=done"]]);
});

await test("with the Status row above it the move row still opens the space list; resting on the other row switches the list", () => {
  const m = menuView({ list: STATUS_MENU });
  m.choose(ST + 1);
  assert.equal(words(m.frame().kids[1]), "Alpha Beta Gamma");
  m.hover(ST, true);
  assert.equal(m.pending()[0].ms, 300, "the open list's own row does not, another list row does");
  m.pending()[0].fire();
  assert.equal(m.view.at, ST);
  assert.equal(words(m.frame().kids[1]), "Waits for you Ready to merge Done");
  m.hover(ST, true);
  assert.equal(m.pending().length, 0, "back on the open row: nothing to start");
  const probe = menuView({ list: STATUS_MENU, props: { overlay: "o1", listOpen: true } });
  assert.equal(words(probe.frame().kids[1]), "Alpha Beta Gamma", "the probe opens the move list");
});

await test("the tab mark: a square for a set state, none without one", () => {
  fake.reset({ ...world(), props: null });
  assert.deepEqual(statusBar.statusMark("t2"), []);
  label("term2", "wait");
  const [mark] = statusBar.statusMark("t2");
  assert.equal(mark.node.bg, "ansi3");
  label("term4b", "done");
  assert.equal(statusBar.statusMark("t4")[0].node.bg, undefined, "done is an outline");
  label("term4a", "ready");
  assert.equal(statusBar.statusMark("t4")[0].node.bg, "ansi2", "the most urgent state of the tab");
});

await test("the chip counts Ready and Waits over all spaces, the count alone when compact, hidden at zero; a click opens the list", () => {
  fake.reset({ ...world(), props: null });
  assert.equal(words(statusBar.statusChip(false).node), "");
  assert.equal(statusBar.statusWidth(false), 0);
  label("term2", "wait");
  label("term3", "ready");
  label("term5", "ready");
  label("term1", "done");
  assert.equal(words(statusBar.statusChip(false).node), "Ready 2 · Waits 1");
  assert.equal(words(statusBar.statusChip(true).node), "2 · 1");
  assert.ok(statusBar.statusWidth(false) > statusBar.statusWidth(true) && statusBar.statusWidth(true) > 0);
  label("term3", "");
  label("term5", "done");
  assert.equal(words(statusBar.statusChip(false).node), "Waits 1", "a part at zero is left out");
  fake.findClick(statusBar.statusChip(false).node, "Waits")(null, {});
  assert.deepEqual(fake.app.log, [["run", "mod.open", { name: "tab-status" }]]);
});

await test("the chip also counts sleeping tabs that kept a wait or ready mark", () => {
  fake.reset({ ...world(), props: null });
  label("term2", "wait");
  const asleep = (id, tab_status) => ({ id, slept_at: 1, space_id: "s1", space_name: "S1", tab_id: `gone-${id}`, tab_name: id, tab_status });
  fake.app.shared.set("sleep-tab.tabs", { v: 1, rev: 1, entries: [asleep("sleep0001", "ready"), asleep("sleep0002", "wait"), asleep("sleep0003", "done")] });
  assert.equal(words(statusBar.statusChip(false).node), "Ready 1 · Waits 2");
});

await test("a click on the status chip right after the list closed does not open it again", () => {
  fake.reset({ ...world(), props: null });
  label("term2", "wait");
  const click = fake.findClick(statusBar.statusChip(false).node, "Waits");
  fake.app.shared.set("tab-status.closed-at", Date.now() - 100);
  click(null, {});
  assert.deepEqual(fake.app.log, [], "the press that closed the list");
  fake.app.shared.set("tab-status.closed-at", Date.now() - 1000);
  click(null, {});
  assert.deepEqual(fake.app.log, [["run", "mod.open", { name: "tab-status" }]]);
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
    for (const part of [
      'import { moveItems, openSide, hoverMove, moveKey, moveFrame, moveIcon, moveTrail, chooseOnce } from "./move-tab-menu.js";',
      "choose(i, cx) {\n    if (openSide(this, i, items(props(), this.git)[i], cx)) return;\n    if (!chooseOnce(this)) return;",
      'if (command === "move-tab") return moveIcon(args);',
      '.child(it[1] === "move-tab" ? moveTrail(t) : div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))',
      ".on_hover((on, cx) => hoverMove(this, i, it, on, cx))",
      "...moveItems(tg), [\"Close\", \"tab.close\"",
      ".on_key_down((e, cx) => {\n        if (moveKey(this, e, list, cx)) return cx.notify();",
      "render(cx) {\n    return moveFrame(this, cx, () => this.menuPanel(cx), items(props(), this.git));\n  }\n\n  menuPanel(cx) {\n    const t = theme();",
    ]) {
      assert.ok(once(menuJs, part), `menu clone has ${part} once`);
    }
    assert.ok(menuJs.startsWith(`// Generated by herdr-mods (overrides/apply.mjs) from Herdr ${src.version}, mod "menu"`));
    assert.ok(read(home, "mods/menu-move-tab/move-tab-menu.js").includes(`const STAMP = {"version":"${src.version}"};`));
    assert.equal(read(home, "mods/menu-move-tab/move.js"), read(REPO, "mods/move-tab/move.js"));
    assert.deepEqual(JSON.parse(read(home, "mods/menu-move-tab/mod.json")).cloned_from, { name: "menu", version: src.version });

    const barJs = read(home, `mods/${clone}/main.js`);
    assert.ok(once(barJs, 'mod: "menu-move-tab", kind: "popup", frame: "none", width: 404, props: { tab: "tab"'), "tab bar opens the generated menu, frameless, two panels wide");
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

// herdr-mods.json in the home gives a block of the generated layout to another mod, at every build.
function blockCases(src) {
  const version = src.ownVersion ? null : src.version;
  const tabbar = tabbarOf(src);
  const blocks = [];
  const find = (n) => {
    if (Array.isArray(n)) n.forEach(find);
    else if (n && typeof n === "object") {
      if (n.type === "block" && typeof n.id === "string") blocks.push(n);
      Object.values(n).forEach(find);
    }
  };
  find(JSON.parse(src.layout));
  const modBlocks = blocks.filter((b) => typeof b.content?.mod === "string");
  const target = modBlocks.find((b) => b.id === "spaces") ?? modBlocks.find((b) => b.content.mod !== tabbar);
  const barBlock = modBlocks.find((b) => b.content.mod === tabbar);
  const ownBlock = blocks.find((b) => typeof b.content?.mod !== "string");
  return test(`[${src.name}] herdr-mods.json swaps a block and survives a rebuild; a bad file stops the build and changes nothing`, () => {
    const home = newHome(src);
    const write = (value) => writeFileSync(join(home, "herdr-mods.json"), typeof value === "string" ? value : JSON.stringify(value));
    const blockOf = () => {
      const found = [];
      const walk = (n) => {
        if (Array.isArray(n)) n.forEach(walk);
        else if (n && typeof n === "object") {
          if (n.type === "block" && n.id === target.id) found.push(n);
          Object.values(n).forEach(walk);
        }
      };
      walk(JSON.parse(readFileSync(join(home, "layouts/main-move-tab.json"), "utf8")));
      return found[0].content;
    };
    mkdirSync(join(home, "mods/zz-side"), { recursive: true });
    writeFileSync(join(home, "mods/zz-side/mod.json"), '{"place":"none"}');
    const swap = { mod: "zz-side", props: { part: "x" } };
    write({ layout_blocks: { [target.id]: swap } });

    const built = apply(home, version);
    assert.equal(built.code, 0, built.out);
    assert.ok(built.out.includes(`note: herdr-mods.json: block "${target.id}" uses mod zz-side`), built.out);
    assert.deepEqual(blockOf(), swap);
    const text = readFileSync(join(home, "layouts/main-move-tab.json"), "utf8");
    assert.ok(once(text, `"mod": "${tabbar}-move-tab"`), "tab bar still on the clone");
    assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);
    assert.match(apply(home, version).out, /unchanged/, "a rebuild keeps the swap");
    assert.deepEqual(blockOf(), swap);

    // Each bad file stops the build: exit 1, a message that names the problem, the home as it was.
    const entry = (spec) => ({ layout_blocks: { [target.id]: spec } });
    const bad = [
      ["{ not json", /herdr-mods\.json: not JSON/],
      ["null", /want a JSON object/],
      ["[]", /want a JSON object/],
      [{ layout_block: {} }, /unknown key "layout_block"/],
      [{ layout_blocks: [] }, /"layout_blocks" must be an object/],
      [entry("zz-side"), /want \{"mod"/],
      [entry({ mod: "zz-side", prop: {} }), /unknown key "prop"/],
      [entry({ mod: 5 }), /"mod" must be a mod folder name/],
      [entry({ mod: ".." }), /"mod" must be a mod folder name/],
      [entry({ mod: "../zz-side" }), /"mod" must be a mod folder name/],
      [entry({ mod: "zz-side/x" }), /"mod" must be a mod folder name/],
      [entry({ mod: "zz-side", props: [] }), /"props" must be an object/],
      [entry({ mod: "zz-missing" }), /no mods\/zz-missing\/mod\.json/],
      [{ layout_blocks: { [target.id]: swap, "zz-no-such-block": swap } }, /block "zz-no-such-block": found 0 times/],
      ...(barBlock ? [[{ layout_blocks: { [barBlock.id]: swap } }, /holds the tab bar this build patches/]] : []),
      ...(ownBlock ? [[{ layout_blocks: { [ownBlock.id]: swap } }, /holds Herdr's own content/]] : []),
    ];
    const before = treeHash(home, (rel) => rel !== "herdr-mods.json");
    for (const [file, why] of bad) {
      write(file);
      const r = apply(home, version);
      assert.equal(r.code, 1, `${JSON.stringify(file)}: ${r.out}`);
      assert.match(r.out, why);
      assert.match(r.out, /nothing changed$/);
      assert.equal(treeHash(home, (rel) => rel !== "herdr-mods.json"), before, `${JSON.stringify(file)} changed the home`);
    }
    assert.deepEqual(blockOf(), swap);

    rmSync(join(home, "herdr-mods.json"));
    const undone = apply(home, version);
    assert.equal(undone.code, 0, undone.out);
    assert.deepEqual(blockOf(), target.content, "without the file the block is as shipped again");
  });
}

// herdr-mods.json "add_blocks" puts new mod blocks into a row or column of the generated layout.
function addCases(src) {
  const version = src.ownVersion ? null : src.version;
  const nodes = [];
  const find = (n) => {
    if (Array.isArray(n)) n.forEach(find);
    else if (n && typeof n === "object") {
      if (typeof n.type === "string" && typeof n.id === "string") nodes.push(n);
      Object.values(n).forEach(find);
    }
  };
  find(JSON.parse(src.layout));
  const box = nodes.find((n) => ["row", "column"].includes(n.type) && n.children?.length >= 2 && n.children.every((c) => typeof c.id === "string"));
  const block = nodes.find((n) => n.type === "block");
  return test(`[${src.name}] herdr-mods.json adds blocks and keeps them at a rebuild; a bad entry stops the build and changes nothing`, () => {
    const home = newHome(src);
    const write = (value) => writeFileSync(join(home, "herdr-mods.json"), typeof value === "string" ? value : JSON.stringify(value));
    const nodeOf = (id) => {
      let hit = null;
      const walk = (n) => {
        if (Array.isArray(n)) n.forEach(walk);
        else if (n && typeof n === "object") {
          if (n.id === id && typeof n.type === "string") hit = n;
          Object.values(n).forEach(walk);
        }
      };
      walk(JSON.parse(readFileSync(join(home, "layouts/main-move-tab.json"), "utf8")));
      return hit;
    };
    const childIds = () => nodeOf(box.id).children.map((c) => c.id);
    mkdirSync(join(home, "mods/zz-panel"), { recursive: true });
    writeFileSync(join(home, "mods/zz-panel/mod.json"), '{"place":"right"}');
    const panel = { into: box.id, after: box.children[0].id, mod: "zz-panel", props: { poll_seconds: 60 }, px: 340, padding: [0, 8] };
    const zero = { into: box.id, mod: "zz-panel", px: 0 };
    write({ add_blocks: { "zz-panel": panel, "zz-zero": zero } });

    const built = apply(home, version);
    assert.equal(built.code, 0, built.out);
    assert.ok(built.out.includes(`note: herdr-mods.json: block "zz-panel" with mod zz-panel added to "${box.id}"`), built.out);
    const shipped = box.children.map((c) => c.id);
    assert.deepEqual(childIds(), [shipped[0], "zz-panel", ...shipped.slice(1), "zz-zero"]);
    assert.deepEqual(nodeOf("zz-panel"), { id: "zz-panel", type: "block", content: { mod: "zz-panel", props: { poll_seconds: 60 } }, size: { px: 340 }, padding: [0, 8] });
    assert.deepEqual(nodeOf("zz-zero"), { id: "zz-zero", type: "block", content: { mod: "zz-panel" }, size: { px: 0 } });
    assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);
    assert.match(apply(home, version).out, /unchanged/, "a rebuild keeps the added blocks");

    const entry = (spec, id = "zz-new") => ({ add_blocks: { [id]: spec } });
    const bad = [
      [{ add_blocks: [] }, /"add_blocks" must be an object/],
      [entry(zero, "../x"), /add_blocks "\.\.\/x": the block id must be a plain name/],
      [entry("zz-panel"), /want \{"into"/],
      [entry({ ...zero, width: 3 }), /unknown key "width"/],
      [entry({ ...zero, mod: "zz-missing" }), /no mods\/zz-missing\/mod\.json/],
      [entry({ ...zero, mod: "../zz-panel" }), /"mod" must be a mod folder name/],
      [entry({ ...zero, props: [] }), /"props" must be an object/],
      [entry({ into: box.id, mod: "zz-panel" }), /"px" must be a number of pixels/],
      [entry({ ...zero, px: -1 }), /"px" must be a number of pixels/],
      [entry({ ...zero, padding: [1] }), /"padding" must be a number or \[vertical, horizontal\]/],
      [entry(zero, box.children[0].id), /the id is already used/],
      [entry({ ...zero, into: "zz-no-such-node" }), /"into" "zz-no-such-node" found 0 times/],
      [entry({ ...zero, into: block.id }), /"into" must be a row or a column/],
      [entry({ ...zero, after: "zz-no-such-node" }), /"after" "zz-no-such-node" is not a child/],
    ];
    const before = treeHash(home, (rel) => rel !== "herdr-mods.json");
    for (const [file, why] of bad) {
      write(file);
      const r = apply(home, version);
      assert.equal(r.code, 1, `${JSON.stringify(file)}: ${r.out}`);
      assert.match(r.out, why);
      assert.match(r.out, /nothing changed$/);
      assert.equal(treeHash(home, (rel) => rel !== "herdr-mods.json"), before, `${JSON.stringify(file)} changed the home`);
    }

    rmSync(join(home, "herdr-mods.json"));
    const undone = apply(home, version);
    assert.equal(undone.code, 0, undone.out);
    assert.deepEqual(childIds(), shipped, "without the file the container is as shipped again");
  });
}

// The sleep-tab mod as the build finds it: only its mod.json counts.
const installSleep = (home) => cpSync(join(REPO, "mods/sleep-tab"), join(home, "mods/sleep-tab"), { recursive: true });
const generated = (home) => treeHash(home, (rel) => rel === "mods" || rel === "layouts" || /^mods\/[^/]+-move-tab(\/|$)/.test(rel) || rel === "layouts/main-move-tab.json");

// With sleep-tab installed: the Sleep row in the menu, the chip in a sheet-tabs tab bar, the features in overrides.json, and --check tracking them.
function sleepCases(src) {
  const version = src.ownVersion ? null : src.version;
  const tabbar = tabbarOf(src);
  const clone = `${tabbar}-move-tab`;
  const read = (home, path) => readFileSync(join(home, path), "utf8");
  return Promise.all([
    test(`[${src.name}] sleep-tab adds the Sleep row and the Sleeping chip; --check follows its install and removal; without it the build is as before`, () => {
      const home = newHome(src);
      const plain = apply(home, version);
      assert.equal(plain.code, 0, plain.out);
      assert.ok(!plain.out.includes("Sleeping"), plain.out);
      const before = generated(home);
      const files = (dir) => readdirSync(join(home, dir)).sort();
      assert.ok(!files("mods/menu-move-tab").some((f) => f.startsWith("sleep")), "no sleep file without sleep-tab");
      assert.ok(!read(home, "mods/menu-move-tab/main.js").includes("sleep"), "no sleep hunk without sleep-tab");
      assert.equal(JSON.parse(read(home, "mods/menu-move-tab/overrides.json")).features, undefined);

      installSleep(home);
      const stale = apply(home, version, "--check");
      assert.equal(stale.code, 1);
      assert.match(stale.out, /^STALE .*sleep-tab installed since the build \(sleep_row, sleep_chip\)/);
      const built = apply(home, version);
      assert.equal(built.code, 0, built.out);
      const menuJs = read(home, "mods/menu-move-tab/main.js");
      for (const h of SLEEP_MENU_HUNKS) assert.ok(once(menuJs, h.replace), `menu: ${h.name}`);
      assert.equal(read(home, "mods/menu-move-tab/sleep-tab-menu.js"), read(REPO, "overrides/sleep-tab-menu.js"));
      assert.equal(read(home, "mods/menu-move-tab/sleep.js"), read(REPO, "mods/sleep-tab/sleep.js"));
      const barJs = read(home, `mods/${clone}/main.js`);
      for (const h of SLEEP_TABBAR_HUNKS) assert.ok(once(barJs, h.replace), `tab bar: ${h.name}`);
      const at = (part) => barJs.indexOf(part);
      assert.ok(at(".children(shown.map(item))") < at(".child(div().flex_1())") && at(".child(div().flex_1())") < at("sleepChip(space, compact)")
        && at("sleepChip(space, compact)") < at('panelButton("files"'), "the chip: after the scrolling tabs and the spacer, before Files");
      assert.equal(read(home, `mods/${clone}/sleep-tab-bar.js`), read(REPO, "overrides/sleep-tab-bar.js"));
      assert.equal(read(home, `mods/${clone}/sleep.js`), read(REPO, "mods/sleep-tab/sleep.js"));
      assert.deepEqual(JSON.parse(read(home, "mods/menu-move-tab/overrides.json")).features, { sleep_row: true, sleep_chip: true });
      assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);
      assert.match(apply(home, version).out, /unchanged/);

      rmSync(join(home, "mods/sleep-tab"), { recursive: true });
      assert.match(apply(home, version, "--check").out, /^STALE .*sleep-tab removed since the build \(sleep_row, sleep_chip\)/);
      assert.equal(apply(home, version).code, 0);
      assert.equal(generated(home), before, "removed again: the build is byte for byte the one without sleep-tab");
    }),
    test(`[${src.name}] a missing chip anchor stops the build and changes nothing`, () => {
      const home = newHome(src);
      installSleep(home);
      const anchor = ".child(div().flex_1())";
      const path = join(home, "mods", tabbar, "main.js");
      const text = readFileSync(path, "utf8").replace(anchor, ".child(div().flex_1().min_w(0))");
      writeFileSync(path, text);
      const installed = JSON.parse(readFileSync(join(home, "installed.json"), "utf8"));
      installed[tabbar]["main.js"] = fnv(Buffer.from(text));
      writeFileSync(join(home, "installed.json"), JSON.stringify(installed, null, 2));
      const before = treeHash(home);
      const r = apply(home, version);
      assert.equal(r.code, 1);
      assert.ok(r.out.includes(`anchor ${JSON.stringify(anchor)} found 0 times, want 1`), r.out);
      assert.match(r.out, /nothing changed$/);
      assert.equal(treeHash(home), before);
    }),
  ]);
}

const installRename = (home) => cpSync(join(REPO, "mods/rename-prefill"), join(home, "mods/rename-prefill"), { recursive: true });

// The generated menu and tab bar, loaded from a home under the fake app.
async function generatedMenu(home, tag) {
  const { default: Menu } = await import(`${join(home, "mods/menu-move-tab/main.js")}?${tag}`);
  fake.reset({ ...world(), focused: { space: "s1", tab: "t2" }, props: { overlay: "o1", tab: "tab", target: { id: "t2", space: "s1" } } });
  const cx = { focus_handle: () => ({ focus() {} }), spawn() {}, timer: { after: () => ({ cancel() {} }) }, notify() {}, stop_propagation() {} };
  const menu = new Menu();
  menu.init(fake.app.props, cx);
  return { menu, cx };
}

// With rename-prefill installed: the Rename rows and a double-click open it, the features in overrides.json, and --check tracking it.
function renameCases(src) {
  const version = src.ownVersion ? null : src.version;
  const tabbar = tabbarOf(src);
  const clone = `${tabbar}-move-tab`;
  const read = (home, path) => readFileSync(join(home, path), "utf8");
  return Promise.all([
    test(`[${src.name}] rename-prefill: the Rename rows and a double-click open it; --check follows it; without it the build is byte-identical`, async () => {
      const home = newHome(src);
      const plain = apply(home, version);
      assert.equal(plain.code, 0, plain.out);
      const before = generated(home);
      for (const dir of ["mods/menu-move-tab", `mods/${clone}`]) {
        for (const f of readdirSync(join(home, dir))) assert.ok(!readFileSync(join(home, dir, f)).toString().includes("rename-prefill"), `${dir}/${f}`);
      }
      assert.equal(JSON.parse(read(home, "mods/menu-move-tab/overrides.json")).features, undefined);

      installRename(home);
      const stale = apply(home, version, "--check");
      assert.equal(stale.code, 1);
      assert.match(stale.out, /^STALE .*rename-prefill installed since the build \(rename\)\. Run/);
      const built = apply(home, version);
      assert.equal(built.code, 0, built.out);
      const menuJs = read(home, "mods/menu-move-tab/main.js");
      for (const h of RENAME_MENU_HUNKS) assert.ok(once(menuJs, h.replace), `menu: ${h.name}`);
      const barJs = read(home, `mods/${clone}/main.js`);
      for (const h of RENAME_TABBAR_HUNKS) assert.ok(once(barJs, h.replace), `tab bar: ${h.name}`);
      assert.ok(!barJs.includes('run("tab.rename"'), "the tab bar runs no tab.rename");
      for (const dir of ["mods/menu-move-tab", `mods/${clone}`]) assert.equal(read(home, `${dir}/rename-open.js`), read(REPO, "overrides/rename-open.js"));
      assert.deepEqual(JSON.parse(read(home, "mods/menu-move-tab/overrides.json")).features, { rename: true });
      assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);

      // The generated menu: Rename opens the popup and runs nothing; its hint is the popup's key; Close still runs.
      const { menu, cx } = await generatedMenu(home, `${src.name}-rename`);
      fake.app.keys = [{ section: "global", keys: "cmd-r", action: "mod.open:rename-prefill" }, { section: "global", keys: "cmd-w", action: "tab.close" }];
      const panel = menu.menuPanel(cx).node;
      assert.match(fake.textOf(fake.findRow(panel, "Rename")).trim(), /^Rename ⌘R$/);
      fake.findClick(panel, "Rename")(null, cx);
      assert.deepEqual(fake.app.overlays, [renameOpen.renameSpec("tab", "t2")]);
      assert.deepEqual(fake.app.closed, ["o1"]);
      assert.deepEqual(fake.app.log.filter(([kind]) => kind === "run"), [], "no tab.rename runs");
      const again = await generatedMenu(home, `${src.name}-close`);
      fake.findClick(again.menu.menuPanel(again.cx).node, "Close")(null, again.cx);
      assert.ok(fake.app.log.some(([kind, name]) => kind === "run" && name === "tab.close"), JSON.stringify(fake.app.log));
      assert.deepEqual(fake.app.overlays, []);

      rmSync(join(home, "mods/rename-prefill"), { recursive: true });
      assert.match(apply(home, version, "--check").out, /^STALE .*rename-prefill removed since the build \(rename\)/);
      assert.equal(apply(home, version).code, 0);
      assert.equal(generated(home), before, "removed again: the build is byte for byte the one without rename-prefill");
    }),
    test(`[${src.name}] rename-prefill with sleep-tab: both rows work; --check names both mods in one line`, async () => {
      const home = newHome(src);
      assert.equal(apply(home, version).code, 0);
      installSleep(home);
      installRename(home);
      const stale = apply(home, version, "--check").out;
      assert.match(stale, /sleep-tab installed since the build \(sleep_row, sleep_chip\); rename-prefill installed since the build \(rename\)/);
      const built = apply(home, version);
      assert.equal(built.code, 0, built.out);
      assert.deepEqual(JSON.parse(read(home, "mods/menu-move-tab/overrides.json")).features, { sleep_row: true, sleep_chip: tabbar === "sheet-tabs", rename: true });
      const menuJs = read(home, "mods/menu-move-tab/main.js");
      for (const h of [...SLEEP_MENU_HUNKS, ...RENAME_MENU_HUNKS]) assert.ok(once(menuJs, h.anchor), `menu: ${h.name}`);
      assert.ok(menuJs.includes("chooseRename(items(props(), this.git)[i])) return;\n    if (chooseSleep("), "rename is checked, then sleep");
      for (const f of ["rename-open.js", "sleep-tab-menu.js", "sleep.js"]) assert.ok(existsSync(join(home, "mods/menu-move-tab", f)), f);
      if (tabbar === "sheet-tabs") for (const f of ["rename-open.js", "sleep-tab-bar.js"]) assert.ok(existsSync(join(home, `mods/${clone}`, f)), f);
      assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);
    }),
    test(`[${src.name}] a missing double-click anchor stops the build and changes nothing`, () => {
      const home = newHome(src);
      installRename(home);
      const anchor = RENAME_TABBAR_HUNKS[1].anchor;
      const path = join(home, "mods", tabbar, "main.js");
      const text = readFileSync(path, "utf8").replace(anchor, 'if (e.click_count >= 2) run("tab.rename", { id: c.id });');
      writeFileSync(path, text);
      const installed = JSON.parse(readFileSync(join(home, "installed.json"), "utf8"));
      installed[tabbar]["main.js"] = fnv(Buffer.from(text));
      writeFileSync(join(home, "installed.json"), JSON.stringify(installed, null, 2));
      const before = treeHash(home);
      const r = apply(home, version);
      assert.equal(r.code, 1);
      assert.ok(r.out.includes(`anchor ${JSON.stringify(anchor)} found 0 times, want 1`), r.out);
      assert.match(r.out, /nothing changed$/);
      assert.equal(treeHash(home), before);
    }),
  ]);
}

const installStatus = (home) => cpSync(join(REPO, "mods/tab-status"), join(home, "mods/tab-status"), { recursive: true });

// With tab-status installed: the Status row in the menu, the mark and the chip in a sheet-tabs tab bar, the features in overrides.json, and --check tracking them.
function statusCases(src) {
  const version = src.ownVersion ? null : src.version;
  const tabbar = tabbarOf(src);
  const chipped = tabbar === "sheet-tabs";
  const clone = `${tabbar}-move-tab`;
  const read = (home, path) => readFileSync(join(home, path), "utf8");
  return Promise.all([
    test(`[${src.name}] tab-status adds the Status row${chipped ? ", the mark and the chip" : ""}; --check follows it; without it the build is byte-identical`, async () => {
      const home = newHome(src);
      assert.equal(apply(home, version).code, 0);
      const before = generated(home);
      for (const dir of ["mods/menu-move-tab", `mods/${clone}`]) {
        for (const f of readdirSync(join(home, dir))) assert.ok(!f.includes("status"), `${dir}/${f}`);
        assert.ok(!/status(Items|Mark|Chip)|tab-status/.test(read(home, `${dir}/main.js`)), `${dir}/main.js`);
      }

      installStatus(home);
      const stale = apply(home, version, "--check");
      assert.equal(stale.code, 1);
      const want = chipped ? "status_row, status_chip" : "status_row";
      assert.ok(stale.out.includes(`tab-status installed since the build (${want})`), stale.out);
      const built = apply(home, version);
      assert.equal(built.code, 0, built.out);
      assert.equal(built.out.includes("the status mark and chip need the sheet-tabs tab bar"), !chipped, built.out);
      const menuJs = read(home, "mods/menu-move-tab/main.js");
      for (const h of STATUS_MENU_HUNKS) assert.ok(once(menuJs, h.replace), `menu: ${h.name}`);
      assert.equal(read(home, "mods/menu-move-tab/tab-status-menu.js"), read(REPO, "overrides/tab-status-menu.js"));
      assert.equal(read(home, "mods/menu-move-tab/status.js"), read(REPO, "mods/tab-status/status.js"));
      const barJs = read(home, `mods/${clone}/main.js`);
      for (const h of STATUS_TABBAR_HUNKS) assert.equal(once(barJs, h.replace), chipped, `tab bar: ${h.name}`);
      assert.equal(existsSync(join(home, `mods/${clone}/tab-status-bar.js`)), chipped);
      assert.deepEqual(JSON.parse(read(home, "mods/menu-move-tab/overrides.json")).features, { status_row: true, status_chip: chipped });
      assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);

      // The generated menu: Status sits before Move to space, ends in a chevron and opens the states.
      const { menu, cx } = await generatedMenu(home, `${src.name}-status`);
      const panel = menu.menuPanel(cx).node;
      const text = words(panel);
      assert.ok(text.indexOf("Status") >= 0 && text.indexOf("Status") < text.indexOf("Move to space"), text);
      assert.match(fake.iconOf(fake.findRow(panel, "Status")), /workspace-chrome\/circle-check\.svg$/);
      fake.findClick(panel, "Status")(null, cx);
      assert.equal(words(menu.render(cx).node.kids[1]), "Waits for you Ready to merge Done");
      fake.findClick(menu.render(cx).node.kids[1], "Ready")(null, cx);
      assert.deepEqual(fake.app.hc, [["label", "term2", "tab-status=ready"]]);

      rmSync(join(home, "mods/tab-status"), { recursive: true });
      assert.ok(apply(home, version, "--check").out.includes(`tab-status removed since the build (${want})`));
      assert.equal(apply(home, version).code, 0);
      assert.equal(generated(home), before, "removed again: the build is byte for byte the one without tab-status");
    }),
    test(`[${src.name}] tab-status with sleep-tab and rename-prefill: all rows, Status before Move, the status chip before the Sleeping chip`, () => {
      const home = newHome(src);
      installSleep(home);
      installRename(home);
      installStatus(home);
      const built = apply(home, version);
      assert.equal(built.code, 0, built.out);
      const menuJs = read(home, "mods/menu-move-tab/main.js");
      assert.ok(once(menuJs, "...statusItems(tg), ...moveItems(tg), ...sleepItems(tg), "), "Status, Move to space, Sleep");
      for (const f of ["status.js", "sleep.js", "rename-open.js", "tab-status-menu.js"]) assert.ok(existsSync(join(home, "mods/menu-move-tab", f)), f);
      if (chipped) {
        const barJs = read(home, `mods/${clone}/main.js`);
        assert.ok(once(barJs, "captionWidth - 28 - statusWidth(compact) - sleepWidth(space, compact)"));
        assert.ok(barJs.indexOf("statusChip(compact)") < barJs.indexOf("sleepChip(space, compact)"), "the status chip first");
        assert.ok(barJs.indexOf(".children(statusMark(c.id))") < barJs.indexOf(".child(div().min_w(0).max_w(170).truncate().child(name))"));
        assert.ok(barJs.indexOf(".child(div().min_w(0).max_w(170).truncate().child(name))") < barJs.indexOf('c.status === "working"'), "the mark left of the name, Herdr's marks right of it");
      }
      assert.equal(apply(home, version, "--check").out, `OK ${src.version}`);
    }),
  ]);
}

// The status hunks after every combination of the Sleep and Rename hunks, as apply.mjs orders them.
const combos = [[false, false], [true, false], [false, true], [true, true]];

const sources = [];
if (existsSync(join(REAL_HOME, "installed.json"))) sources.push(sourceFromInstalled());
else skipped.push("installed (no Herdr home)");
for (const tag of ["v0.1.18", "v0.1.20", "v0.1.21"]) {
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

// Each anchor is found exactly once in the source of every tag, also without a binary to build;
// the Sleep row's anchors after the move hunks, the chip's in a sheet-tabs tab bar.
for (const src of sources.filter((s) => s.name.startsWith("v"))) {
  await test(`[${src.name}] every anchor of patches.mjs is found once`, () => {
    let menuJs = src.files["mods/menu/main.js"].toString();
    for (const h of MENU_HUNKS) assert.ok(once(menuJs, h.anchor), `menu: ${h.name}`);
    for (const h of MENU_HUNKS) menuJs = menuJs.replace(h.anchor, () => h.replace);
    for (const h of SLEEP_MENU_HUNKS) assert.ok(once(menuJs, h.anchor), `menu: ${h.name}`);
    for (const h of RENAME_MENU_HUNKS) assert.ok(once(menuJs, h.anchor), `menu: ${h.name}`);
    for (const h of SLEEP_MENU_HUNKS) menuJs = menuJs.replace(h.anchor, () => h.replace);
    for (const h of RENAME_MENU_HUNKS) assert.ok(once(menuJs, h.anchor), `menu after the Sleep hunks: ${h.name}`);
    const barJs = src.files[`mods/${tabbarOf(src)}/main.js`].toString();
    assert.ok(once(barJs, TABBAR_ANCHOR), "tab bar");
    for (const h of RENAME_TABBAR_HUNKS) assert.ok(once(barJs, h.anchor), `tab bar: ${h.name}`);
    if (tabbarOf(src) === "sheet-tabs") for (const h of SLEEP_TABBAR_HUNKS) assert.ok(once(barJs, h.anchor), `tab bar: ${h.name}`);
  });
  await test(`[${src.name}] every status anchor is found once after the move hunks with and without the Sleep and Rename hunks`, () => {
    const applied = (text, hunks) => hunks.reduce((t, h) => {
      assert.ok(once(t, h.anchor), h.name);
      return t.replace(h.anchor, () => h.replace);
    }, text);
    const sheet = tabbarOf(src) === "sheet-tabs";
    for (const [sleep, rename] of combos) {
      const menuJs = applied(src.files["mods/menu/main.js"].toString(),
        [...MENU_HUNKS, ...(sleep ? SLEEP_MENU_HUNKS : []), ...(rename ? RENAME_MENU_HUNKS : [])]);
      for (const h of STATUS_MENU_HUNKS) assert.ok(once(menuJs, h.anchor), `menu (sleep ${sleep}, rename ${rename}): ${h.name}`);
      if (!sheet) continue;
      const barJs = applied(src.files[`mods/${tabbarOf(src)}/main.js`].toString(),
        [...(sleep ? SLEEP_TABBAR_HUNKS : []), ...(rename ? RENAME_TABBAR_HUNKS : [])]);
      for (const h of STATUS_TABBAR_HUNKS) assert.ok(once(barJs, h.anchor), `tab bar (sleep ${sleep}, rename ${rename}): ${h.name}`);
    }
  });
}

// In memory, for every combination of sleep-tab and rename-prefill: tab-status builds, with the mark and the chip only in sheet-tabs.
for (const src of sources) {
  await test(`[${src.name}] with tab-status the build adds the Status row with every combination of sleep-tab and rename-prefill`, () => {
    const chipped = tabbarOf(src) === "sheet-tabs";
    for (const [sleep, rename] of combos) {
      const home = newHome(src);
      installStatus(home);
      if (sleep) installSleep(home);
      if (rename) installRename(home);
      const out = build(home, src.version);
      assert.deepEqual(out.meta.features, {
        ...(sleep ? { sleep_row: true, sleep_chip: chipped } : {}), ...(rename ? { rename: true } : {}), status_row: true, status_chip: chipped,
      });
      const menu = out.mods["menu-move-tab"];
      const bar = out.mods[`${tabbarOf(src)}-move-tab`];
      for (const h of STATUS_MENU_HUNKS) assert.ok(once(menu["main.js"].toString(), h.replace), `menu: ${h.name}`);
      for (const h of STATUS_TABBAR_HUNKS) assert.equal(once(bar["main.js"].toString(), h.replace), chipped, `tab bar: ${h.name}`);
      assert.ok(menu["tab-status-menu.js"] && menu["status.js"]);
      assert.equal(!!bar["tab-status-bar.js"] && !!bar["status.js"], chipped);
      assert.equal(out.notes.some((n) => n.includes("the status mark and chip need the sheet-tabs tab bar")), !chipped, out.notes.join("; "));
    }
  });
}

// The build in memory, also for a version with no binary to check its mods: a `tabs` tab bar (0.1.18) gets the row and no chip.
for (const src of sources) {
  await test(`[${src.name}] with sleep-tab the build adds the Sleep row everywhere and the chip only to sheet-tabs`, () => {
    const home = newHome(src);
    installSleep(home);
    const out = build(home, src.version);
    const chipped = tabbarOf(src) === "sheet-tabs";
    assert.deepEqual(out.meta.features, { sleep_row: true, sleep_chip: chipped });
    assert.ok(out.mods["menu-move-tab"]["sleep-tab-menu.js"] && out.mods["menu-move-tab"]["sleep.js"]);
    const bar = out.mods[`${tabbarOf(src)}-move-tab`];
    assert.equal(!!bar["sleep-tab-bar.js"], chipped);
    assert.equal(bar["main.js"].toString().includes("sleepChip"), chipped);
    assert.equal(out.notes.some((n) => n.includes("the Sleeping chip needs the sheet-tabs tab bar")), !chipped, out.notes.join("; "));
  });
}

// In memory, also for 0.1.18's `tabs` tab bar: rename-prefill gets every hunk and its opener in both mods, with and without sleep-tab;
// the double-click of the generated tab bar opens the popup.
for (const src of sources) {
  await test(`[${src.name}] with rename-prefill the build patches the menu and the tab bar, with and without sleep-tab`, async () => {
    for (const sleep of [false, true]) {
      const home = newHome(src);
      installRename(home);
      if (sleep) installSleep(home);
      const out = build(home, src.version);
      const chipped = tabbarOf(src) === "sheet-tabs";
      assert.deepEqual(out.meta.features, sleep ? { sleep_row: true, sleep_chip: chipped, rename: true } : { rename: true });
      const menu = out.mods["menu-move-tab"];
      const bar = out.mods[`${tabbarOf(src)}-move-tab`];
      for (const h of RENAME_MENU_HUNKS) assert.ok(once(menu["main.js"].toString(), h.replace), `menu: ${h.name}`);
      for (const h of RENAME_TABBAR_HUNKS) assert.ok(once(bar["main.js"].toString(), h.replace), `tab bar: ${h.name}`);
      assert.ok(menu["rename-open.js"] && bar["rename-open.js"]);
      assert.equal(!!bar["sleep-tab-bar.js"], sleep && chipped);
    }
  });
}

// Herdr adds a link mod to a layout only once (seen.json), so every build must carry "link_handlers" itself.
for (const src of sources) {
  await test(`[${src.name}] the build keeps link_handlers: installed link mods, the previous build's order, bad input stops`, () => {
    const home = newHome(src);
    const linkMod = (name, json) => {
      mkdirSync(join(home, "mods", name), { recursive: true });
      writeFileSync(join(home, "mods", name, "mod.json"), typeof json === "string" ? json : JSON.stringify(json));
    };
    const linksOf = (out) => JSON.parse(out.layout).link_handlers;
    assert.equal(linksOf(build(home, src.version)), undefined, "no link mod: no key");

    linkMod("zz-links-b", { place: "none", link_handlers: [{ kind: "url", pattern: "^zz-b:" }] });
    linkMod("zz-links-a", { place: "none", link_handlers: [{ kind: "url", pattern: "^zz-a:" }] });
    linkMod("zz-plain", { place: "none", link_handlers: [] });
    assert.deepEqual(linksOf(build(home, src.version)), ["zz-links-a", "zz-links-b"]);

    // The previous build's order (and a name whose mod is gone) as Herdr or the owner left it.
    const prev = { ...JSON.parse(src.layout), cloned_from: { name: "main", version: src.version }, link_handlers: ["zz-gone", "zz-links-b"] };
    writeFileSync(join(home, "layouts/main-move-tab.json"), JSON.stringify(prev));
    assert.deepEqual(linksOf(build(home, src.version)), ["zz-links-b", "zz-links-a"]);

    writeFileSync(join(home, "layouts/main-move-tab.json"), JSON.stringify({ ...prev, link_handlers: "zz-links-b" }));
    assert.throws(() => build(home, src.version), /"link_handlers" must be a list of mod names/);
    writeFileSync(join(home, "layouts/main-move-tab.json"), JSON.stringify(prev));
    linkMod("zz-bad", { link_handlers: { kind: "url" } });
    assert.throws(() => build(home, src.version), /mods\/zz-bad\/mod\.json: "link_handlers" must be a list of rules/);
    linkMod("zz-bad", "{ not json");
    assert.throws(() => build(home, src.version), /mods\/zz-bad\/mod\.json: not JSON/);
  });
}

for (const src of sources) {
  if (!BINS[src.version]) {
    skipped.push(`${src.name} (no herdr-app ${src.version} binary to check its mods)`);
    continue;
  }
  await buildCases(src);
  await failCases(src);
  await blockCases(src);
  await addCases(src);
  if (tabbarOf(src) === "sheet-tabs") await sleepCases(src);
  await renameCases(src);
  await statusCases(src);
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
