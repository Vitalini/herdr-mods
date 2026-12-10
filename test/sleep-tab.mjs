// Offline tests of the sleep-tab mod (`node test/sleep-tab.mjs`): the rules alone, then the popup on a fake app and clock with its shell scripts run for real in a temporary home.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { execFile } from "node:child_process";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, rmSync, utimesSync, chmodSync, realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    return next(specifier, context);
  },
});
const S = await import("../mods/sleep-tab/sleep.js");
const { SCRIPT } = await import("../mods/sleep-tab/store.js");
const { default: SleepTab } = await import("../mods/sleep-tab/main.js");

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failures.push(name);
    console.log(`FAIL ${name}\n  ${String(err?.stack ?? err).split("\n").slice(0, 6).join("\n  ")}`);
  }
}

const clock = { now: Date.UTC(2026, 11, 5, 12) };
Date.now = () => clock.now;
const ID = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-2222-4333-8444-555555555555";
const DAY = 86400000;

// ---- the rules ----

const fg = (argv, pid = 4242) => ({ pid, name: "2.1.0", argv, cwd: "/work/acme" });
const record = (pid, argv, gone = null, time = 1) => ({ time, record: { owner: { pid }, argv, reported_cwd: "/work/acme", gone_since: gone } });

await test("the core's live record of the foreground process wins, and its folder comes with it", () => {
  const core = { resume: { words: { a: record(4242, ["/opt/bin/claude", "--resume", ID]), b: record(4242, ["/opt/bin/claude", "--resume", OTHER], 5) } } };
  assert.deepEqual(S.pickResume(core, fg(["claude"]), null), { argv: ["/opt/bin/claude", "--resume", ID], session: ID, cwd: "/work/acme", source: "core" });
});

await test("a record of another process falls back to the pid file, keeping --dangerously-skip-permissions", () => {
  const core = { resume: { words: { a: record(4100, ["/opt/bin/claude", "--resume", OTHER]) } } };
  const pid = { pid: 4242, sessionId: ID, cwd: "/work/other", status: "idle" };
  assert.deepEqual(S.pickResume(core, fg(["/opt/bin/claude", "--dangerously-skip-permissions", "--model", "x"]), pid),
    { argv: ["/opt/bin/claude", "--dangerously-skip-permissions", "--resume", ID], session: ID, cwd: "/work/other", source: "pid-file" });
});

await test("no record and no pid file: a --resume id in the foreground argv; nothing without one", () => {
  assert.equal(S.pickResume(null, fg(["claude", "--resume", ID]), null).source, "argv");
  assert.equal(S.pickResume(null, fg(["claude"]), null), null);
  assert.equal(S.pickResume(null, fg(["claude"]), { pid: 1, sessionId: ID }), null, "a pid file of another process");
  assert.equal(S.pickResume(null, fg(["node", "--resume", ID]), null), null, "the program is tested by argv[0], not by name");
});

await test("each guard row gives its reason, and an idle verified one-pane tab gives none", () => {
  assert.deepEqual(S.guardReasons({ status: "idle", verified: true }), []);
  assert.deepEqual(S.guardReasons({ status: "working", verified: true }), ["working"]);
  assert.deepEqual(S.guardReasons({ status: "blocked", verified: true }), ["working"]);
  assert.deepEqual(S.guardReasons({ status: "idle", msg: "2 shells still running", verified: true }), ["background"]);
  assert.deepEqual(S.guardReasons({ status: "idle", msg: "PR 4 waits for 2 tasks review", verified: true }), []);
  assert.deepEqual(S.guardReasons({ status: "idle", shells: ["zsh"], verified: true }), ["background"]);
  assert.deepEqual(S.guardReasons({ status: "idle", shells: null, verified: true }), ["background"], "children that cannot be read");
  assert.deepEqual(S.guardReasons({ status: "idle", pidStatus: "shell", verified: true }), ["background"]);
  assert.deepEqual(S.guardReasons({ status: "idle", panes: 2, verified: true }), ["panes"]);
  assert.deepEqual(S.guardReasons({ status: "done", verified: false }), ["unverified"]);
});

await test("a screen over 16 KB keeps its last rows", () => {
  const rows = Array.from({ length: 400 }, (_, i) => `row ${i} ${"é".repeat(30)}`);
  const cut = S.capScreen(rows.join("\n") + "\n\n");
  assert.ok(Buffer.byteLength(cut + "\n") <= S.SCREEN_MAX);
  assert.ok(cut.endsWith(rows.at(-1)));
  assert.ok(!cut.includes("row 0 "));
  assert.equal(S.capScreen("a\nb"), "a\nb");
});

const entry = (n, more = {}) => ({
  id: `entry${String(n).padStart(4, "0")}`, slept_at: clock.now - n * 60000, space_id: "s1", space_name: "Acme", space_named: true,
  tab_id: `gone${n}`, tab_name: `ACME-${n} task`, tab_named: true, title: null, folder: "/work/acme", resume_argv: null,
  session: null, transcript: null, source: null, kept: false, panes_total: 1, ...more,
});
const listOf = (entries, rev = 3) => ({ v: 1, rev, entries });

await test("a lost list comes back from the newest backup; an unreadable one with no backup is never written over", () => {
  const snap = JSON.stringify(listOf([entry(1), entry(2), entry(3)], 7));
  assert.deepEqual(S.recover(null, snap), { list: JSON.parse(snap), restored: 3 });
  assert.deepEqual(S.recover({ v: 2 }, snap).restored, 3);
  assert.deepEqual(S.recover(null, null), { list: listOf([], 0), restored: 0 });
  assert.deepEqual(S.recover({ v: 2 }, null), { list: null, restored: 0 });
  assert.deepEqual(S.recover(listOf([entry(9)]), snap).list.entries.map((e) => e.id), ["entry0009"]);
});

