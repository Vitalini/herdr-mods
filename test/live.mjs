// Live test of the move against the running Herdr app: `node test/live.mjs`.
// It makes its own spaces (named zz-move-test-*) with counter terminals, moves them with the
// runner of mods/move-tab/move.js, and closes them again. Every command it sends must name
// only objects it made; anything else aborts the run. The shown space, tab and pane are put
// back at the end, and the counts of spaces, tabs and terminals must match the start.
//
// The menu case runs the real menu path inside the app: a test mod (test/menu-probe) opens as
// a popup, closes itself and handles a space row with the menu adapter's openMove(), as the
// tab menu's space list does, for the ACTIVE tab of the shown space. For a tab named
// zz-move-test-shot it opens the generated tab menu with the space list open instead, for a
// screenshot. LIVE_OLD_PATH=1 makes it
// open the move-tab popup with { tab, to } instead, as the menu did up to 558742c: on that
// code the move stops after the park and the terminal is left without a pane.
//
// The reopen-tab case checks that a moved tab stays off its stack and a closed one lands once; since the run's closes push older
// entries off that 20-entry stack, a copy goes to mods/zz-move-test-stack/before.json in the app folder first, test/stack-probe
// puts it back at the end (also after Ctrl-C), and a run that could not keeps that folder, which stops the next run until it is used.

import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect, runnerArgs } from "../mods/move-tab/move.js";

const run = promisify(execFile);
const PREFIX = "zz-move-test";
const DIR = join(tmpdir(), "zz-move-test");
const RECORDS = `${DIR}/records`;
const COUNTER = ["/bin/sh", "-c", "i=0; while :; do i=$((i+1)); echo zz-tick $i; sleep 1; done"];
const APP_HOME = process.env.HERDR_APP_HOME ?? join(homedir(), ".config/herdr-app");
const PROBE = join(APP_HOME, "mods", `${PREFIX}-menu`);
const STACK_PROBE = join(APP_HOME, "mods", `${PREFIX}-stack`);
const BACKUP = join(STACK_PROBE, "before.json");
const DONE = join(STACK_PROBE, "done.json");
const SINCE = Date.now();
let first = null;
// The app's runners keep their records here (Herdr passes its TMPDIR, the same as a terminal's).
const APP_RECORDS = join(tmpdir(), `herdr-move-tab-${process.getuid()}`);
const REPO = fileURLToPath(new URL("..", import.meta.url));

// Ctrl-C (or SIGTERM, SIGHUP) stops the cases at their next step and the cleanup still runs; another one 2 s later exits at once, since a wrapper such as `timeout` can deliver the first one twice.
let stopped = null;
let stoppedAt = 0;
let cleaning = false;
let wake = () => {};
const halt = () => {
  if (stopped && !cleaning) throw new Error(`stopped by ${stopped}`);
};
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    if (stopped) {
      if (Date.now() - stoppedAt < 2000) return;
      console.log(`${sig} again: exiting now. If the stack was not put back, see ${BACKUP}`);
      process.exit(130);
    }
    stopped = sig;
    stoppedAt = Date.now();
    console.log(`${sig}: stopping, then cleaning up`);
    wake();
  });
}
const sleep = async (ms) => {
  halt();
  await new Promise((r) => {
    const t = setTimeout(r, ms);
    wake = () => { clearTimeout(t); r(); };
  });
  halt();
};
const sh = async (cmd, args) => {
  halt();
  return run(cmd, args);
};
const json = async (cmd, args) => JSON.parse((await sh(cmd, args)).stdout || "{}");
const ls = () => json("herdr-app", ["ls"]);
const status = () => json("herdr-app", ["status"]);
const hcGet = (t) => json("hc", ["get", t, "--json"]);
const readJsonOrNull = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};
// The reopen-tab stack as Herdr last saved it (null while the file is unreadable), and this run's entries in it.
const stackNow = () => {
  if (!existsSync(join(APP_HOME, "shared.json"))) return [];
  const all = readJsonOrNull(join(APP_HOME, "shared.json"));
  return all && (Array.isArray(all["reopen-tab.stack"]) ? all["reopen-tab.stack"] : []);
};
const fromRun = (e) => String(e?.space_name).startsWith(PREFIX);
const ownEntries = () => (stackNow() ?? []).filter((e) => e.closed_at >= SINCE && fromRun(e));
const entryKey = (e) => `${e.closed_at}|${e.space_name}|${e.tab_name}`;

