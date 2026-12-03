// Live test of the move engine against the running Herdr app: `node test/live.mjs`.
// It makes its own spaces (named zz-move-test-*) with counter terminals, moves them with
// mods/move-tab/move.js, and closes them again. Every command it sends must name only
// objects it made; anything else aborts the run. The shown space, tab and pane are put
// back at the end, and the counts of spaces, tabs and terminals must match the start.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect, moveTab, recover } from "../mods/move-tab/move.js";

const sh = promisify(execFile);
const PREFIX = "zz-move-test";
const DIR = join(tmpdir(), "zz-move-test");
const STORE = `${DIR}/pending.json`;
const COUNTER = ["/bin/sh", "-c", "i=0; while :; do i=$((i+1)); echo zz-tick $i; sleep 1; done"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = async (cmd, args) => JSON.parse((await sh(cmd, args)).stdout || "{}");
const ls = () => json("herdr-app", ["ls"]);
const status = () => json("herdr-app", ["status"]);
const hcGet = (t) => json("hc", ["get", t, "--json"]);

// Only what this run made may be touched.
const mine = { spaces: new Set(), terminals: new Set() };
// `herdr-app ls` shows no pane names, so the names this run gave (or the engine gave) are kept here.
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

// The engine's effects, as Node sees them.
const deps = {
  run: guarded,
  async where(terminal) {
    for (const s of (await ls()).spaces) for (const t of s.tabs) for (const x of t.terminals) {
      if (x.terminal === terminal) return { pane: x.pane, tab: t.id };
    }
    return null;
  },
  hasSpace: async (id) => (await ls()).spaces.some((s) => s.id === id),
  alive: async (t) => (await hcGet(t)).state === "live",
  sleep,
  load: async () => { try { return JSON.parse(readFileSync(STORE, "utf8")); } catch { return null; } },
  save: async (rec) => writeFileSync(STORE, JSON.stringify(rec)),
};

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

// Moves a terminal's tab with the engine; checks pid, counter, place and name.
async function moveAndCheck(label, terminal, target, expectName, opts) {
  const m = await model();
  const from = await tabOf(terminal);
  const found = inspect(m.spaces, m.panes, from.tab.id);
  const pid = (await hcGet(terminal)).pid;
  const before = await tick(terminal);
  const r = await moveTab(deps, found.source, target, opts);
  // Read the selection at once: a click by the app's user later on is not the engine's doing.
  const st = await status();
  await sleep(1500);
  const after = await tabOf(terminal);
  const t = await spaceOf(target);
  const name = typeof expectName === "function" ? expectName(after) : expectName;
  check(`${label}: moved, same pid, counter goes on`, r.moved && (await hcGet(terminal)).pid === pid && (await tick(terminal)) > before && before > 1, `pid ${pid}`);
  check(`${label}: last tab in target, name "${name}"`, after?.space.id === target && after.index === t.tabs.length && after.tab.name === name, `got "${after?.tab.name}"`);
  check(`${label}: target shown, tab active`, st.space === target && st.tab === after?.tab.id, `shown ${st.space === target}, tab ${st.tab} vs ${after?.tab.id}`);
  return { from, after };
}

async function main() {
  const start = await status();
  const startLs = await ls();
  mkdirSync(DIR, { recursive: true });
  try {
    const A = await newSpace("A", `${PREFIX}-1`);
    const t2 = await newTab(A.space); // unnamed
    const t3 = await newTab(A.space, `${PREFIX}-3`);
    const B = await newSpace("B", `${PREFIX}-b`);
    const C = await newSpace("C", `${PREFIX}-c`);
    const pane1 = (await tabOf(A.terminal)).pane.pane;
    await guarded("pane.rename", { pane: pane1, name: `${PREFIX}-pane` });
    await sleep(2500); // let the counters count

    // Named tab with a named pane.
    const one = await moveAndCheck("named tab", A.terminal, B.space, `${PREFIX}-1`);
    const a = await spaceOf(A.space);
    check("named tab: source keeps its other tabs", a?.tabs.map((t) => t.id).join() === one.from.space.tabs.filter((t) => t.id !== one.from.tab.id).map((t) => t.id).join());
    check("named tab: pane name kept", one.after?.pane.name === `${PREFIX}-pane`, `got ${one.after?.pane.name}`);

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

    // Last tab of A without the confirm: refused, A unchanged.
    let m = await model();
    const last = inspect(m.spaces, m.panes, (await tabOf(t3.terminal)).tab.id);
    const r5 = await moveTab(deps, last.source, B.space);
    const a2 = await spaceOf(A.space);
    check("last tab without confirm: refused", !r5.moved && r5.reason === "last-tab" && a2?.tabs.length === 1 && (await tabOf(t3.terminal))?.space.id === A.space);

    // Last tab with the confirm: A closes, the tab lands in B.
    await moveAndCheck("last tab with confirm", t3.terminal, B.space, `${PREFIX}-3`, { closeSource: true });
    check("last tab with confirm: source space closed", !(await spaceOf(A.space)));

    // Recovery: a terminal left parked with a pending record.
    const pid1 = (await hcGet(A.terminal)).pid;
    await guarded("terminal.park", { terminal: A.terminal });
    for (let i = 0; i < 50 && (await deps.where(A.terminal)); i++) await sleep(100);
    await deps.save({ terminal: A.terminal, from_space: A.space, to_space: B.space, tab_name: `${PREFIX}-1`, tab_named: true, pane_name: `${PREFIX}-pane`, at: 0 });
    const r6 = await recover(deps);
    const back = await tabOf(A.terminal);
    check("recovery: shown in target with its names", r6?.status === "recovered" && back?.space.id === B.space && back.tab.name === `${PREFIX}-1` && back.pane.name === `${PREFIX}-pane` && (await hcGet(A.terminal)).pid === pid1, `${r6?.status} ${back?.space.id === B.space} "${back?.tab.name}" "${back?.pane.name}"`);
    check("recovery: record cleared", (await deps.load()) === null);

    // Target gone: recovered into the source space, not into the shown one.
    const D = await newSpace("D", `${PREFIX}-d`);
    await guarded("space.close", { id: D.space, confirmed: true });
    await guarded("space.select", { id: C.space });
    await guarded("terminal.park", { terminal: t2.terminal });
    for (let i = 0; i < 50 && (await deps.where(t2.terminal)); i++) await sleep(100);
    await deps.save({ terminal: t2.terminal, from_space: B.space, to_space: D.space, tab_name: "2", tab_named: false, pane_name: null, at: 0 });
    const r7 = await recover(deps);
    const back2 = await tabOf(t2.terminal);
    check("target gone: recovered into source space", r7?.status === "recovered" && back2?.space.id === B.space && back2.tab.name === String(back2.index));
    check("target gone: record cleared", (await deps.load()) === null);
  } catch (e) {
    check("run", false, e.message);
  } finally {
    // Close what this run made, put the owner's view back, compare.
    for (const id of mine.spaces) {
      if (await spaceOf(id)) await guarded("space.close", { id, confirmed: true }).catch((e) => check(`close ${id}`, false, e.message));
    }
    await sleep(1000);
    for (const t of mine.terminals) {
      if ((await hcGet(t).catch(() => ({}))).state === "live") await sh("hc", ["kill", t]).catch(() => {});
    }
    const restore = [["space.select", { id: start.space }], ["tab.select", { id: start.tab }], ["pane.focus", { pane: start.focused_pane }]];
    for (const [name, args] of restore) if (args.id ?? args.pane) await sh("herdr-app", ["do", name, JSON.stringify(args)]).catch(() => {});
    rmSync(DIR, { recursive: true, force: true });
    await sleep(500);
    const endLs = await ls();
    const end = await status();
    const [c0, c1] = [counts(startLs), counts(endLs)];
    console.log(`counts before ${JSON.stringify(c0)} after ${JSON.stringify(c1)}`);
    check("counts equal", JSON.stringify(c0) === JSON.stringify(c1));
    check("selection restored", end.space === start.space && end.tab === start.tab && end.focused_pane === start.focused_pane);
    check("nothing named zz-move-test left", !JSON.stringify(endLs.spaces).includes(PREFIX));
    const states = await Promise.all([...mine.terminals].map(async (t) => (await hcGet(t).catch(() => ({ state: "gone" }))).state));
    check("test terminals ended", states.every((s) => s !== "live"), states.join(","));
    console.log(results.every(Boolean) ? "PASS" : `FAIL ${results.filter((x) => !x).length} of ${results.length}`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
  }
}

main();
