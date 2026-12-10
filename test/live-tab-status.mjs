// Live test of tab-status in the running Herdr app, only in its own zz-tab-status-test-* spaces (docs/tab-status.md#test).
// It labels only terminals it made: every `hc label` goes through labelOwn(), and the probe's menu pick refuses a tab outside those spaces.
// Closing its spaces pushes entries onto the owner's 20-entry reopen-tab stack, so a copy goes to disk first and the probe puts it back at the end.

import { execFile, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { inspect, runnerArgs } from "../mods/move-tab/move.js";

const run = promisify(execFile);
const PREFIX = "zz-tab-status-test";
const DIR = join(tmpdir(), PREFIX);
const RECORDS = join(DIR, "records");
const APP_HOME = process.env.HERDR_APP_HOME ?? join(homedir(), ".config/herdr-app");
const PROBE = join(APP_HOME, "mods", `${PREFIX}-probe`);
const BACKUP = join(PROBE, "before.json");
const IN = join(DIR, "probe-in.json");
const OUT = join(DIR, "probe-out.json");
const COUNTER = ["/bin/sh", "-c", "i=0; while :; do i=$((i+1)); echo zz-tick $i; sleep 1; done"];
const REPO = fileURLToPath(new URL("..", import.meta.url));
const HOOK = join(REPO, "extras/claude-code/tab-status-clear.sh");
const KEY = "tab-status";

// Ctrl-C (or SIGTERM, SIGHUP) stops the cases and runs the cleanup; a repeat within 2 s is ignored (a wrapper may send it twice), a later one exits at once.
let stopped = null;
let stoppedAt = 0;
let cleaning = false;
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    if (stopped) {
      if (Date.now() - stoppedAt < 2000) return;
      console.log(`${sig} again: exiting now. If the reopen-tab stack was not put back, see ${BACKUP}`);
      process.exit(130);
    }
    stopped = sig;
    stoppedAt = Date.now();
    console.log(`${sig}: stopping, then cleaning up`);
  });
}
const halt = () => {
  if (stopped && !cleaning) throw new Error(`stopped by ${stopped}`);
};
const sleep = async (ms) => {
  halt();
  await new Promise((r) => setTimeout(r, ms));
  halt();
};
const sh = async (cmd, args, opts) => {
  halt();
  return run(cmd, args, opts);
};
const json = async (cmd, args) => JSON.parse((await sh(cmd, args)).stdout || "{}");
const ls = () => json("herdr-app", ["ls"]);
const status = () => json("herdr-app", ["status"]);
const hcGet = (t) => json("hc", ["get", t, "--json"]);
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};
const until = async (fn, ms = 8000, every = 100) => {
  for (const end = Date.now() + ms; ; await sleep(every)) {
    const v = await fn();
    if (v || Date.now() > end) return v;
  }
};

// The reopen-tab stack as Herdr last saved it: null while shared.json is unreadable.
function stackNow() {
  if (!existsSync(join(APP_HOME, "shared.json"))) return [];
  const all = readJson(join(APP_HOME, "shared.json"));
  return all && (Array.isArray(all["reopen-tab.stack"]) ? all["reopen-tab.stack"] : []);
}

// Only what this run made may be touched.
const mine = { spaces: new Set(), terminals: new Set() };
async function owned() {
  const ids = new Set([...mine.spaces, ...mine.terminals]);
  for (const s of (await ls()).spaces) {
    if (!mine.spaces.has(s.id)) continue;
    for (const t of s.tabs) {
      ids.add(t.id);
      for (const x of t.terminals) ids.add(x.pane).add(x.terminal);
    }
  }
  return ids;
}
async function guarded(name, args) {
  const ids = await owned();
  for (const k of ["id", "space", "tab", "pane", "terminal"]) {
    if (args[k] !== undefined && !ids.has(args[k])) throw new Error(`ABORT: ${name} would touch ${k}=${args[k]}, not made by this test`);
  }
  const r = await sh("herdr-app", ["do", name, JSON.stringify(args)]).catch((e) => e);
  const out = JSON.parse(r.stdout || "{}");
  if (r.code || out.error) throw new Error(`${name}: ${out.error ?? r.stderr ?? r.message}`);
  return out;
}
// The one way this test writes a label: on a terminal it made.
async function labelOwn(terminal, value) {
  if (!mine.terminals.has(terminal)) throw new Error(`ABORT: a label on ${terminal}, not made by this test`);
  await sh("hc", ["label", terminal, `${KEY}=${value ?? ""}`]);
}
const labelOf = async (t) => (await hcGet(t)).labels?.[KEY] ?? null;