await test("a lost list with only an empty backup goes on from that backup's rev, so its own backups are not pruned as the oldest", () => {
  const empty = JSON.stringify(listOf([], 40));
  assert.deepEqual(S.recover(null, empty), { list: listOf([], 40), restored: 0 });
  assert.equal(S.withEntry(S.recover(null, empty).list, entry(1)).rev, 41);
  assert.deepEqual(S.recover(null, "not json"), { list: listOf([], 0), restored: 0 });
  assert.deepEqual(S.recover({ v: 2 }, empty), { list: null, restored: 0 }, "an unreadable list is still never written over");
});

const spacesAB = () => [
  { id: "s1", name: "Acme", named: true, machine: null, folder: "", tabs: [{ id: "t1", name: "one", named: true }] },
  { id: "s2", name: "Globex", named: true, machine: null, folder: "", tabs: [{ id: "t3", name: "three", named: true }] },
];

await test("the list hides waking entries for 15 s and entries whose tab is still open, and keeps each in its own space", () => {
  const list = listOf([entry(1), entry(2, { waking_at: clock.now - 1000 }), entry(3, { tab_id: "t1" }), entry(4, { space_id: "s2" }),
    entry(5, { waking_at: clock.now - 20000 }), entry(6, { space_id: "gone", space_name: "Old" })]);
  const ids = (space) => S.visibleEntries(list, { spaces: spacesAB(), now: clock.now, space }).map((e) => e.id);
  assert.deepEqual(ids("s1"), ["entry0001", "entry0005"]);
  assert.deepEqual(ids("s2"), ["entry0004"]);
  assert.deepEqual(ids(null), ["entry0001", "entry0004", "entry0005", "entry0006"], "a closed space's entry shows in the global list only");
});

await test("the home space is the entry's own, else the one named space of that name, else none", () => {
  const sp = spacesAB();
  assert.equal(S.homeSpace(entry(1), sp).id, "s1");
  assert.equal(S.homeSpace(entry(1, { space_id: "x", space_name: "Globex" }), sp).id, "s2");
  assert.equal(S.homeSpace(entry(1, { space_id: "x", space_name: "Globex", space_named: false }), sp), null);
  assert.equal(S.homeSpace(entry(1, { space_id: "x", space_name: "Globex" }), [...sp, { ...sp[1], id: "s3" }]), null);
});

await test("a waking entry goes when a live terminal runs its session, and shows again after 15 s without one", () => {
  const list = listOf([entry(1, { session: ID, waking_at: clock.now - 1000 }), entry(2, { session: OTHER, waking_at: clock.now - 16000 }), entry(3, { session: OTHER })]);
  const terminals = [{ address: "t9", argv: ["/bin/zsh", "-lic", "x", "/bin/zsh", "/bin/sh", "-c", "w", "sleep-tab-wake", "c", "t", "claude", "--resume", ID] }];
  assert.deepEqual(S.settleWaking(list, terminals, clock.now), { drop: ["entry0001"], clear: ["entry0002"] });
});

await test("Wake is off with the reason when the folder or the conversation is gone, and says when the copy is used", () => {
  const e = entry(1, { resume_argv: ["claude", "--resume", ID], session: ID });
  assert.equal(S.wakeState(e, null, clock.now).ok, false);
  assert.match(S.wakeState(e, { folder: false, conv: true, copy: true }, clock.now).reason, /folder/);
  assert.match(S.wakeState(e, { folder: true, conv: false, copy: false }, clock.now).reason, /no copy was kept/);
  assert.match(S.wakeState(e, { folder: true, conv: false, copy: true }, clock.now).note, /kept copy back/);
  assert.match(S.wakeState({ ...e, slept_at: clock.now - 26 * DAY }, { folder: true, conv: true, copy: false }, clock.now).note, /30 days/);
  assert.equal(S.wakeState(e, { folder: true, conv: true, copy: true }, clock.now).note, null);
  assert.match(S.wakeState(entry(2), { folder: true, conv: false, copy: false }, clock.now).note, /plain shell/);
});

await test("the wake argv runs the resume argv through the restore script, and only a claude --resume argv", () => {
  const e = entry(1, { resume_argv: ["/opt/bin/claude", "--resume", ID], transcript: "/h/.claude/projects/-w/x.jsonl" });
  assert.deepEqual(S.wakeArgv(e, "/app/sleep-tab"), ["/bin/sh", "-c", S.WAKE, "sleep-tab-wake", "/app/sleep-tab/convs/entry0001", "/h/.claude/projects/-w/x.jsonl", "/opt/bin/claude", "--resume", ID]);
  assert.equal(S.wakeArgv({ ...e, resume_argv: ["/bin/rm", "--resume", ID] }, "/a"), null);
  assert.equal(S.wakeArgv({ ...e, resume_argv: ["claude", "--resume", "x; rm"] }, "/a"), null);
  assert.equal(S.wakeArgv(entry(2), "/a"), null);
});

// ---- the popup, on a fake app with real files ----

const run = (cmd, args, env) => new Promise((resolve) => {
  execFile(cmd, args, { env }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }));
});

