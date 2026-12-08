// Live test of rename-prefill in the running Herdr app, only in its own zz-rename-test space: it opens the popup there and reads back the input (docs/rename-prefill.md#test).

import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const PREFIX = "zz-rename-test";
const DIR = join(tmpdir(), PREFIX);
const APP_HOME = process.env.HERDR_APP_HOME ?? join(homedir(), ".config/herdr-app");
const PROBE = join(APP_HOME, "mods", `${PREFIX}-probe`);
const BACKUP = join(PROBE, "before.json");
const IN = join(DIR, "probe-in.json");
const OUT = join(DIR, "probe-out.json");
const COUNTER = ["/bin/sh", "-c", "i=0; while :; do i=$((i+1)); echo zz-tick $i; sleep 1; done"];
const REPO = fileURLToPath(new URL("..", import.meta.url));
const SLEEP_KEY = "sleep-tab.tabs";
const NAMED = `${PREFIX}-tab ✨ ü`;

// Ctrl-C (or SIGTERM, SIGHUP) stops the cases and runs the cleanup; a repeat within 2 s is ignored, a later one exits at once.
let stopped = null;
let stoppedAt = 0;
let cleaning = false;
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    if (stopped) {
      if (Date.now() - stoppedAt < 2000) return;
      console.log(`${sig} again: exiting now. If the lists were not put back, see ${BACKUP}`);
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
const json = async (cmd, args) => {
  halt();
  return JSON.parse((await run(cmd, args)).stdout || "{}");
};
const ls = () => json("herdr-app", ["ls"]);
const status = () => json("herdr-app", ["status"]);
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

// The two capped lists as Herdr last saved them: null while shared.json is unreadable.
function lists() {
  if (!existsSync(join(APP_HOME, "shared.json"))) return { stack: [], sleep: null };
  const all = readJson(join(APP_HOME, "shared.json"));
  return all && { stack: Array.isArray(all["reopen-tab.stack"]) ? all["reopen-tab.stack"] : [], sleep: all[SLEEP_KEY] ?? null };
}
const fromRun = (e) => String(e?.space_name).startsWith(PREFIX);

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
  const r = await run("herdr-app", ["do", name, JSON.stringify(args)]).catch((e) => e);
  const out = JSON.parse(r.stdout || "{}");
  if (r.code || out.error) throw new Error(`${name}: ${out.error ?? r.stderr ?? r.message}`);
  return out;
}
const spaceOf = async (id) => (await ls()).spaces.find((s) => s.id === id);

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

// Closes the rename popup (`overlay.close` with no id closes the top one) only while it is on top, with nothing but toasts above it.
async function closeRenamePopup() {
  for (let i = 0; i < 3; i++) {
    const open = (await status()).overlays ?? [];
    const at = open.lastIndexOf("rename-prefill");
    if (at < 0) return true;
    if (!open.slice(at + 1).every((o) => o === "toast")) return false;
    await run("herdr-app", ["do", "overlay.close", "{}"]);
    await sleep(300);
  }
  return !((await status()).overlays ?? []).includes("rename-prefill");
}

const units = (s) => s.length;
// Opens the popup for one tab or space and reads back its input after the popup's own 900 ms report.
async function openAndRead(label, kind, id, want) {
  const { expected } = await probe({ mode: "open", kind, id });
  const shown = await until(async () => ((await status()).overlays ?? []).includes("rename-prefill"), 3000);
  check(`${label}: the popup opens`, shown);
  const report = await until(async () => (await probe({ mode: "read" })).report, 4000, 400);
  const v = report?.value;
  const r = report?.range;
  console.log(`  ${label}: expected ${JSON.stringify(expected)}, input ${JSON.stringify(v)}, range ${JSON.stringify(r)}`);
  check(`${label}: the input holds the shown name`, v === expected && (want === undefined || v === want) && !!v);
  check(`${label}: the caret is at the end, nothing selected`, !!r && v != null && r.start === units(v) && r.end === units(v));
  check(`${label}: the popup closes`, await closeRenamePopup());
}