// Only what this run made may be touched.
const mine = { spaces: new Set(), terminals: new Set() };
// `herdr-app ls` shows no pane names, so the names this run gave are kept here.
const paneNames = new Map();
async function owned() {
  const ids = new Set([...mine.spaces, ...mine.terminals]);
  for (const s of (await ls()).spaces) {
    if (!mine.spaces.has(s.id)) continue;
    for (const t of s.tabs) {
      ids.add(t.id);
      for (const x of t.terminals) ids.add(x.pane);
    }
  }
  return ids;
}
async function guarded(name, args) {
  const ids = await owned();
  for (const k of ["id", "space", "tab", "pane", "terminal"]) {
    if (args[k] !== undefined && !ids.has(args[k])) throw new Error(`ABORT: ${name} would touch ${k}=${args[k]}, not made by this test`);
  }
  if (name === "terminal.keep" && !mine.spaces.has((await status()).space)) {
    throw new Error("ABORT: terminal.keep would place a terminal in a space this test did not make");
  }
  const r = await sh("herdr-app", ["do", name, JSON.stringify(args)]).catch((e) => e);
  const out = JSON.parse(r.stdout || "{}");
  if (r.code || out.error) throw new Error(`${name}: ${out.error ?? r.stderr ?? r.message}`);
  if (name === "pane.rename") paneNames.set(args.pane, args.name);
  return out;
}

// Runs the runner as the app does, on this run's objects only, with its records in DIR.
async function runner(source, to) {
  for (const id of [source.terminal, source.space, to]) {
    if (!mine.terminals.has(id) && !mine.spaces.has(id)) throw new Error(`ABORT: the runner would touch ${id}, not made by this test`);
  }
  const r = spawnSync("/bin/sh", runnerArgs("move", source, to), { encoding: "utf8", env: { ...process.env, HERDR_MOVE_TAB_DIR: RECORDS } });
  return { code: r.status, stderr: r.stderr.trim() };
}
const sweep = () => spawnSync("/bin/sh", runnerArgs("sweep"), { encoding: "utf8", env: { ...process.env, HERDR_MOVE_TAB_DIR: RECORDS } });

// `herdr-app ls` in the shapes of the mod API's spaces() and panes(). It has no `named`:
// an unnamed tab is called by its position.
async function model() {
  const { spaces } = await ls();
  return {
    spaces: spaces.map((s) => ({
      id: s.id, name: s.name, machine: s.machine,
      tabs: s.tabs.map((t, i) => ({ id: t.id, name: t.name, named: t.name !== String(i + 1) })),
    })),
    panes: spaces.flatMap((s) => s.tabs.flatMap((t) => t.terminals.map((x) => ({ pane: x.pane, terminal: x.terminal, tab: t.id, name: paneNames.get(x.pane) ?? null })))),
  };
}
const spaceOf = async (id) => (await ls()).spaces.find((s) => s.id === id);
const tabOf = async (terminal) => {
  for (const s of (await ls()).spaces) for (const [i, t] of s.tabs.entries()) {
    if (t.terminals.some((x) => x.terminal === terminal)) return { space: s, tab: t, index: i + 1, pane: { ...t.terminals[0], name: paneNames.get(t.terminals[0].pane) ?? null } };
  }
  return null;
};
const tick = async (t) => {
  const out = (await sh("hc", ["read", t, "--lines", "5"])).stdout;
  const all = [...out.matchAll(/zz-tick (\d+)/g)];
  return all.length ? Number(all.at(-1)[1]) : 0;
};
const counts = (d) => ({
  spaces: d.spaces.length,
  tabs: d.spaces.reduce((n, s) => n + s.tabs.length, 0),
  terminals: d.spaces.reduce((n, s) => n + s.tabs.reduce((m, t) => m + t.terminals.length, 0), 0),
});

// oh-my-zsh asks at a shell's start when its update is due, in one shell at a time; a key other than y, n or Enter passes that shell on and changes nothing.
async function passShellQuestion(t) {
  if (!mine.terminals.has(t)) return;
  const last = (await sh("hc", ["read", t])).stdout.split("\n").filter((l) => l.trim()).at(-1) ?? "";
  if (last.startsWith("[oh-my-zsh] Would you like to update?")) await sh("hc", ["keys", t, "x"]);
}

