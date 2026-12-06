// Live test of sleep-tab in the running Herdr app, only in its own zz-sleep-test-* spaces with a fake claude (what it checks and restores: docs/sleep-tab.md#test).

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { KEY, readList, sessionOf, transcriptPath, visibleEntries } from "../mods/sleep-tab/sleep.js";

const run = promisify(execFile);
const PREFIX = "zz-sleep-test";
const DIR = join(tmpdir(), PREFIX);
const BIN = join(DIR, "bin");
const HOME = homedir();
const APP_HOME = process.env.HERDR_APP_HOME ?? join(HOME, ".config/herdr-app");
const STORE = join(APP_HOME, "sleep-tab");
const PROBE = join(APP_HOME, "mods", `${PREFIX}-probe`);
const BACKUP = join(PROBE, "before.json");
const IN = join(DIR, "probe-in.json");
const OUT = join(DIR, "probe-out.json");
const CORE = join(HOME, ".local/state/herdr-core/default/terminals.json");
const COUNTER = ["/bin/sh", "-c", "i=0; while :; do i=$((i+1)); echo zz-tick $i; sleep 1; done"];
const REPO = fileURLToPath(new URL("..", import.meta.url));
const REAL = !!process.env.SLEEP_TEST_REAL_CLAUDE;
const SINCE = Date.now();
let holder = null;

// Ctrl-C (or SIGTERM, SIGHUP) stops the cases and runs the cleanup; a repeat within 2 s is ignored, since `timeout` can deliver one twice, and a later one exits at once.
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
      console.log(`${sig} again: exiting now. If the lists were not put back, see ${BACKUP}`);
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
const screen = async (t) => (await sh("hc", ["read", t]).catch(() => ({ stdout: "" }))).stdout;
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

// The two lists as Herdr last saved them: null while shared.json is unreadable.
function lists() {
  if (!existsSync(join(APP_HOME, "shared.json"))) return { stack: [], sleep: null };
  const all = readJson(join(APP_HOME, "shared.json"));
  return all && { stack: Array.isArray(all["reopen-tab.stack"]) ? all["reopen-tab.stack"] : [], sleep: all[KEY] ?? null };
}
const fromRun = (e) => String(e?.space_name).startsWith(PREFIX);
// The sleeping entries, or null while shared.json cannot be read.
const entries = () => {
  const now = lists();
  return now && (readList(now.sleep).list?.entries ?? []);
};
const gone = (id) => {
  const list = entries();
  return list && !list.some((x) => x.id === id) && !existsSync(join(STORE, "screens", `${id}.txt`)) && !existsSync(join(STORE, "convs", id));
};
const stackKey = (e) => `${e.closed_at}|${e.space_name}|${e.tab_name}`;

// Only what this run made may be touched.
const mine = { spaces: new Set(), terminals: new Set(), entries: new Set() };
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
async function hcMine(args) {
  if (!(await owned()).has(args[1])) throw new Error(`ABORT: hc ${args[0]} would touch ${args[1]}, not made by this test`);
  return sh("hc", args);
}

// `herdr-app ls` in the shape of the mod API's spaces(), and where a terminal is.
const spacesNow = async () => (await ls()).spaces.map((s) => ({ id: s.id, name: s.name, machine: s.machine, tabs: s.tabs.map((t) => ({ id: t.id, name: t.name })) }));
const spaceOf = async (id) => (await ls()).spaces.find((s) => s.id === id);
async function tabOf(terminal) {
  for (const s of (await ls()).spaces) for (const [i, t] of s.tabs.entries()) {
    if (t.terminals.some((x) => x.terminal === terminal)) return { space: s, tab: t, index: i + 1 };
  }
  return null;
}
const chipCount = async (space) => visibleEntries(readList(lists()?.sleep).list, { spaces: await spacesNow(), now: Date.now(), space }).length;
// The core's view of a terminal: its foreground process and live resume records.
function coreOf(address) {
  const t = Object.values(readJson(CORE)?.terminals ?? {}).find((x) => x?.address === address);
  return t && {
    fg: t.foreground ?? null, state: t.status?.state ?? null,
    records: Object.values(t.resume?.words ?? {}).map((w) => w?.record).filter((r) => r && r.gone_since === null),
  };
}
// Herdr's launcher ends in `exec "$0" -li` (or -i): its shell runs once the program has exited.
const launcherShell = (terminal) => {
  const argv = coreOf(terminal)?.fg?.argv ?? [];
  return argv.length === 2 && /^-l?i$/.test(argv[1]);
};
const reported = (terminal, session) => coreOf(terminal)?.records.some((r) => sessionOf(r.argv) === session);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
const mode = (path) => (statSync(path).mode & 0o777).toString(8);