const spaceOf = async (id) => (await ls()).spaces.find((s) => s.id === id);
const tabOf = async (terminal) => {
  for (const s of (await ls()).spaces) for (const t of s.tabs) if (t.terminals.some((x) => x.terminal === terminal)) return { space: s, tab: t };
  return null;
};
const counts = (d) => ({
  spaces: d.spaces.length,
  tabs: d.spaces.reduce((n, s) => n + s.tabs.length, 0),
  terminals: d.spaces.reduce((n, s) => n + s.tabs.reduce((m, t) => m + t.terminals.length, 0), 0),
});

const results = [];
function check(name, ok, detail = "") {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}
async function step(name, fn) {
  try {
    return await fn();
  } catch (e) {
    check(name, false, e.message);
    return undefined;
  }
}

// One step of the probe: it reads IN, writes OUT and closes itself.
async function probe(params) {
  rmSync(OUT, { force: true });
  writeFileSync(IN, JSON.stringify(params));
  await json("herdr-app", ["do", "mod.open", JSON.stringify({ name: `${PREFIX}-probe` })]);
  const out = await until(() => readJson(OUT), 10000);
  await sleep(300);
  if (!out) throw new Error(`the probe did not answer ${params.mode}`);
  if (out.error) throw new Error(`probe ${params.mode}: ${out.error}`);
  return out;
}
// Reads until `ok(view)` holds (a label event takes a moment to reach the app), then returns the last view.
async function readUntil(tabs, ok, ms = 5000) {
  let view = null;
  await until(async () => ok((view = await probe({ mode: "read", tabs }))), ms, 300);
  return view;
}

// The move-tab runner, as the app runs it, on this run's objects only.
async function move(terminal, to) {
  if (!mine.terminals.has(terminal) || !mine.spaces.has(to)) throw new Error(`ABORT: the move would touch ${terminal} or ${to}, not made by this test`);
  const { spaces } = await ls();
  const model = {
    spaces: spaces.map((s) => ({ id: s.id, name: s.name, machine: s.machine, tabs: s.tabs.map((t, i) => ({ id: t.id, name: t.name, named: t.name !== String(i + 1) })) })),
    panes: spaces.flatMap((s) => s.tabs.flatMap((t) => t.terminals.map((x) => ({ pane: x.pane, terminal: x.terminal, tab: t.id, name: null })))),
  };
  const found = inspect(model.spaces, model.panes, (await tabOf(terminal)).tab.id);
  if (!mine.spaces.has(found.source.space)) throw new Error("ABORT: the move source is not a space of this test");
  const r = spawnSync("/bin/sh", runnerArgs("move", found.source, to), { encoding: "utf8", env: { ...process.env, HERDR_MOVE_TAB_DIR: RECORDS } });
  return { code: r.status, stderr: r.stderr.trim() };
}

// Closes the list popup only while it is the newest overlay (`overlay.close {}` closes the newest), with nothing but toasts above it.
async function closeList() {
  for (let i = 0; i < 3; i++) {
    const open = (await status()).overlays ?? [];
    const at = open.lastIndexOf(KEY);
    if (at < 0) return true;
    if (!open.slice(at + 1).every((o) => o === "toast")) return false;
    await sh("herdr-app", ["do", "overlay.close", "{}"]);
    await sleep(300);
  }
  return !((await status()).overlays ?? []).includes(KEY);
}