async function newSpace(name, tab) {
  const r = await sh("herdr-app", ["do", "space.new", JSON.stringify({ name: `${PREFIX}-${name}`, folder: DIR, tab, argv: COUNTER, focus: false })]);
  const out = JSON.parse(r.stdout);
  mine.spaces.add(out.space);
  mine.terminals.add(out.terminal);
  return out;
}
async function newTab(space, name) {
  const out = await guarded("tab.new", { space, folder: DIR, argv: COUNTER, focus: false, ...(name ? { name } : {}) });
  mine.terminals.add(out.terminal);
  return out;
}

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

// Moves a terminal's tab with the runner; checks pid, counter, place and name.
async function moveAndCheck(label, terminal, target, expectName) {
  const m = await model();
  const from = await tabOf(terminal);
  const found = inspect(m.spaces, m.panes, from.tab.id);
  const pid = (await hcGet(terminal)).pid;
  const before = await tick(terminal);
  const r = await runner(found.source, target);
  // Read the selection at once: a click by the app's user later on is not the runner's doing.
  const st = await status();
  await sleep(1500);
  const after = await tabOf(terminal);
  const t = await spaceOf(target);
  const name = typeof expectName === "function" ? expectName(after) : expectName;
  check(`${label}: moved, same pid, counter goes on`, r.code === 0 && (await hcGet(terminal)).pid === pid && (await tick(terminal)) > before && before > 1, `exit ${r.code} ${r.stderr}`);
  check(`${label}: last tab in target, name "${name}"`, after?.space.id === target && after.index === t.tabs.length && after.tab.name === name, `got "${after?.tab.name}"`);
  check(`${label}: target shown, tab active`, st.space === target && st.tab === after?.tab.id, `shown ${st.space === target}, tab ${st.tab} vs ${after?.tab.id}`);
  return { from, after };
}

// The real menu path, `times` times: the probe mod moves the active tab of the shown space A.
async function menuCase(A, B, times) {
  const old = !!process.env.LIVE_OLD_PATH;
  for (let i = 1; i <= times; i++) {
    const t = await newTab(A.space);
    await sleep(1500);
    const at = await tabOf(t.terminal);
    await guarded("space.select", { id: A.space });
    await guarded("tab.select", { id: at.tab.id });
    await guarded("pane.focus", { pane: at.pane.pane });
    const pid = (await hcGet(t.terminal)).pid;
    await sh("herdr-app", ["do", "mod.open", JSON.stringify({ name: `${PREFIX}-menu` })]);
    let after = null;
    for (let w = 0; w < 50; w++) {
      after = await tabOf(t.terminal);
      if (after?.space.id === B.space) break;
      await sleep(200);
    }
    await sleep(300); // the runner names and selects the tab after it lands
    after = await tabOf(t.terminal);
    const st = await status();
    const ours = (st.overlays ?? []).filter((o) => /move-tab|zz-move-test/.test(o));
    check(`menu path #${i}${old ? " (old popup path)" : ""}: the active tab lands last in the target, named by its number, shown`,
      after?.space.id === B.space && after.tab.name === String(after.index) && st.space === B.space && st.tab === after.tab.id,
      after ? `in ${after.space.name} as "${after.tab.name}", shown ${st.space === B.space}` : "the terminal has no pane");
    check(`menu path #${i}: same pid, no move view left open`, (await hcGet(t.terminal)).pid === pid && ours.length === 0, `overlays ${JSON.stringify(st.overlays)}`);
    if (!after) {
      // Show this run's own terminal again before anything else.
      await guarded("space.select", { id: A.space });
      await guarded("terminal.keep", { terminal: t.terminal });
      await sleep(1000);
    }
  }
  const shot = join(tmpdir(), `${PREFIX}-menu-path.png`);
  await sh("herdr-app", ["shot", shot]).catch(() => {});
  console.log(`screenshot after the menu case: ${shot}`);
}