// A temporary home with the folder /work/acme, Claude's files for session ID, the core's state file, and a fake pgrep.
function home({ pidFile = true, transcript = true, core = true, pgrep = "" } = {}) {
  const h = realpathSync(mkdtempSync(join(tmpdir(), "sleep-tab-test-")));
  const folder = `${h}/work/acme`;
  mkdirSync(folder, { recursive: true });
  const conv = S.transcriptPath(h, folder, ID);
  if (transcript) {
    mkdirSync(`${conv.slice(0, -".jsonl".length)}/tool-results`, { recursive: true });
    writeFileSync(conv, '{"type":"user"}\n{"type":"assistant"}\n');
    writeFileSync(`${conv.slice(0, -".jsonl".length)}/tool-results/out.txt`, "spilled\n");
  }
  if (core) {
    mkdirSync(`${h}/.local/state/herdr-core/default`, { recursive: true });
    const text = readFileSync(new URL("./fixtures/terminals-claude.json", import.meta.url), "utf8").replaceAll("/work/acme", folder);
    writeFileSync(`${h}/.local/state/herdr-core/default/terminals.json`, text);
  }
  mkdirSync(`${h}/.claude/sessions`, { recursive: true });
  if (pidFile) writeFileSync(`${h}/.claude/sessions/4242.json`, JSON.stringify({ pid: 4242, sessionId: ID, cwd: folder, status: "idle" }));
  mkdirSync(`${h}/bin`);
  writeFileSync(`${h}/bin/pgrep`, '#!/bin/sh\n[ -s "$SLEEP_TEST_HOME/pgrep.out" ] || exit 1\ncat "$SLEEP_TEST_HOME/pgrep.out"\n');
  chmodSync(`${h}/bin/pgrep`, 0o755);
  writeFileSync(`${h}/pgrep.out`, pgrep);
  return { h, folder, conv, store: `${h}/.config/herdr-app/sleep-tab` };
}

// The window: Acme holds "ACME-142 checkout" (Claude in t7) and "notes" (a shell in t8); Globex holds "three".
function world(hm, { status = "idle", msg, foreground = ["claude", "--dangerously-skip-permissions", "--resume", ID], lastTab = false, twoPanes = false } = {}) {
  const claudePane = { pane: "p1", tab: "t1", terminal: "t7", cwd: hm.folder, title: "Fix the coupon", status, app: "claude-code", program: { key: "claude" } };
  const panes = [claudePane, { pane: "p8", tab: "t2", terminal: "t8", cwd: hm.folder, title: "zsh", status: null, app: null, program: { key: "shell" } },
    { pane: "p3", tab: "t3", terminal: "t9", cwd: hm.folder, title: "zsh", status: null, app: null, program: { key: "shell" } }];
  if (twoPanes) panes.push({ pane: "p2", tab: "t1", terminal: "t6", cwd: hm.folder, title: "zsh", status: null, app: null, program: { key: "shell" } });
  return {
    spaces: [
      { id: "s1", name: "Acme", named: true, machine: null, folder: hm.folder, tabs: [{ id: "t1", name: "ACME-142 checkout", named: true }, ...(lastTab ? [] : [{ id: "t2", name: "notes", named: true }])] },
      { id: "s2", name: "Globex", named: true, machine: null, folder: "", tabs: [{ id: "t3", name: "three", named: true }] },
    ],
    panes: lastTab ? panes.filter((p) => p.tab !== "t2") : panes,
    terminals: [
      { address: "t7", state: "live", argv: ["/bin/zsh", "-l"], status, report: { app: "claude-code", state: status, ...(msg && { msg }) }, foreground: { pid: 4242, name: "2.1.0", argv: foreground, cwd: hm.folder } },
      { address: "t8", state: "live", argv: ["/bin/zsh", "-l"], status: null, foreground: { pid: 5000, name: "zsh", argv: ["/bin/zsh", "-l"] } },
      { address: "t9", state: "live", argv: ["/bin/zsh", "-l"], status: null, foreground: { pid: 5001, name: "zsh", argv: ["/bin/zsh", "-l"] } },
      ...(twoPanes ? [{ address: "t6", state: "live", argv: ["/bin/zsh", "-l"] }] : []),
    ],
    focused: { space: "s2", tab: "t3" },
    home: hm.h,
  };
}

let jobs = [];
// Real shell runs for the mod's exec; `before` sees each call first.
function useShell(hm, before = () => {}) {
  const env = { ...process.env, PATH: `${hm.h}/bin:${process.env.PATH}`, SLEEP_TEST_HOME: hm.h };
  fake.app.exec = (cmd, args) => {
    before(cmd, args);
    const p = run(cmd, args, env);
    jobs.push(p);
    return p;
  };
}
const cx = {
  spawn: (fn) => { jobs.push(Promise.resolve().then(() => fn(cx))); },
  sleep: async (ms = 0) => {
    clock.now += ms;
    fake.tick();
    await new Promise((r) => setImmediate(r));
  },
  notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }),
};
async function settled() {
  for (let n = -1; n !== jobs.length;) {
    n = jobs.length;
    await Promise.allSettled(jobs);
    await new Promise((r) => setTimeout(r, 5));
  }
  fake.tick();
}

async function open(hm, props, w = world(hm), before) {
  fake.reset({ ...w, props: { ...props, overlay: "o1" } });
  fake.app.hcResult = { code: 0, stdout: "❯ Reply with PING\n\n⏺ PING\n\n❯ \n" };
  jobs = [];
  useShell(hm, before);
  const view = new SleepTab();
  view.init({}, cx);
  await settled();
  return view;
}
const list = () => fake.app.shared.get(S.KEY);
const writes = () => fake.app.log.filter(([k, name]) => k === "run" || name === S.KEY).map(([k, name, args]) => (k === "run" ? `${name}${args.id ? ` ${args.id}` : ""}` : "write"));
const mode = (p) => (statSync(p).mode & 0o777).toString(8);
const text = (view) => fake.textOf(view.render(cx).node);