const results = [];
function check(name, ok, detail = "") {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

// oh-my-zsh asks at a shell's start when its update is due; a key other than y, n or Enter passes that shell on and changes nothing.
async function passShellQuestion(t) {
  const last = (await screen(t)).split("\n").filter((l) => l.trim()).at(-1) ?? "";
  if (last.startsWith("[oh-my-zsh] Would you like to update?")) await hcMine(["keys", t, "x"]);
}

// One step of the probe: it reads IN, writes OUT and closes itself.
async function probe(params) {
  rmSync(OUT, { force: true });
  writeFileSync(IN, JSON.stringify(params));
  await sh("herdr-app", ["do", "mod.open", JSON.stringify({ name: `${PREFIX}-probe` })]);
  const out = await until(() => readJson(OUT), 10000);
  await sleep(300);
  if (!out) throw new Error(`the probe did not answer ${params.mode}`);
  if (out.error) throw new Error(`probe ${params.mode}: ${out.error}`);
  return out;
}

const fake = (hook) => `#!/bin/bash
# Fake Claude Code for test/live-sleep.mjs: prints a screen, reports its session to Herdr Core and waits for /exit, with no network.
if [ -z "$ZZ_FAKE_CLAUDE" ]; then export ZZ_FAKE_CLAUDE=1; exec -a "$0" /bin/bash "$0" "$@"; fi
export PATH=${JSON.stringify(BIN)}:"$PATH"
sid= resumed=
while [ $# -gt 0 ]; do case $1 in --resume) sid=$2; resumed=1; shift 2 ;; --session-id) sid=$2; shift 2 ;; *) shift ;; esac; done
printf '* zz fake Claude Code\\n\\n'
[ -z "$resumed" ] || printf 'resumed %s\\n' "$sid"
printf '> Reply with the word PING only.\\n  PING\\n\\n> \\n'
${JSON.stringify(hook)} $$ "$sid"
while IFS= read -r line; do case $line in */exit*) exit 0 ;; esac; done
`;

// A tab that runs the fake claude for a made-up session with a conversation file, in `space`, else in a new space `spaceName`.
async function fakeTab(tabName, projects, { space = null, spaceName = null }) {
  const session = randomUUID();
  const conv = transcriptPath(HOME, realpathSync(DIR), session);
  if (!conv.startsWith(`${projects}/`)) throw new Error(`ABORT: ${conv} is outside ${projects}`);
  mkdirSync(join(conv.slice(0, -".jsonl".length), "tool-results"), { recursive: true });
  writeFileSync(conv, '{"type":"user","message":"zz"}\n{"type":"assistant","message":"PING"}\n');
  writeFileSync(join(conv.slice(0, -".jsonl".length), "tool-results", "zz.txt"), "zz\n");
  const argv = [join(BIN, "claude"), "--session-id", session];
  const out = space
    ? { ...(await guarded("tab.new", { space, name: tabName, folder: DIR, argv, focus: false })), space }
    : JSON.parse((await sh("herdr-app", ["do", "space.new", JSON.stringify({ name: spaceName, folder: DIR, tab: tabName, argv, focus: false })])).stdout);
  mine.spaces.add(out.space);
  mine.terminals.add(out.terminal);
  return { ...out, session, conv };
}

// Closes the sleep popups the run left open (`overlay.close` with no id closes the top popup), only while one is on top, with nothing but toasts above it.
async function closeSleepPopups() {
  for (let i = 0; i < 4; i++) {
    const open = (await status()).overlays ?? [];
    const at = open.lastIndexOf("sleep-tab");
    if (at < 0 || !open.slice(at + 1).every((o) => o === "toast")) return;
    await run("herdr-app", ["do", "overlay.close", "{}"]);
    await sleep(300);
  }
}

// Sleeps the tab of `terminal` through the probe; returns that tab, its entry (null when none showed up) and, then, what the sleep's checks saw.
async function sleepTab(terminal) {
  const at = await tabOf(terminal);
  const pid = coreOf(terminal)?.fg?.pid;
  const seen = await probe({ mode: "sleep", tab: at.tab.id });
  const e = await until(async () => {
    const found = entries()?.find((x) => x.tab_id === at.tab.id);
    return found && !(await tabOf(terminal)) ? found : null;
  });
  if (e) mine.entries.add(e.id);
  else {
    const children = pid ? (await run("pgrep", ["-l", "-P", String(pid)]).catch(() => ({ stdout: "" }))).stdout.trim() : "";
    const term = seen.terminals?.[0] ?? {};
    console.log(`no entry for ${at.tab.name}: status ${JSON.stringify(term.status)}, report ${JSON.stringify(term.report)}, children [${children}], overlays ${JSON.stringify((await status()).overlays)}`);
    await closeSleepPopups();
  }
  return { at, e };
}

// Wakes an entry of `space` through the probe; returns the new tab, after the mod selected it, and what the window showed then.
async function wakeEntry(space, e, start) {
  const before = new Set((await spaceOf(space)).tabs.map((t) => t.id));
  await probe({ mode: "list", space, select: e.id, wake: true });
  const woke = await until(async () => (await spaceOf(space))?.tabs.find((t) => !before.has(t.id)));
  const shown = (woke && (await until(async () => {
    const s = await status();
    return s.tab === woke.id ? s : null;
  }, 3000))) || (await status());
  const last = (await spaceOf(space))?.tabs.at(-1)?.id;
  await putBackSelection(start);
  if (woke) mine.terminals.add(woke.terminals[0].terminal);
  return { woke, shown, last };
}

// The run's entries for these tab names in the reopen-tab stack, 3 s on (longer than the tracker waits for a gone tab's terminal).
async function stackHits(names) {
  await sleep(3000);
  return (lists()?.stack ?? []).filter((x) => x.closed_at >= SINCE && names.includes(x.tab_name)).map((x) => `${x.tab_name} at +${x.closed_at - SINCE} ms`);
}

async function sleepAndWake(A, start) {
  const fg = coreOf(A.terminal)?.fg;
  const { at, e } = await sleepTab(A.terminal);
  console.log(`slept at +${Date.now() - SINCE} ms`);
  check("sleep: one entry with the core's verified session and a kept copy; the tab is gone", e && e.session === A.session && e.source === "core"
    && e.kept === true && basename(e.resume_argv?.[0] ?? "") === "claude" && e.transcript === A.conv && e.tab_name === `${PREFIX}-1` && e.space_id === A.space,
    e ? `source ${e.source}, kept ${e.kept}, argv ${JSON.stringify(e.resume_argv)}` : `no entry; core ${JSON.stringify(coreOf(A.terminal))}`);
  if (!e) return;
  check("sleep: the fake Claude process ended", fg?.pid && (await until(() => !alive(fg.pid), 3000)), `pid ${fg?.pid}`);
  const shot = join(STORE, "screens", `${e.id}.txt`);
  check("sleep: the screen is kept, mode 600 in a 700 folder, and shows the last screen",
    existsSync(shot) && mode(shot) === "600" && mode(join(STORE, "screens")) === "700" && readFileSync(shot, "utf8").includes("PING"));
  check("sleep: the conversation copy is kept, mode 600", existsSync(join(STORE, "convs", e.id, "conv.jsonl")) && mode(join(STORE, "convs", e.id, "conv.jsonl")) === "600");
  check("sleep: the chip of its space counts 1", (await chipCount(A.space)) === 1);
  check("sleep: the space keeps its other tab", (await spaceOf(A.space))?.tabs.length === 1);
  const asleep = await stackHits([at.tab.name]);
  check("sleep: the reopen-tab stack has no entry for the slept tab", !asleep.length, asleep.join(", "));

  // Claude Code's cleanup deleted the conversation while the tab slept.
  rmSync(A.conv);
  rmSync(A.conv.slice(0, -".jsonl".length), { recursive: true });
  console.log(`wake at +${Date.now() - SINCE} ms`);
  const { woke, shown, last } = await wakeEntry(A.space, e, start);
  check("wake: a tab with the old name, last in its own space, shown and selected",
    woke?.name === at.tab.name && last === woke?.id && shown.space === A.space && shown.tab === woke?.id,
    `tab ${woke?.name}, last ${last === woke?.id}, shown ${shown.space === A.space}, selected ${shown.tab === woke?.id}`);
  if (!woke) return;
  const t = woke.terminals[0].terminal;
  const resumed = await until(async () => {
    await passShellQuestion(t);
    return (await screen(t)).includes(`resumed ${A.session}`);
  }, 10000, 300);
  check("wake: the resume command ran in the new tab", resumed, (await screen(t)).split("\n").slice(0, 4).join(" | "));
  check("wake: the deleted conversation is back, with its tool results, marked changed now",
    existsSync(A.conv) && existsSync(join(A.conv.slice(0, -".jsonl".length), "tool-results", "zz.txt")) && Date.now() - statSync(A.conv).mtimeMs < 60000);
  check("wake: the entry, its screen and its copy are gone", await until(() => gone(e.id), 5000));
  await hcMine(["send", t, "/exit"]);
  const shell = await until(() => launcherShell(t), 8000, 200);
  check("wake: after /exit a shell stays in the tab", shell && (await tabOf(t)), JSON.stringify(coreOf(t)?.fg?.argv));
  const woken = await stackHits([at.tab.name]);
  check("wake: the reopen-tab stack still has no entry for the slept tab", !woken.length, woken.join(", "));
}

async function lastTabAndRemove(B) {
  const { at, e } = await sleepTab(B.terminal);
  const space = await spaceOf(B.space);
  check("last tab: it sleeps, and its space stays with a new plain shell tab", e && space?.tabs.length === 1 && space.tabs[0].id !== at.tab.id,
    JSON.stringify(space?.tabs.map((t) => t.name)));
  if (!e) return;
  for (const t of space.tabs.flatMap((x) => x.terminals)) mine.terminals.add(t.terminal);
  check("last tab: the chip of its space counts 1", (await chipCount(B.space)) === 1);
  const hits = await stackHits([at.tab.name]);
  check("last tab: the reopen-tab stack has no entry for it", !hits.length, hits.join(", "));
  await probe({ mode: "list", space: B.space, select: e.id, remove: true });
  check("remove: the entry, its screen and its copy are gone; the conversation stays", (await until(() => gone(e.id), 5000)) && existsSync(B.conv));
  check("remove: the chip of its space is gone", (await chipCount(B.space)) === 0);
  // A remove leaves the list open, as it does for a person.
  await closeSleepPopups();
}

// Real Claude Code, one short prompt on the cheapest model: sleep, then wake into the same session.
async function realClaude(start) {
  const r = await sh("herdr-app", ["do", "space.new", JSON.stringify({
    name: `${PREFIX}-C`, folder: DIR, tab: `${PREFIX}-claude`, argv: ["claude", "--model", "haiku"], task: "Reply with the word PING only.", focus: false,
  })]);
  const C = JSON.parse(r.stdout);
  mine.spaces.add(C.space);
  mine.terminals.add(C.terminal);
  const replied = await until(async () => {
    await passShellQuestion(C.terminal);
    const text = await screen(C.terminal);
    // Claude Code asks once whether to trust a new folder; Enter takes its first answer, "Yes, proceed".
    if (/trust/i.test(text) && /proceed/i.test(text)) await hcMine(["keys", C.terminal, "enter"]);
    const c = coreOf(C.terminal);
    // The reply line can start with a time stamp: "⏺ [12-05 19:27:32] PING".
    return text.includes("Reply with the word PING only") && /^⏺.*\bPING\W*$/m.test(text) && c?.records.length > 0 && /idle|done/.test(c.state ?? "");
  }, 120000, 1500);
  check("real Claude: answered the prompt and reported its session", replied,
    `state ${coreOf(C.terminal)?.state}, records ${coreOf(C.terminal)?.records.length}: ${(await screen(C.terminal)).split("\n").filter((l) => l.trim()).slice(0, 12).join(" | ")}`);
  if (!replied) return;
  // Claude Code can report working again for a while after its reply, and a working session asks before it sleeps.
  let calm = 0;
  const settled = await until(async () => {
    calm = /idle|done/.test(coreOf(C.terminal)?.state ?? "") ? calm + 1 : 0;
    return calm >= 5;
  }, 120000, 1000);
  console.log(`real Claude: idle for 5 s at +${Date.now() - SINCE} ms (${settled ? "settled" : `still ${coreOf(C.terminal)?.state}`})`);
  const { at, e } = await sleepTab(C.terminal);
  check("real Claude: sleeps at once with a verified session", e?.resume_argv && e.session, e ? `${e.source} ${e.session}` : "no entry");
  if (!e) return;
  const { woke } = await wakeEntry(C.space, e, start);
  check("real Claude: woke into a tab with the old name", woke?.name === at.tab.name);
  if (!woke) return;
  const t = woke.terminals[0].terminal;
  const same = await until(async () => {
    await passShellQuestion(t);
    const c = coreOf(t);
    return reported(t, e.session) && sessionOf(c?.fg?.argv ?? []) === e.session;
  }, 30000, 500);
  const text = await screen(t);
  check("real Claude: the woken session is the same one and shows the earlier exchange", same && text.includes("PING"), text.split("\n").filter(Boolean).slice(-6).join(" | "));
  await hcMine(["keys", t, "/", "e", "x", "i", "t", "enter"]);
  const shell = await until(() => launcherShell(t), 15000, 500);
  check("real Claude: after /exit a shell stays in the tab", shell && (await tabOf(t)));
}

async function putBackSelection(start) {
  for (const [name, args] of [["space.select", { id: start.space }], ["tab.select", { id: start.tab }], ["pane.focus", { pane: start.focused_pane }]]) {
    if (args.id ?? args.pane) await run("herdr-app", ["do", name, JSON.stringify(args)]).catch(() => {});
  }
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
  if (existsSync(PROBE)) {
    throw new Error(`ABORT: a previous run left ${PROBE}: its before.json holds the reopen-tab stack and the sleeping list from before that run. `
      + `Close any ${PREFIX} spaces, put the stack back (see the probe's restore step), check both lists, then delete that folder`);
  }
  if (!existsSync(join(APP_HOME, "mods/sleep-tab/mod.json"))) throw new Error("ABORT: mods/sleep-tab is not installed");
  const start = await status();
  const startLists = await until(() => lists(), 2000);
  if (!startLists) throw new Error(`ABORT: cannot read ${join(APP_HOME, "shared.json")}`);
  if (startLists.sleep != null && !readList(startLists.sleep).list) throw new Error(`ABORT: ${KEY} cannot be read`);
  const startLs = await ls();
  if (JSON.stringify(startLs.spaces).includes(PREFIX)) throw new Error(`ABORT: something named ${PREFIX} exists already`);
  mkdirSync(DIR, { recursive: true });
  const projects = join(HOME, ".claude/projects", realpathSync(DIR).replace(/[^A-Za-z0-9]/g, "-"));
  if (!basename(projects).includes(PREFIX) || existsSync(projects)) throw new Error(`ABORT: ${projects} exists already or is not this run's`);
  // The copy goes to disk before the first change and stays there until both lists are read back.
  mkdirSync(PROBE, { recursive: true });
  writeFileSync(BACKUP, JSON.stringify(startLists, null, 2) + "\n");
  console.log(`copy of both lists: ${BACKUP} (stack ${startLists.stack.length}, sleeping ${readList(startLists.sleep).list.entries.length})`);
  const startCounts = counts(startLs);
  try {
    // The probe goes in first, since a mod folder written while its code runs is reloaded, and the wait below lets Herdr's file events settle.
    cpSync(join(REPO, "test/sleep-probe/mod.json"), join(PROBE, "mod.json"));
    cpSync(join(REPO, "mods/sleep-tab/sleep.js"), join(PROBE, "sleep.js"));
    cpSync(join(REPO, "mods/sleep-tab/store.js"), join(PROBE, "store.js"));
    writeFileSync(join(PROBE, "main.js"), readFileSync(join(REPO, "test/sleep-probe/main.js"), "utf8").replace("const DIR = null;", `const DIR = ${JSON.stringify(DIR)};`));
    mkdirSync(BIN, { recursive: true });
    writeFileSync(join(BIN, "claude"), fake(join(REPO, "extras/claude-code/hc-resume-report.sh")));
    chmodSync(join(BIN, "claude"), 0o755);
    // The run's first shell is a plain counter, so a question a shell asks at its start (oh-my-zsh asks in one shell at a time) lands there.
    const first = JSON.parse((await sh("herdr-app", ["do", "space.new", JSON.stringify({ name: `${PREFIX}-A`, folder: DIR, tab: `${PREFIX}-2`, argv: COUNTER, focus: false })])).stdout);
    mine.spaces.add(first.space);
    mine.terminals.add(first.terminal);
    holder = first.terminal;
    await sleep(3000);
    const A = await fakeTab(`${PREFIX}-1`, projects, { space: first.space });
    const B = await fakeTab(`${PREFIX}-b`, projects, { spaceName: `${PREFIX}-B` });
    // The login shell of Herdr's launcher can take a while to start the fake.
    await sleep(15000);
    const ready = await until(async () => {
      for (const x of [A, B]) if (!reported(x.terminal, x.session)) await passShellQuestion(x.terminal);
      return [A, B].every((x) => reported(x.terminal, x.session));
    }, 45000, 500);
    const stuck = await Promise.all([A, B].filter((x) => !reported(x.terminal, x.session)).map(async (x) => `${x.terminal}: ${(await screen(x.terminal)).split("\n").filter((l) => l.trim()).slice(-4).join(" | ")}`));
    check("the fake Claude tabs reported their sessions to the core", ready, stuck.join("; "));
    if (!ready) throw new Error("the fake Claude did not start");

    await sleepAndWake(A, start);
    await lastTabAndRemove(B);
    if (REAL) await realClaude(start);
  } catch (e) {
    check("run", false, e.message);
  } finally {
    cleaning = true;
    // A key that answers nothing lets the first shell go on and frees oh-my-zsh's lock, so the person's next shell asks as before.
    await step("pass the first shell's start question", async () => holder && passShellQuestion(holder));
    await sleep(1000);
    await step("close the test spaces", async () => {
      for (const id of mine.spaces) {
        if (await spaceOf(id)) await guarded("space.close", { id, confirmed: true }).catch((e) => check(`close ${id}`, false, e.message));
      }
    });
    await sleep(1000);
    await step("end the test terminals", async () => {
      for (const t of mine.terminals) {
        if ((await json("hc", ["get", t, "--json"]).catch(() => ({}))).state === "live") await run("hc", ["kill", t]).catch(() => {});
      }
    });
    await step("close the sleep popups left open", closeSleepPopups);
    await putBackSelection(start);
    // The closes above reach the reopen-tab stack within the tracker's wait; then put both lists back.
    await sleep(3000);
    const wrong = await step("put the lists back", async () => {
      await probe({ mode: "restore", stack: startLists.stack });
      return until(() => {
        const now = lists();
        if (!now) return null;
        const keys = new Set(now.stack.map(stackKey));
        const lostStack = startLists.stack.filter((x) => !keys.has(stackKey(x)));
        const ids = new Set(entries().map((x) => x.id));
        const lostSleep = (readList(startLists.sleep).list?.entries ?? []).filter((x) => !ids.has(x.id));
        const left = [...now.stack.filter(fromRun), ...entries().filter(fromRun)];
        return !lostStack.length && !lostSleep.length && !left.length ? "ok" : null;
      }, 10000).then((ok) => (ok ? null : `read back: ${JSON.stringify({ stack: lists()?.stack.length, run: lists()?.stack.filter(fromRun).length, sleeping: entries().length })}`));
    });
    const now = lists();
    console.log(`lists before: stack ${startLists.stack.length}, sleeping ${readList(startLists.sleep).list.entries.length}; after: stack ${now?.stack.length}, sleeping ${entries().length} (the person's own, none of the run's)`);
    check("the reopen-tab stack and the sleeping list as before the run (plus the person's own changes)", wrong === null, wrong || "");
    if (wrong === null) rmSync(PROBE, { recursive: true, force: true });
    else console.log(`The copy stays in ${BACKUP}.`);
    await step("delete the run's files", async () => {
      for (const id of mine.entries) {
        rmSync(join(STORE, "screens", `${id}.txt`), { force: true });
        rmSync(join(STORE, "convs", id), { recursive: true, force: true });
      }
      // Older backups of the list that still hold the run's entries, once the newest holds none.
      const backups = existsSync(STORE) ? readdirSync(STORE).map((f) => /^tabs-(\d+)\.json$/.exec(f)).filter(Boolean).sort((a, b) => b[1] - a[1]).map((m) => m[0]) : [];
      const holds = (f) => readFileSync(join(STORE, f), "utf8").includes(PREFIX);
      if (backups.length && !holds(backups[0])) for (const f of backups.slice(1).filter(holds)) rmSync(join(STORE, f));
      if (existsSync(projects)) {
        const files = readdirSync(projects, { recursive: true });
        console.log(`deleting ${projects}: ${files.length} entries`);
        rmSync(projects, { recursive: true });
      }
      rmSync(DIR, { recursive: true, force: true });
    });
    await sleep(500);
    await step("compare the end with the start", async () => {
      const endLs = await ls();
      const end = await status();
      const c1 = counts(endLs);
      console.log(`counts before ${JSON.stringify(startCounts)} after ${JSON.stringify(c1)}`);
      check("counts equal", JSON.stringify(startCounts) === JSON.stringify(c1));
      check("selection restored", end.space === start.space && end.tab === start.tab && end.focused_pane === start.focused_pane);
      check(`nothing named ${PREFIX} left, no sleep popup open, reopen-tab still running`,
        !JSON.stringify(endLs.spaces).includes(PREFIX) && !(end.overlays ?? []).some((o) => o.includes(PREFIX) || o === "sleep-tab")
        && (end.overlays ?? []).includes("reopen-tab") === (start.overlays ?? []).includes("reopen-tab"), JSON.stringify(end.overlays));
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