// The tab menu with the space list open beside it, for a screenshot: the probe opens the
// generated menu for a tab named zz-move-test-shot (in space C, where no other case counts
// tabs). Then the menu is closed again, and nothing of ours may stay on screen.
async function shotCase(C) {
  const t = await newTab(C.space, `${PREFIX}-shot`);
  await sleep(1500);
  const at = await tabOf(t.terminal);
  await guarded("space.select", { id: C.space });
  await guarded("tab.select", { id: at.tab.id });
  await guarded("pane.focus", { pane: at.pane.pane });
  const before = new Set((await status()).overlays ?? []);
  await sh("herdr-app", ["do", "mod.open", JSON.stringify({ name: `${PREFIX}-menu` })]);
  await sleep(1500);
  const opened = ((await status()).overlays ?? []).filter((o) => !before.has(o));
  const shot = join(tmpdir(), `${PREFIX}-side-list.png`);
  await sh("herdr-app", ["shot", shot]).catch(() => {});
  console.log(`screenshot of the tab menu with the list beside it: ${shot}`);
  check("side list: the probe opened one menu popup", opened.length === 1, JSON.stringify(opened));
  // `status` names an overlay by its mod, not its id; `overlay.close` with no id closes the
  // newest popup or dialog. Only when that is the menu this case opened.
  if ((await status()).overlays?.at(-1) === "menu-move-tab" && opened.length === 1) await sh("herdr-app", ["do", "overlay.close", "{}"]);
  await sleep(500);
  const left = ((await status()).overlays ?? []).filter((o) => !before.has(o));
  const closedShot = join(tmpdir(), `${PREFIX}-side-list-closed.png`);
  await sh("herdr-app", ["shot", closedShot]).catch(() => {});
  console.log(`screenshot after closing it: ${closedShot}`);
  check("side list: closed again, nothing of ours left open", left.length === 0, JSON.stringify(left));
}

// The stack is read after the close shows up, since a save holds every earlier change.
async function reopenCase(B, C) {
  if (!((await status()).overlays ?? []).includes("reopen-tab")) return console.log("SKIP reopen-tab: its tracker is not running");
  const moved = await newTab(C.space, `${PREFIX}-moved`);
  const closed = await newTab(C.space, `${PREFIX}-closed`);
  await sleep(2000);
  const m = await model();
  const r = await runner(inspect(m.spaces, m.panes, (await tabOf(moved.terminal)).tab.id).source, B.space);
  await sleep(3000); // longer than the tracker waits for a gone tab's running terminal
  const t0 = Date.now();
  await guarded("tab.close", { id: (await tabOf(closed.terminal)).tab.id, confirmed: true });
  while (Date.now() - t0 < 6000 && !ownEntries().length) await sleep(100);
  const ms = Date.now() - t0;
  await sleep(2000);
  const added = ownEntries().map((e) => e.tab_name);
  check("reopen-tab: a moved tab is not recorded as closed, a closed tab once", r.code === 0 && added.join() === `${PREFIX}-closed`, `recorded [${added}] ${ms} ms after the close`);
}

// Puts the stack copy back with the probe and reads it back from disk; returns what is wrong, or null.
async function restoreStack(startStack) {
  rmSync(DONE, { force: true });
  await sh("herdr-app", ["do", "mod.open", JSON.stringify({ name: `${PREFIX}-stack` })]);
  for (let i = 0; i < 100 && !existsSync(DONE); i++) await sleep(100);
  if (!readJsonOrNull(DONE)) return "the stack probe did not run";
  let saved = null;
  let lost = startStack;
  for (let i = 0; i < 100; i++) {
    saved = stackNow();
    const keys = new Set((saved ?? []).map(entryKey));
    lost = startStack.filter((e) => !keys.has(entryKey(e)));
    if (saved && !lost.length && !saved.some(fromRun)) return null;
    await sleep(100);
  }
  return saved ? `${lost.length} of ${startStack.length} entries from before the run missing, ${saved.filter(fromRun).length} of the run's left` : "shared.json unreadable";
}

// Each cleanup step runs even when an earlier one failed.
async function step(name, fn) {
  try {
    return await fn();
  } catch (e) {
    check(name, false, e.message);
    return undefined;
  }
}