await test("an idle tab with a verified session sleeps at once: the entry is written before the close, with its screen and a copy", async () => {
  const hm = home();
  const view = await open(hm, { sleep: "t1" });
  assert.deepEqual(writes(), ["write", "tab.close t1"]);
  assert.deepEqual(fake.app.closed, ["o1"]);
  const [e] = list().entries;
  assert.deepEqual({ ...e, id: "-", slept_at: "-" }, {
    id: "-", slept_at: "-", space_id: "s1", space_name: "Acme", space_named: true, tab_id: "t1", tab_name: "ACME-142 checkout", tab_named: true,
    title: "Fix the coupon", folder: hm.folder, resume_argv: ["/opt/bin/claude", "--dangerously-skip-permissions", "--resume", ID], session: ID,
    transcript: hm.conv, source: "core", kept: true, panes_total: 1,
  });
  assert.equal(view.prep, null);
  assert.equal(mode(hm.store), "700");
  assert.equal(mode(`${hm.store}/screens/${e.id}.txt`), "600");
  assert.match(readFileSync(`${hm.store}/screens/${e.id}.txt`, "utf8"), /⏺ PING/);
  assert.equal(readFileSync(`${hm.store}/convs/${e.id}/conv.jsonl`, "utf8"), readFileSync(hm.conv, "utf8"));
  assert.equal(mode(`${hm.store}/convs/${e.id}/conv.jsonl`), "600");
  assert.equal(readFileSync(`${hm.store}/convs/${e.id}/tool-results/out.txt`, "utf8"), "spilled\n");
  assert.deepEqual(JSON.parse(readFileSync(`${hm.store}/tabs-1.json`, "utf8")), list(), "the backup is written");
  assert.match(SCRIPT, /^umask 077$/m, "the files are written under umask 077");
});

await test("a core record of another process: the pid file gives the session and the argv comes from the foreground", async () => {
  const hm = home();
  const core = JSON.parse(readFileSync(`${hm.h}/.local/state/herdr-core/default/terminals.json`, "utf8"));
  core.terminals.t7.resume.words["4242"].record.owner.pid = 4300;
  writeFileSync(`${hm.h}/.local/state/herdr-core/default/terminals.json`, JSON.stringify(core));
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  assert.equal(e.source, "pid-file");
  assert.deepEqual(e.resume_argv, ["claude", "--dangerously-skip-permissions", "--resume", ID]);
});

await test("no record and no pid file: the card offers a shell tab; Cancel changes nothing, confirming sleeps without a resume argv", async () => {
  const hm = home({ core: false, pidFile: false });
  const w = () => world(hm, { foreground: ["claude"] });
  let view = await open(hm, { sleep: "t1" }, w());
  assert.match(text(view), /Sleep as shell tab/);
  assert.match(text(view), /plain shell tab/);
  const id = view.prep.entry.id;
  assert.ok(existsSync(`${hm.store}/screens/${id}.txt`));
  fake.findClick(view.render(cx).node, "Cancel")(null, cx);
  await settled();
  assert.deepEqual(writes(), []);
  assert.equal(list(), undefined);
  assert.ok(!existsSync(`${hm.store}/screens/${id}.txt`), "the prepared screen is deleted");
  view = await open(hm, { sleep: "t1" }, w());
  const shut = view.prep.entry.id;
  // Herdr closes the popup itself on a press outside the card.
  view.close();
  await settled();
  assert.deepEqual(writes(), []);
  assert.ok(!existsSync(`${hm.store}/screens/${shut}.txt`), "a card closed by Herdr deletes its prepared screen too");
  view = await open(hm, { sleep: "t1" }, w());
  fake.findClick(view.render(cx).node, "Sleep as shell tab")(null, cx);
  await settled();
  assert.deepEqual(writes(), ["write", "tab.close t1"]);
  assert.deepEqual([list().entries[0].resume_argv, list().entries[0].kept], [null, false]);
});

await test("a working session, a status naming running shells, or a shell child each ask first; a node child does not", async () => {
  for (const [opts, pgrep, words] of [
    [{ status: "working" }, "", /running turn stops/],
    [{ msg: "2 shells still running" }, "", /Background work/],
    [{}, "5555 zsh\n", /Background work/],
  ]) {
    const hm = home({ pgrep });
    const view = await open(hm, { sleep: "t1" }, world(hm, opts));
    assert.deepEqual(writes(), [], JSON.stringify(opts));
    assert.match(text(view), words);
    assert.match(text(view), /Sleep now/);
  }
  const hm = home({ pgrep: "5556 node\n" });
  await open(hm, { sleep: "t1" });
  assert.deepEqual(writes(), ["write", "tab.close t1"]);
});

await test("a two-pane tab asks first and says only the Claude pane comes back", async () => {
  const hm = home();
  const view = await open(hm, { sleep: "t1" }, world(hm, { twoPanes: true }));
  assert.match(text(view), /only the Claude pane comes back/);
  fake.findClick(view.render(cx).node, "Sleep now")(null, cx);
  assert.deepEqual(writes(), ["write", "tab.close t1"]);
  assert.equal(list().entries[0].panes_total, 2);
});