async function main() {
  if (existsSync(PROBE)) {
    throw new Error(`ABORT: a previous run left ${PROBE}: its before.json holds the reopen-tab stack and the sleeping list from before that run. `
      + `Close any ${PREFIX} space, put the stack back, check both lists, then delete that folder`);
  }
  if (!existsSync(join(APP_HOME, "mods/rename-prefill/mod.json"))) throw new Error("ABORT: mods/rename-prefill is not installed");
  const start = await status();
  const startLists = await until(() => lists(), 2000);
  if (!startLists) throw new Error(`ABORT: cannot read ${join(APP_HOME, "shared.json")}`);
  const startLs = await ls();
  if (JSON.stringify(startLs.spaces).includes(PREFIX)) throw new Error(`ABORT: something named ${PREFIX} exists already`);
  if ((start.overlays ?? []).includes("rename-prefill")) throw new Error("ABORT: a rename popup is open already");
  mkdirSync(DIR, { recursive: true });
  // The copy goes to disk before the first change and stays there until both lists are read back.
  mkdirSync(PROBE, { recursive: true });
  writeFileSync(BACKUP, JSON.stringify(startLists, null, 2) + "\n");
  console.log(`copy of both lists: ${BACKUP} (stack ${startLists.stack.length})`);
  const startCounts = counts(startLs);
  try {
    // The probe goes in first, since a mod folder written while its code runs is reloaded, and the wait below lets Herdr's file events settle.
    cpSync(join(REPO, "test/rename-probe/mod.json"), join(PROBE, "mod.json"));
    cpSync(join(REPO, "mods/rename-prefill/rename.js"), join(PROBE, "rename.js"));
    writeFileSync(join(PROBE, "main.js"), readFileSync(join(REPO, "test/rename-probe/main.js"), "utf8").replace("const DIR = null;", `const DIR = ${JSON.stringify(DIR)};`));
    // Plain counters, no shell: no start question can show up.
    const first = await json("herdr-app", ["do", "space.new", JSON.stringify({ name: `${PREFIX}-A`, folder: DIR, tab: NAMED, argv: COUNTER, focus: false })]);
    if (first.error) throw new Error(`space.new: ${first.error}`);
    mine.spaces.add(first.space);
    mine.terminals.add(first.terminal);
    await sleep(3000);
    const tab = (await spaceOf(first.space)).tabs[0];

    await openAndRead("named tab (emoji, ü)", "tab", tab.id, NAMED);
    await openAndRead("space", "space", first.space, `${PREFIX}-A`);
    check("nothing was renamed", (await spaceOf(first.space))?.name === `${PREFIX}-A` && (await spaceOf(first.space))?.tabs[0]?.name === NAMED);
  } catch (e) {
    check("run", false, e.message);
  } finally {
    cleaning = true;
    await step("close the rename popup left open", closeRenamePopup);
    await step("close the test space", async () => {
      for (const id of mine.spaces) if (await spaceOf(id)) await guarded("space.close", { id, confirmed: true });
    });
    // The close reaches the reopen-tab stack within the tracker's wait; then put the stack back.
    await sleep(3000);
    const wrong = await step("put the lists back", async () => {
      await probe({ mode: "restore", stack: startLists.stack });
      const ok = await until(() => {
        const now = lists();
        return now && JSON.stringify(now.stack) === JSON.stringify(startLists.stack) && JSON.stringify(now.sleep) === JSON.stringify(startLists.sleep) ? "ok" : null;
      }, 10000);
      return ok ? null : `read back: ${JSON.stringify({ stack: lists()?.stack.length, run: lists()?.stack.filter(fromRun).length })}`;
    });
    const now = lists();
    console.log(`lists before: stack ${startLists.stack.length}; after: stack ${now?.stack.length}`);
    check("reopen-tab.stack and sleep-tab.tabs equal to the copy", wrong === null, wrong || "");
    if (wrong === null) rmSync(PROBE, { recursive: true, force: true });
    else console.log(`The copy stays in ${BACKUP}.`);
    rmSync(DIR, { recursive: true, force: true });
    await sleep(500);
    await step("compare the end with the start", async () => {
      const endLs = await ls();
      const end = await status();
      const c1 = counts(endLs);
      console.log(`counts before ${JSON.stringify(startCounts)} after ${JSON.stringify(c1)}`);
      check("counts equal", JSON.stringify(startCounts) === JSON.stringify(c1));
      check("selection unchanged", end.space === start.space && end.tab === start.tab && end.focused_pane === start.focused_pane);
      check(`nothing named ${PREFIX} left, no rename popup open, the same overlays`,
        !JSON.stringify(endLs.spaces).includes(PREFIX) && JSON.stringify(end.overlays ?? []) === JSON.stringify(start.overlays ?? []), JSON.stringify(end.overlays));
      const states = await Promise.all([...mine.terminals].map(async (t) => (await json("hc", ["get", t, "--json"]).catch(() => ({ state: "gone" }))).state));
      check("test terminals ended", states.every((s) => s !== "live"), states.join(","));
    });
    console.log(results.every(Boolean) ? "PASS" : `FAIL ${results.filter((x) => !x).length} of ${results.length}`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
  }
}

function counts(d) {
  return {
    spaces: d.spaces.length,
    tabs: d.spaces.reduce((n, s) => n + s.tabs.length, 0),
    terminals: d.spaces.reduce((n, s) => n + s.tabs.reduce((m, t) => m + t.terminals.length, 0), 0),
  };
}

main().catch((e) => {
  console.log(`FAIL ${e.message}`);
  process.exitCode = 1;
});