async function cases(A, a2, B) {
  const tabA = () => tabOf(A.terminal).then((x) => x.tab.id);
  const tabB = (await tabOf(B.terminal)).tab.id;
  const tabs = async () => [await tabA(), (await tabOf(a2.terminal)).tab.id, tabB];
  const before = await probe({ mode: "read", tabs: await tabs() });
  check("start: no test tab is marked", Object.values(before.status).every((s) => s === null), JSON.stringify(before.status));

  // A session's command, on two test terminals.
  await labelOwn(A.terminal, "wait");
  await labelOwn(B.terminal, "ready");
  let v = await readUntil(await tabs(), (x) => x.status[tabB] === "ready" && Object.values(x.status).includes("wait"));
  const [ta, t2] = await tabs();
  check("hc label: the tabs show wait and ready, the third none", v.status[ta] === "wait" && v.status[tabB] === "ready" && v.status[t2] === null, JSON.stringify(v.status));
  check("chip: Waits 1 and Ready 1 in the test spaces, all spaces count them", v.counts.wait === 1 && v.counts.ready === 1 && v.total.wait >= 1 && v.total.ready >= 1, JSON.stringify({ test: v.counts, all: v.total }));
  check("list: the waiting tab, then the ready one", JSON.stringify(v.rows) === JSON.stringify([{ tab: ta, status: "wait" }, { tab: tabB, status: "ready" }]), JSON.stringify(v.rows));
  check("menu: the current state checked, Clear offered", v.menu[ta]?.includes("* Waits for you") && v.menu[ta]?.at(-1) === "Clear" && !v.menu[t2]?.includes("Clear"), JSON.stringify(v.menu[ta]));

  await labelOwn(a2.terminal, "bogus");
  const bogus = await until(async () => (await labelOf(a2.terminal)) === "bogus", 3000);
  v = await probe({ mode: "read", tabs: await tabs() });
  check("an unknown value is no mark", bogus && v.status[t2] === null && v.counts.wait === 1);
  await labelOwn(a2.terminal, null);

  // The list popup, as the key and the chip open it.
  await json("herdr-app", ["do", "mod.open", JSON.stringify({ name: KEY })]);
  check("the list popup opens", await until(async () => ((await status()).overlays ?? []).includes(KEY), 3000));
  check("the list popup closes", await closeList());

  // Move: the label stays on the terminal, the tab id changes.
  const oldTab = ta;
  const r = await move(A.terminal, B.space);
  await sleep(1500);
  const after = await tabOf(A.terminal);
  check("move: the tab is in the other space with a new id", r.code === 0 && after?.space.id === B.space && after.tab.id !== oldTab, `exit ${r.code} ${r.stderr}`);
  check("move: the terminal keeps its label", (await labelOf(A.terminal)) === "wait");
  v = await readUntil(await tabs(), (x) => x.status[after?.tab.id] === "wait");
  check("move: the moved tab shows wait, the counts stay", v.status[after?.tab.id] === "wait" && v.counts.wait === 1 && v.counts.ready === 1, JSON.stringify({ status: v.status, counts: v.counts }));

  // The menu's pick, as a click on its side row runs it.
  const done = await probe({ mode: "pick", tab: tabB, value: "done" });
  check("menu pick Done: set", done.status === "done" && (await labelOf(B.terminal)) === "done", JSON.stringify(done));
  v = await probe({ mode: "read", tabs: await tabs() });
  check("menu pick Done: Ready 0, the list holds only the waiting tab", v.counts.ready === 0 && v.counts.done === 1 && v.rows.length === 1, JSON.stringify({ counts: v.counts, rows: v.rows }));
  const clear = await probe({ mode: "pick", tab: tabB, value: null });
  check("menu pick Clear: cleared", clear.status === null && (await labelOf(B.terminal)) === null, JSON.stringify(clear));

  // The Claude Code hook, with this run's terminal as its own.
  spawnSync("/bin/sh", [HOOK], { input: "{}", env: { ...process.env, HC_TERMINAL_ID: A.terminal } });
  check("hook: the new prompt clears the mark", await until(async () => (await labelOf(A.terminal)) === null, 3000));
  return before.labels;
}