await test("a pane added while the sleep is prepared: nothing is written or closed, and a toast says why", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, world(hm), (_cmd, args) => {
    if (args[3] === "keep") fake.app.panes.push({ pane: "p2", tab: "t1", terminal: "t6", cwd: hm.folder, program: { key: "shell" } });
  });
  assert.deepEqual(writes(), []);
  assert.match(fake.app.toasts[0].body, /changed while it was being put to sleep/);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("the last tab of its space: a shell tab is opened in that space before the tab closes, so the space stays", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, world(hm, { lastTab: true }));
  assert.deepEqual(writes(), ["write", "tab.new", "tab.close t1"]);
  assert.deepEqual(fake.app.log.find(([, n]) => n === "tab.new")[2], { space: "s1", folder: hm.folder, focus: false });
  assert.ok(fake.app.spaces.some((s) => s.id === "s1" && s.tabs.length === 1));
});

await test("with the shared list lost, a sleep restores the 3 entries of the backup, adds its own, and says so once", async () => {
  const hm = home();
  mkdirSync(hm.store, { recursive: true });
  writeFileSync(`${hm.store}/tabs-6.json`, JSON.stringify(listOf([entry(1), entry(2)], 6)));
  writeFileSync(`${hm.store}/tabs-7.json`, JSON.stringify(listOf([entry(1), entry(2), entry(3)], 7)));
  await open(hm, { sleep: "t1" });
  assert.equal(list().entries.length, 4);
  assert.equal(list().rev, 8);
  assert.equal(fake.app.toasts.filter((t) => /restored/i.test(t.title)).length, 1);
  assert.ok(existsSync(`${hm.store}/tabs-8.json`));
});

await test("an unreadable shared list with no backup is not written over", async () => {
  const hm = home();
  fake.reset({ ...world(hm), props: { sleep: "t1", overlay: "o1" } });
  const view = new SleepTab();
  jobs = [];
  useShell(hm);
  fake.app.shared.set(S.KEY, { v: 2, entries: "?" });
  view.init({}, cx);
  await settled();
  assert.deepEqual(writes(), []);
  assert.deepEqual(fake.app.shared.get(S.KEY), { v: 2, entries: "?" });
  assert.match(fake.app.toasts[0].body, /cannot be read/);
});

await test("60 entries all stay; a space with 50 shows the search field, and a ticket key finds its one row", async () => {
  const hm = home();
  const many = Array.from({ length: 60 }, (_, i) => entry(i + 1, { space_id: i < 50 ? "s1" : "s2" }));
  fake.reset({ ...world(hm), props: { sleep: "t1", overlay: "o1" } });
  fake.app.shared.set(S.KEY, listOf(many));
  jobs = [];
  useShell(hm);
  new SleepTab().init({}, cx);
  await settled();
  assert.equal(list().entries.length, 61);
  const view = await openList(hm, { space: "s1" });
  assert.equal(view.all().length, 51);
  assert.ok(fake.nodesOf(view.render(cx).node).some((n) => n.input === view.input), "the search field is shown");
  view.input.text = "ACME-37 ";
  view.input.handlers.change(null, cx);
  assert.deepEqual(view.rows().map((e) => e.tab_name), ["ACME-37 task"]);
});

// The list popup over the window and the shared list as they are now.
async function openList(hm, props) {
  fake.tick();
  Object.assign(fake.app, { props: { ...props, overlay: "o2" }, closed: [], toasts: [], log: [] });
  jobs = [];
  useShell(hm);
  const view = new SleepTab();
  view.init({}, cx);
  await settled();
  return view;
}

// A sleep of the Claude tab, then the list of its space with that entry selected.
async function slept(hm = home()) {
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  const view = await openList(hm, { space: "s1", select: e.id });
  return { hm, e, view };
}

await test("the preview shows a folder under the home folder as ~/…, any other folder as it is", () => {
  assert.equal(S.tilde("/home/dana/work/acme", "/home/dana"), "~/work/acme");
  assert.equal(S.tilde("/home/danaother/x", "/home/dana"), "/home/danaother/x");
  assert.equal(S.tilde("/srv/acme", "/home/dana"), "/srv/acme");
  assert.equal(S.tilde(null, "/home/dana"), null);
});

await test("a single click only selects; a double click wakes into a new last tab of its space, then selects it and drops the entry", async () => {
  const { hm, e, view } = await slept();
  const row = () => fake.findRow(view.render(cx).node, "ACME-142 checkout");
  fake.app.log = [];
  row().click({ click_count: 1 }, cx);
  await settled();
  assert.deepEqual(writes(), []);
  assert.match(text(view), /⏺ PING/, "the preview shows the stored screen");
  row().click({ click_count: 2 }, cx);
  await settled();
  const made = fake.app.log.find(([, n]) => n === "tab.new")[2];
  assert.deepEqual(made, {
    space: "s1", folder: hm.folder, name: "ACME-142 checkout", focus: false,
    argv: ["/bin/sh", "-c", S.WAKE, "sleep-tab-wake", `${hm.store}/convs/${e.id}`, hm.conv, "/opt/bin/claude", "--dangerously-skip-permissions", "--resume", ID],
  });
  assert.deepEqual(writes(), ["write", "tab.new", "space.select s1", "tab.select new1", "write"]);
  assert.deepEqual(list().entries, []);
  const s1 = fake.app.spaces.find((s) => s.id === "s1");
  assert.equal(s1.tabs.at(-1).id, "new1");
  assert.deepEqual(fake.app.closed, ["o2"]);
  assert.ok(!existsSync(`${hm.store}/screens/${e.id}.txt`), "the screen is deleted");
  assert.ok(existsSync(`${hm.store}/convs/${e.id}/conv.jsonl`), "the copy stays for the woken tab's own command");
});