async function main() {
  if (existsSync(STACK_PROBE)) {
    throw new Error(`ABORT: a previous run left ${STACK_PROBE}: its before.json is the reopen-tab stack from before that run. `
      + `Close any ${PREFIX} spaces, run herdr-app do mod.open '{"name":"${PREFIX}-stack"}' to put it back, check the stack, then delete that folder`);
  }
  const start = await status();
  let startStack = stackNow();
  for (let i = 0; i < 20 && !startStack; i++) {
    await sleep(100);
    startStack = stackNow();
  }
  if (!startStack) throw new Error(`ABORT: cannot read ${join(APP_HOME, "shared.json")}`);
  const startLs = await ls();
  if (JSON.stringify(startLs.spaces).includes(PREFIX)) throw new Error(`ABORT: something named ${PREFIX} exists already`);
  const foreign = existsSync(APP_RECORDS) ? readdirSync(APP_RECORDS).filter((f) => f.endsWith(".lock")) : [];
  if (foreign.length) throw new Error(`ABORT: ${APP_RECORDS} holds records of moves this test did not start: ${foreign.join(", ")}`);
  // The stack copy goes to disk before the first change and stays there until the stack is read back.
  mkdirSync(STACK_PROBE, { recursive: true });
  writeFileSync(BACKUP, JSON.stringify(startStack, null, 2) + "\n");
  cpSync(join(REPO, "test/stack-probe/mod.json"), join(STACK_PROBE, "mod.json"));
  writeFileSync(join(STACK_PROBE, "main.js"), readFileSync(join(REPO, "test/stack-probe/main.js"), "utf8")
    .replace("const BEFORE = null;", `const BEFORE = ${JSON.stringify(startStack)};`));
  console.log(`reopen-tab stack copy: ${BACKUP}`);
  try {
    mkdirSync(RECORDS, { recursive: true });
    // The probe mod is installed first: a mod folder written while its code runs is reloaded,
    // which strands its pending host calls. 15 s lets Herdr's file events settle.
    mkdirSync(PROBE, { recursive: true });
    cpSync(join(REPO, "test/menu-probe/mod.json"), join(PROBE, "mod.json"));
    const probe = readFileSync(join(REPO, "test/menu-probe/main.js"), "utf8");
    writeFileSync(join(PROBE, "main.js"), process.env.LIVE_OLD_PATH ? probe.replace("const OLD = false;", "const OLD = true;") : probe);
    cpSync(join(REPO, "overrides/move-tab-menu.js"), join(PROBE, "move-tab-menu.js"));
    cpSync(join(REPO, "mods/move-tab/move.js"), join(PROBE, "move.js"));
    // The run's first shell takes such a start question, so the counters of the cases start at once.
    first = (await newSpace("hold", `${PREFIX}-hold`)).terminal;
    await sleep(3000);
    const A = await newSpace("A", `${PREFIX}-1`);
    const t2 = await newTab(A.space); // unnamed
    const t3 = await newTab(A.space, `${PREFIX}-3`);
    const B = await newSpace("B", `${PREFIX}-b`);
    const C = await newSpace("C", `${PREFIX}-c`);
    const pane1 = (await tabOf(A.terminal)).pane.pane;
    await guarded("pane.rename", { pane: pane1, name: `${PREFIX}-pane` });
    await sleep(15000);

    await reopenCase(B, C);
    await shotCase(C);
    await menuCase(A, B, 3);

    // Named tab with a named pane.
    const one = await moveAndCheck("named tab", A.terminal, B.space, `${PREFIX}-1`);
    const a = await spaceOf(A.space);
    check("named tab: source keeps its other tabs", a?.tabs.map((t) => t.id).join() === one.from.space.tabs.filter((t) => t.id !== one.from.tab.id).map((t) => t.id).join());
    // `herdr-app ls` shows no pane names; the runner's pane.rename is checked offline.

    // Unnamed tab: goes by its position again, not by the terminal address.
    await moveAndCheck("unnamed tab", t2.terminal, B.space, (after) => String(after?.index));

    // Two-pane tab: refused, nothing changes.
    const bTab = (await tabOf(B.terminal)).tab.id;
    const extra = await guarded("pane.split", { direction: "right", pane: (await tabOf(B.terminal)).pane.pane, argv: COUNTER });
    if (extra.terminal) mine.terminals.add(extra.terminal);
    await sleep(500);
    const split = await model();
    const r4 = inspect(split.spaces, split.panes, bTab);
    check("split tab: refused", !!r4.error && !r4.source, r4.error);

    // The last tab of A: A closes, the tab lands in B (the popup asks before this).
    await moveAndCheck("last tab", t3.terminal, B.space, `${PREFIX}-3`);
    check("last tab: source space closed", !(await spaceOf(A.space)));

    // A runner killed after the park: the next sweep shows the terminal in the target.
    const pid1 = (await hcGet(A.terminal)).pid;
    await guarded("terminal.park", { terminal: A.terminal });
    for (let i = 0; i < 50 && (await tabOf(A.terminal)); i++) await sleep(100);
    mkdirSync(`${RECORDS}/${A.terminal}.lock`, { recursive: true });
    writeFileSync(`${RECORDS}/${A.terminal}.lock/pid`, "999999");
    writeFileSync(`${RECORDS}/${A.terminal}.lock/args`, [A.terminal, A.space, B.space, JSON.stringify(`${PREFIX}-1`), JSON.stringify(`${PREFIX}-pane`)].join("\n") + "\n");
    const r6 = sweep();
    const back = await tabOf(A.terminal);
    check("sweep: a killed move is finished in the target with its names", r6.status === 0 && back?.space.id === B.space && back.tab.name === `${PREFIX}-1` && (await hcGet(A.terminal)).pid === pid1, `${r6.status} ${back?.space.id === B.space} "${back?.tab.name}"`);
    check("sweep: record cleared", !readdirSync(RECORDS).length);

    // Target gone: the runner puts the tab back in its source space.
    const D = await newSpace("D", `${PREFIX}-d`);
    await guarded("space.close", { id: D.space, confirmed: true });
    await guarded("space.select", { id: C.space });
    const m = await model();
    const goneSrc = inspect(m.spaces, m.panes, (await tabOf(t2.terminal)).tab.id).source;
    const r7 = await runner(goneSrc, D.space);
    const back2 = await tabOf(t2.terminal);
    check("target gone: back in the source space, said so", r7.code === 1 && back2?.space.id === B.space && /back where it was/.test(r7.stderr), r7.stderr);
    check("target gone: the note is printed once by the next sweep", /back where it was/.test(sweep().stdout) && sweep().stdout === "");
  } catch (e) {
    check("run", false, e.message);
  } finally {
    cleaning = true;
    await step("pass the first shell's start question", async () => first && passShellQuestion(first));
    // Close what this run made, put the owner's view back, compare.
    await step("close the test spaces", async () => {
      for (const id of mine.spaces) {
        if (await spaceOf(id)) await guarded("space.close", { id, confirmed: true }).catch((e) => check(`close ${id}`, false, e.message));
      }
    });
    await sleep(1000);
    await step("end the test terminals", async () => {
      for (const t of mine.terminals) {
        if ((await hcGet(t).catch(() => ({}))).state === "live") await sh("hc", ["kill", t]).catch(() => {});
      }
    });
    const restore = [["space.select", { id: start.space }], ["tab.select", { id: start.tab }], ["pane.focus", { pane: start.focused_pane }]];
    for (const [name, args] of restore) if (args.id ?? args.pane) await sh("herdr-app", ["do", name, JSON.stringify(args)]).catch(() => {});
    // The closes above reach the reopen-tab stack within the tracker's wait; then put it back.
    await sleep(3000);
    const wrong = await step("put the reopen-tab stack back", () => restoreStack(startStack));
    check("reopen-tab stack as before the run", wrong === null, wrong || "");
    if (wrong === null) rmSync(STACK_PROBE, { recursive: true, force: true });
    else console.log(`The stack copy stays in ${BACKUP}. Run herdr-app do mod.open '{"name":"${PREFIX}-stack"}' to put it back, check the stack, then delete ${STACK_PROBE}`);
    rmSync(PROBE, { recursive: true, force: true });
    rmSync(DIR, { recursive: true, force: true });
    for (const t of mine.terminals) rmSync(`${APP_RECORDS}/${t}.lock`, { recursive: true, force: true });
    await sleep(500);
    await step("compare the end with the start", async () => {
      const endLs = await ls();
      const end = await status();
      const [c0, c1] = [counts(startLs), counts(endLs)];
      console.log(`counts before ${JSON.stringify(c0)} after ${JSON.stringify(c1)}`);
      check("counts equal", JSON.stringify(c0) === JSON.stringify(c1));
      check("selection restored", end.space === start.space && end.tab === start.tab && end.focused_pane === start.focused_pane);
      check("nothing named zz-move-test left, no move view open", !JSON.stringify(endLs.spaces).includes(PREFIX) && !(end.overlays ?? []).some((o) => o.includes(PREFIX) || o.includes("move-tab")), JSON.stringify(end.overlays));
      const endShot = join(tmpdir(), `${PREFIX}-end.png`);
      await sh("herdr-app", ["shot", endShot]).catch(() => {});
      console.log(`screenshot at the end: ${endShot}`);
      const states = await Promise.all([...mine.terminals].map(async (t) => (await hcGet(t).catch(() => ({ state: "gone" }))).state));
      check("test terminals ended", states.every((s) => s !== "live"), states.join(","));
    });
    console.log(results.every(Boolean) ? "PASS" : `FAIL ${results.filter((x) => !x).length} of ${results.length}`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
  }
}

main().catch((e) => {
  console.log(`FAIL ${e.message}`);
  process.exitCode = 1;
});