async function main() {
  if (existsSync(PROBE)) {
    throw new Error(`ABORT: a previous run left ${PROBE}: its before.json holds the reopen-tab stack from before that run. `
      + `Close any ${PREFIX} space, put the stack back, check it, then delete that folder`);
  }
  if (!existsSync(join(APP_HOME, "mods/tab-status/mod.json"))) throw new Error("ABORT: mods/tab-status is not installed");
  const built = await sh("node", [join(REPO, "overrides/apply.mjs"), "--check"]).catch((e) => e);
  if (!/^OK/.test(built.stdout ?? "")) throw new Error(`ABORT: the overrides are not built for tab-status: ${(built.stdout ?? built.message).trim()}`);
  const start = await status();
  const startStack = await until(() => stackNow(), 2000);
  if (!startStack) throw new Error(`ABORT: cannot read ${join(APP_HOME, "shared.json")}`);
  const startLs = await ls();
  if (JSON.stringify(startLs.spaces).includes(PREFIX)) throw new Error(`ABORT: something named ${PREFIX} exists already`);
  if ((start.overlays ?? []).includes(KEY)) throw new Error("ABORT: the tab-status list is open already");
  mkdirSync(RECORDS, { recursive: true });
  // The copy goes to disk before the first change and stays there until the stack is read back.
  mkdirSync(PROBE, { recursive: true });
  writeFileSync(BACKUP, JSON.stringify(startStack, null, 2) + "\n");
  console.log(`copy of the reopen-tab stack: ${BACKUP} (${startStack.length})`);
  let foreignBefore = null;
  try {
    // The probe goes in first, since a mod folder written while its code runs is reloaded; the waits below let Herdr's file events settle.
    cpSync(join(REPO, "test/tab-status-probe/mod.json"), join(PROBE, "mod.json"));
    cpSync(join(REPO, "mods/tab-status/status.js"), join(PROBE, "status.js"));
    cpSync(join(REPO, "overrides/tab-status-menu.js"), join(PROBE, "tab-status-menu.js"));
    cpSync(join(REPO, "overrides/move-tab-menu.js"), join(PROBE, "move-tab-menu.js"));
    cpSync(join(REPO, "mods/move-tab/move.js"), join(PROBE, "move.js"));
    writeFileSync(join(PROBE, "main.js"), readFileSync(join(REPO, "test/tab-status-probe/main.js"), "utf8").replace("const DIR = null;", `const DIR = ${JSON.stringify(DIR)};`));
    // Plain counters, no shell: no start question can show up.
    const newSpace = async (name) => {
      const out = await json("herdr-app", ["do", "space.new", JSON.stringify({ name: `${PREFIX}-${name}`, folder: DIR, tab: `${PREFIX}-${name}`, argv: COUNTER, focus: false })]);
      if (out.error) throw new Error(`space.new: ${out.error}`);
      mine.spaces.add(out.space);
      mine.terminals.add(out.terminal);
      return out;
    };
    const A = await newSpace("A");
    const a2 = await guarded("tab.new", { space: A.space, folder: DIR, argv: COUNTER, focus: false, name: `${PREFIX}-a2` });
    mine.terminals.add(a2.terminal);
    const B = await newSpace("B");
    await sleep(10000);
    foreignBefore = await cases(A, a2, B);
  } catch (e) {
    check("run", false, e.message);
  } finally {
    cleaning = true;
    // Read before the spaces close: the other terminals' labels, for the record only (a running session may mark its own tab meanwhile).
    await step("compare the other terminals' labels", async () => {
      if (!foreignBefore) return;
      const now = (await probe({ mode: "read", tabs: [] })).labels;
      const changed = Object.keys({ ...foreignBefore, ...now }).filter((t) => !mine.terminals.has(t.split("/").at(-1)) && foreignBefore[t] !== undefined && now[t] !== undefined && foreignBefore[t] !== now[t]);
      console.log(`INFO other terminals whose ${KEY} label changed during the run (their own sessions): ${changed.length ? changed.join(", ") : "none"}`);
    });
    await step("close the list popup left open", closeList);
    await step("close the test spaces", async () => {
      for (const id of mine.spaces) if (await spaceOf(id)) await guarded("space.close", { id, confirmed: true });
    });
    await sleep(1000);
    await step("end the test terminals", async () => {
      for (const t of mine.terminals) {
        if ((await hcGet(t).catch(() => ({}))).state === "live") await sh("hc", ["kill", t]).catch(() => {});
      }
    });
    const restore = [["space.select", { id: start.space }], ["tab.select", { id: start.tab }], ["pane.focus", { pane: start.focused_pane }]];
    for (const [name, args] of restore) if (args.id ?? args.pane) await sh("herdr-app", ["do", name, JSON.stringify(args)]).catch(() => {});
    // The closes reach the reopen-tab stack within the tracker's wait; then put it back.
    await sleep(3000);
    const wrong = await step("put the reopen-tab stack back", async () => {
      await probe({ mode: "restore", stack: startStack });
      const ok = await until(() => (JSON.stringify(stackNow()) === JSON.stringify(startStack) ? "ok" : null), 10000);
      return ok ? null : `read back: ${stackNow()?.length} entries, ${stackNow()?.filter((e) => String(e?.space_name).startsWith(PREFIX)).length} of this run`;
    });
    check("reopen-tab stack equal to the copy", wrong === null, wrong || "");
    if (wrong === null) rmSync(PROBE, { recursive: true, force: true });
    else console.log(`The copy stays in ${BACKUP}.`);
    rmSync(DIR, { recursive: true, force: true });
    await sleep(500);
    await step("compare the end with the start", async () => {
      const endLs = await ls();
      const end = await status();
      const [c0, c1] = [counts(startLs), counts(endLs)];
      console.log(`counts before ${JSON.stringify(c0)} after ${JSON.stringify(c1)}`);
      check("counts equal", JSON.stringify(c0) === JSON.stringify(c1));
      check("selection restored", end.space === start.space && end.tab === start.tab && end.focused_pane === start.focused_pane);
      check(`nothing named ${PREFIX} left, the same overlays`,
        !JSON.stringify(endLs.spaces).includes(PREFIX) && JSON.stringify(end.overlays ?? []) === JSON.stringify(start.overlays ?? []), JSON.stringify(end.overlays));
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