await test("Enter on the selected row wakes it, as the Wake button does", async () => {
  const { view } = await slept();
  fake.app.log = [];
  view.key({ key: "enter" }, cx);
  await settled();
  assert.ok(writes().includes("tab.new"));
});

await test("a session already open in a tab is not opened twice: that tab is selected and the entry dropped", async () => {
  const { hm, e, view } = await slept();
  fake.app.terminals.push({ address: "t5", state: "live", foreground: { pid: 7000, argv: ["claude", "--resume", ID] } });
  fake.app.panes.push({ pane: "p5", tab: "t3", terminal: "t5", cwd: hm.folder, program: { key: "claude" } });
  fake.app.log = [];
  fake.findClick(view.render(cx).node, "Wake")(null, cx);
  await settled();
  assert.deepEqual(writes(), ["space.select s2", "tab.select t3", "write"]);
  assert.deepEqual(list().entries, []);
  assert.ok(!existsSync(`${hm.store}/convs/${e.id}`), "nothing will restore the copy, so it goes");
});

await test("a gone folder or a gone conversation turns Wake off with the reason and keeps the entry", async () => {
  for (const gone of ["folder", "conversation"]) {
    const hm = home();
    await open(hm, { sleep: "t1" });
    const [e] = list().entries;
    if (gone === "folder") rmSync(hm.folder, { recursive: true });
    else rmSync(`${hm.store}/convs`, { recursive: true }), rmSync(hm.conv);
    const view = await openList(hm, { space: "s1", select: e.id });
    assert.match(text(view), gone === "folder" ? /folder .* is gone/ : /Claude Code deleted it and no copy was kept/);
    fake.app.log = [];
    view.key({ key: "enter" }, cx);
    await settled();
    assert.deepEqual(writes(), []);
    assert.equal(list().entries.length, 1);
  }
});

await test("a conversation Claude Code deleted, with a kept copy, still wakes and says the copy goes back", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  rmSync(hm.conv);
  const view = await openList(hm, { space: "s1", select: list().entries[0].id });
  assert.match(text(view), /puts the kept copy back/);
  view.key({ key: "enter" }, cx);
  await settled();
  assert.deepEqual(list().entries, []);
});

await test("an entry whose space is gone shows only in the global list and wakes into the shown space", async () => {
  const hm = home();
  const orphan = entry(1, { space_id: "gone", space_name: "Initech", folder: hm.folder });
  fake.reset(world(hm));
  fake.app.shared.set(S.KEY, listOf([orphan]));
  assert.equal((await openList(hm, { space: "s1" })).all().length, 0);
  const view = await openList(hm, { select: orphan.id });
  assert.match(text(view), /Initech \(closed\)/);
  fake.app.log = [];
  view.key({ key: "enter" }, cx);
  await settled();
  assert.deepEqual(fake.app.log.find(([, n]) => n === "tab.new")[2], { space: "s2", folder: hm.folder, name: "ACME-1 task", focus: false });
  assert.deepEqual(list().entries, []);
});

await test("a wake whose tab never shows up keeps the entry and says so", async () => {
  const { view } = await slept();
  fake.app.pending = { push() {}, splice: () => [] };
  view.key({ key: "enter" }, cx);
  await settled();
  assert.match(fake.app.toasts.at(-1).body, /still asleep/);
  assert.equal(list().entries.length, 1);
  assert.equal(list().entries[0].waking_at, null);
  assert.equal(view.waking, null);
});

await test("Remove asks first, then deletes the entry, its screen and its copy", async () => {
  const { hm, e, view } = await slept();
  fake.findClick(view.render(cx).node, "Remove…")(null, cx);
  assert.match(text(view), /Remove «ACME-142 checkout»\? Its conversation stays in Claude Code/);
  assert.equal(list().entries.length, 1);
  fake.nodesOf(view.render(cx).node).find((n) => n.click && fake.textOf(n).trim() === "Remove").click(null, cx);
  await settled();
  assert.deepEqual(list().entries, []);
  assert.ok(!existsSync(`${hm.store}/screens/${e.id}.txt`) && !existsSync(`${hm.store}/convs/${e.id}`));
});

await test("a right click on a row opens Wake and Remove… for it; Esc closes that menu first, then the list", async () => {
  const { view } = await slept();
  fake.findRow(view.render(cx).node, "ACME-142 checkout").down.right(null, cx);
  assert.match(text(view), /Wake .*Remove…/);
  view.key({ key: "escape" }, cx);
  assert.equal(view.menu, null);
  assert.deepEqual(fake.app.closed, []);
  view.key({ key: "escape" }, cx);
  assert.deepEqual(fake.app.closed, ["o2"]);
});

await test("the list of a space, opened from the chip at the right end of the tab row, has its list on the right; the list of all spaces on the left", async () => {
  const { hm, e } = await slept();
  const words = (node) => fake.textOf(node);
  const spaceList = (await openList(hm, { space: "s1", select: e.id })).render(cx).node.kids;
  assert.match(words(spaceList.at(-1)), /Sleeping in «Acme»/);
  assert.match(words(spaceList[0]), /Folder ~\/work\/acme/);
  const all = (await openList(hm, { select: e.id })).render(cx).node.kids;
  assert.match(words(all[0]), /Sleeping tabs/);
  assert.match(words(all.at(-1)), /Folder/);
});

await test("the list records when it closed, by its own Esc or by Herdr, so the chip's press that closed it does not reopen it; the sleep popup does not", async () => {
  const { view } = await slept();
  assert.equal(fake.app.shared.get(S.CLOSED_KEY), undefined);
  view.key({ key: "escape" }, cx);
  assert.equal(fake.app.shared.get(S.CLOSED_KEY), clock.now);
  clock.now += 5000;
  view.close();
  assert.equal(fake.app.shared.get(S.CLOSED_KEY), clock.now, "Herdr's own close call");
  fake.app.shared.delete(S.CLOSED_KEY);
  await open(home(), { sleep: "t1" });
  assert.equal(fake.app.shared.get(S.CLOSED_KEY), undefined);
});

await test("the probe's wake and remove props act on the preselected row as a double click and a confirmed Remove do", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  await openList(hm, { space: "s1", select: e.id, wake: true });
  assert.deepEqual(writes(), ["write", "tab.new", "space.select s1", "tab.select new1", "write"]);
  assert.deepEqual(list().entries, []);
  await open(hm, { sleep: "t1" }, world(hm));
  const [again] = list().entries;
  await openList(hm, { space: "s1", select: again.id, remove: true });
  assert.deepEqual(writes(), ["write"]);
  assert.deepEqual(list().entries, []);
  assert.ok(!existsSync(`${hm.store}/screens/${again.id}.txt`) && !existsSync(`${hm.store}/convs/${again.id}`));
});

await test("opening the list deletes screens and copies of entries that are gone once they are a day old, and settles waking entries", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  mkdirSync(`${hm.store}/convs/oldentry01`, { recursive: true });
  writeFileSync(`${hm.store}/screens/oldentry01.txt`, "x");
  writeFileSync(`${hm.store}/screens/${e.id}.txt.tmp`, "x");
  const old = new Date(Date.UTC(2026, 0, 1));
  for (const f of ["convs/oldentry01", "screens/oldentry01.txt", `screens/${e.id}.txt.tmp`]) utimesSync(`${hm.store}/${f}`, old, old);
  // A sleep that waits for its commit has its files, but no entry yet.
  mkdirSync(`${hm.store}/convs/newentry01`, { recursive: true });
  writeFileSync(`${hm.store}/screens/newentry01.txt`, "x");
  fake.app.shared.set(S.KEY, S.withEntry(list(), entry(2, { session: OTHER, waking_at: clock.now - 16000 })));
  await openList(hm, { space: "s1" });
  assert.deepEqual(readdirSync(`${hm.store}/screens`).sort(), [`${e.id}.txt`, "newentry01.txt"].sort());
  assert.deepEqual(readdirSync(`${hm.store}/convs`).sort(), [e.id, "newentry01"].sort());
  assert.equal(list().entries.find((x) => x.id === "entry0002").waking_at, null);
});

await test("the backups keep the newest five lists", async () => {
  const hm = home();
  fake.reset(world(hm));
  jobs = [];
  useShell(hm);
  const store = await import("../mods/sleep-tab/store.js");
  for (let rev = 1; rev <= 12; rev++) await store.snapshot(listOf([], rev));
  assert.deepEqual(readdirSync(hm.store).filter((f) => f.startsWith("tabs-")).sort(), ["tabs-10.json", "tabs-11.json", "tabs-12.json", "tabs-8.json", "tabs-9.json"]);
  assert.equal(JSON.parse(await store.newest()).rev, 12);
});

// ---- the tab-status mark: kept at sleep, put back at wake, shown in the list ----

// The window with tab-status labels on the Claude terminal t7 and, with two panes, on t6.
const marked = (hm, t7, t6) => {
  const w = world(hm, { twoPanes: t6 !== undefined });
  for (const t of w.terminals) {
    const v = t.address === "t7" ? t7 : t.address === "t6" ? t6 : undefined;
    if (v !== undefined) t.labels = { "tab-status": v };
  }
  return w;
};
const labels = () => fake.app.hc.filter((a) => a[0] === "label");
const markOf = (view, e) => fake.nodesOf(view.render(cx).node).some((n) => n.click && fake.textOf(n).includes(e.tab_name) && fake.nodesOf(n).some((k) => /^ansi|^muted$/.test(k.bg ?? "")));
const installStatus = (hm) => {
  mkdirSync(`${hm.h}/.config/herdr-app/mods/tab-status`, { recursive: true });
  writeFileSync(`${hm.h}/.config/herdr-app/mods/tab-status/mod.json`, "{}");
};

await test("a sleep keeps the tab's most urgent tab-status mark in its entry; a tab without one keeps none", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, marked(hm, "ready"));
  assert.equal(list().entries[0].tab_status, "ready");
  const two = home();
  const card = await open(two, { sleep: "t1" }, marked(two, "ready", "wait"));
  card.commit();
  await settled();
  assert.equal(list().entries[0].tab_status, "wait", "two panes: the most urgent");
  const odd = home();
  await open(odd, { sleep: "t1" }, marked(odd, "later"));
  assert.ok(!("tab_status" in list().entries[0]), "an unknown value is not kept");
});

await test("a wake puts the kept mark back on the new tab's terminal; an entry without one, as old entries are, gets no label call", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, marked(hm, "ready"));
  const [e] = list().entries;
  await openList(hm, { space: "s1", select: e.id, wake: true });
  assert.deepEqual(labels(), [["label", "tnew1", "tab-status=ready"]]);
  const { view } = await slept();
  fake.app.hc = [];
  view.key({ key: "enter" }, cx);
  await settled();
  assert.ok(writes().includes("tab.new"));
  assert.deepEqual(labels(), []);
});

await test("a wake into a tab where the session already runs, resumed by hand, puts no old mark on it", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, marked(hm, "wait"));
  const [e] = list().entries;
  fake.app.terminals.push({ address: "t5", state: "live", foreground: { pid: 7000, argv: ["claude", "--resume", ID] } });
  fake.app.panes.push({ pane: "p5", tab: "t3", terminal: "t5", cwd: hm.folder, program: { key: "claude" } });
  await openList(hm, { space: "s1", select: e.id, wake: true });
  assert.ok(writes().includes("tab.select t3"), writes().join(" "));
  assert.deepEqual(labels(), [], "that session ran on since the sleep, so the kept mark is stale");
});

await test("a marked wake whose new tab shows no terminal within the limit still opens that tab and drops the entry, without the mark", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, marked(hm, "ready"));
  const [e] = list().entries;
  // Herdr shows the new tab, but its pane gets no terminal.
  fake.app.panes.push = function (p) { return Array.prototype.push.call(this, { ...p, terminal: null }); };
  await openList(hm, { space: "s1", select: e.id, wake: true });
  assert.ok(writes().includes("tab.select new1"), writes().join(" "));
  assert.equal(list().entries.length, 0, "the entry is gone, so a second wake cannot start the session twice");
  assert.deepEqual(labels(), []);
  assert.ok(!fake.app.toasts.some((t) => /Wake failed/.test(t.title)), JSON.stringify(fake.app.toasts));
});

await test("a failing label call at wake still drops the entry and closes the popup", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, marked(hm, "wait"));
  const [e] = list().entries;
  // The label call throws at once, as a broken hc would.
  fake.app.hc.push = function (a) {
    if (a[0] === "label") throw new Error("hc is gone");
    return Array.prototype.push.call(this, a);
  };
  await openList(hm, { space: "s1", select: e.id, wake: true });
  assert.ok(writes().includes("tab.select new1"), writes().join(" "));
  assert.equal(list().entries.length, 0, "the entry is dropped");
  assert.deepEqual(fake.app.closed, ["o2"], "the popup closes");
});

await test("the list shows a kept mark only while tab-status is installed", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" }, marked(hm, "ready"));
  const [e] = list().entries;
  let view = await openList(hm, { space: "s1" });
  assert.equal(markOf(view, e), false, "tab-status is not installed");
  installStatus(hm);
  view = await openList(hm, { space: "s1" });
  assert.equal(markOf(view, e), true);
  fake.app.shared.set(S.KEY, S.patch(list(), e.id, { tab_status: undefined }));
  assert.equal(markOf(view, e), false, "an entry without a mark");
});

// ---- the wake command, for real ----

const wake = (hm, e, cmd = ["/bin/echo", "resumed"]) => run("/bin/sh", ["-c", S.WAKE, "sleep-tab-wake", `${hm.store}/convs/${e.id}`, hm.conv, ...cmd], process.env);

await test("wake puts back a conversation Claude Code deleted, with a fresh time, then starts the command and drops the copy", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  const before = readFileSync(hm.conv, "utf8");
  rmSync(hm.conv);
  rmSync(hm.conv.slice(0, -".jsonl".length), { recursive: true });
  const old = new Date(Date.UTC(2026, 0, 1));
  utimesSync(`${hm.store}/convs/${e.id}/conv.jsonl`, old, old);
  const r = await wake(hm, e, ["/bin/sh", "-c", 'echo "resumed $*"', "x", "--resume", ID]);
  assert.equal(r.stdout, `resumed --resume ${ID}\n`);
  assert.equal(readFileSync(hm.conv, "utf8"), before);
  assert.ok(Math.abs(statSync(hm.conv).mtimeMs - Date.UTC(2026, 0, 1)) > DAY, "the restored file is marked as changed now");
  assert.ok(statSync(hm.conv).mtimeMs > Date.UTC(2026, 0, 2));
  assert.equal(readFileSync(`${hm.conv.slice(0, -".jsonl".length)}/tool-results/out.txt`, "utf8"), "spilled\n");
  assert.ok(!existsSync(`${hm.store}/convs/${e.id}`), "the copy is deleted");
  assert.ok(!readdirSync(realpathSync(hm.conv + "/..")).some((f) => f.endsWith(".sleep-tab")));
});

await test("wake keeps the copy and says where it is when part of the conversation cannot be put back, and still starts the command", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  const folder = hm.conv.slice(0, -".jsonl".length);
  rmSync(hm.conv);
  rmSync(folder, { recursive: true });
  // A file where the tool-results folder must go makes that part of the restore fail.
  writeFileSync(folder, "x");
  const r = await wake(hm, e);
  assert.equal(r.stdout, "resumed\n");
  assert.ok(existsSync(hm.conv), "the conversation itself is back");
  assert.ok(existsSync(`${hm.store}/convs/${e.id}/tool-results/out.txt`), "the copy stays");
  assert.match(r.stderr, new RegExp(`copy stays in ${hm.store}/convs/${e.id}`));
});

await test("wake of a conversation that is still there only marks it as changed now and drops the copy", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  const [e] = list().entries;
  const old = new Date(Date.UTC(2026, 0, 1));
  utimesSync(hm.conv, old, old);
  const r = await wake(hm, e);
  assert.equal(r.stdout, "resumed\n");
  assert.ok(statSync(hm.conv).mtimeMs > Date.UTC(2026, 0, 2));
  assert.ok(!existsSync(`${hm.store}/convs/${e.id}`));
});

await test("the woken command keeps the person's own umask", async () => {
  const hm = home();
  await open(hm, { sleep: "t1" });
  rmSync(hm.conv);
  const r = await wake(hm, list().entries[0], ["/bin/sh", "-c", "umask"]);
  assert.equal(r.stdout.trim(), (await run("/bin/sh", ["-c", "umask"], process.env)).stdout.trim());
});

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
