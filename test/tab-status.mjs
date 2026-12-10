// Offline tests of the tab-status mod (`node test/tab-status.mjs`): the rules that read the `tab-status` label, the call that writes it and the list popup, on a fake app, and the Claude Code hook that clears the label.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    return next(specifier, context);
  },
});
const S = await import("../mods/tab-status/status.js");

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

// ---- a window: two spaces, a tab with two panes, a remote space ----

const tab = (id, index) => ({ id, index, name: id, named: true });
const spaceOf = (id, index, tabs, machine = null) => ({ id, index, name: id.toUpperCase(), named: true, machine, tabs });
const pane = (p, tabId, terminal) => ({ pane: p, tab: tabId, terminal, title: "", program: { key: "claude" } });
const term = (address, status) => ({ address, state: "live", labels: status === undefined ? { where: "x" } : { where: "x", "tab-status": status } });

function world() {
  const spaces = [
    spaceOf("s1", 1, [tab("a", 1), tab("b", 2), tab("c", 3)]),
    spaceOf("s2", 2, [tab("d", 1), tab("e", 2)]),
    spaceOf("box/s3", 3, [tab("box/f", 1)], "box"),
  ];
  const panes = [
    pane("pa1", "a", "t1"), pane("pa2", "a", "t2"),
    pane("pb", "b", "t3"),
    pane("pc", "c", "t4"),
    pane("pd", "d", "t5"), { pane: "pmod", tab: "d", terminal: null, mod: "notes", title: "notes" },
    pane("pe", "e", "t6"),
    pane("pf", "box/f", "box/t7"),
  ];
  const terminals = [term("t1", "done"), term("t2", "wait"), term("t3", "ready"), term("t4"), term("t5", "ready"), term("t6", "wait"), term("box/t7", "ready")];
  return { spaces, panes, terminals };
}

// ---- the rules ----

await test("a label value is one of the three states; anything else is no state", () => {
  assert.equal(S.KEY, "tab-status");
  assert.deepEqual(S.VALUES.map((v) => v.value), ["wait", "ready", "done"]);
  for (const v of ["wait", "ready", "done"]) assert.equal(S.parse(v), v);
  for (const v of ["", "WAIT", " ready", "progress", "true", null, undefined, 3]) assert.equal(S.parse(v), null, String(v));
});

await test("a tab's status is the most urgent label among its terminals", () => {
  const { panes, terminals } = world();
  assert.equal(S.tabStatus("a", panes, terminals), "wait", "done and wait give wait");
  terminals[1] = term("t2", "ready");
  assert.equal(S.tabStatus("a", panes, terminals), "ready", "done and ready give ready");
  terminals[1] = term("t2");
  assert.equal(S.tabStatus("a", panes, terminals), "done");
  assert.equal(S.tabStatus("c", panes, terminals), null, "no label: in progress");
  assert.equal(S.tabStatus("d", panes, terminals), "ready", "a mod pane has no terminal and is skipped");
  assert.equal(S.tabStatus("gone", panes, terminals), null);
});

await test("an unknown label value is ignored, and a known one on another terminal still counts", () => {
  const { panes, terminals } = world();
  terminals[0] = term("t1", "urgent");
  terminals[1] = term("t2", "");
  assert.equal(S.tabStatus("a", panes, terminals), null);
  terminals[1] = term("t2", "done");
  assert.equal(S.tabStatus("a", panes, terminals), "done");
  assert.equal(S.tabStatus("b", panes, [{ address: "t3", state: "live" }]), null, "a terminal without labels");
});

await test("a terminal moved to another tab takes its status there", () => {
  const { spaces, panes, terminals } = world();
  // A move parks and keeps the terminal: the tab id changes, the terminal and its labels stay.
  spaces[0].tabs = spaces[0].tabs.filter((t) => t.id !== "b");
  spaces[1].tabs.push(tab("moved", 3));
  const moved = panes.map((p) => (p.terminal === "t3" ? { ...p, pane: "pnew", tab: "moved" } : p));
  assert.equal(S.tabStatus("b", moved, terminals), null);
  assert.equal(S.tabStatus("moved", moved, terminals), "ready");
  const rows = S.marked(spaces, moved, terminals).map((r) => `${r.space.id}/${r.tab.id}`);
  assert.ok(rows.includes("s2/moved") && !rows.includes("s1/b"), rows.join(" "));
});

await test("the marked tabs: waiting first, then ready, each by space and tab order; done left out", () => {
  const { spaces, panes, terminals } = world();
  const rows = S.marked(spaces, panes, terminals);
  assert.deepEqual(rows.map((r) => [r.space.id, r.tab.id, r.status]), [
    ["s1", "a", "wait"], ["s2", "e", "wait"],
    ["s1", "b", "ready"], ["s2", "d", "ready"], ["box/s3", "box/f", "ready"],
  ]);
  assert.equal(rows[0].space, spaces[0], "rows carry the space and tab records");
  assert.equal(rows[0].tab, spaces[0].tabs[0]);
});

await test("the marked tabs follow the spaces' and tabs' index, not the list order", () => {
  const { spaces, panes, terminals } = world();
  const shuffled = [spaces[1], { ...spaces[0], tabs: [...spaces[0].tabs].reverse() }, spaces[2]];
  terminals[0] = term("t1");
  terminals[1] = term("t2", "ready");
  assert.deepEqual(S.marked(shuffled, panes, terminals).map((r) => r.tab.id), ["e", "a", "b", "d", "box/f"]);
});

await test("the counts cover every space, done included, and only tabs that are open", () => {
  const { spaces, panes, terminals } = world();
  assert.deepEqual(S.counts(spaces, panes, terminals), { wait: 2, ready: 3, done: 0 });
  terminals[1] = term("t2");
  assert.deepEqual(S.counts(spaces, panes, terminals), { wait: 1, ready: 3, done: 1 });
  const stale = [...panes, pane("px", "closed", "t9")];
  assert.deepEqual(S.counts(spaces, stale, [...terminals, term("t9", "wait")]), { wait: 1, ready: 3, done: 1 }, "a pane of a tab no space lists");
  assert.deepEqual(S.counts([], panes, terminals), { wait: 0, ready: 0, done: 0 });
});

await test("the hc arguments set a state, and an empty value or null clears it", () => {
  assert.deepEqual(S.labelArgs("t4", "ready"), ["label", "t4", "tab-status=ready"]);
  assert.deepEqual(S.labelArgs("box/t7", "wait"), ["label", "box/t7", "tab-status=wait"]);
  assert.deepEqual(S.labelArgs("t4", null), ["label", "t4", "tab-status="]);
  assert.deepEqual(S.labelArgs("t4", ""), ["label", "t4", "tab-status="]);
  assert.throws(() => S.labelArgs("t4", "urgent"));
  assert.throws(() => S.labelArgs("t4", "ready x=1"));
});

await test("setting a tab's status labels one terminal of the tab and clears the others, remote addresses as they are", async () => {
  const w = world();
  fake.reset(w);
  assert.deepEqual(await S.setTabStatus("a", "ready"), []);
  assert.deepEqual(fake.app.hc, [["label", "t1", "tab-status=ready"], ["label", "t2", "tab-status="]]);
  fake.app.hc = [];
  await S.setTabStatus("box/f", "done");
  assert.deepEqual(fake.app.hc, [["label", "box/t7", "tab-status=done"]]);
  fake.app.hc = [];
  await S.setTabStatus("d", "wait");
  assert.deepEqual(fake.app.hc, [["label", "t5", "tab-status=wait"]], "the mod pane gets no call");
  fake.app.hc = [];
  assert.deepEqual(await S.setTabStatus("gone", "wait"), []);
  assert.deepEqual(fake.app.hc, []);
});

await test("a clear writes `tab-status=` to every terminal of the tab", async () => {
  fake.reset(world());
  await S.setTabStatus("a", null);
  assert.deepEqual(fake.app.hc, [["label", "t1", "tab-status="], ["label", "t2", "tab-status="]]);
});

await test("setting reads the tab's terminals at the call, and returns the addresses whose hc call failed", async () => {
  const w = world();
  fake.reset(w);
  fake.app.panes.push(pane("pa3", "a", "t8"));
  fake.app.hcResult = { code: 1, stdout: "", stderr: "no such terminal" };
  assert.deepEqual(await S.setTabStatus("a", "wait"), ["t1", "t2", "t8"]);
  assert.equal(fake.app.hc.length, 3);
  await assert.rejects(() => S.setTabStatus("a", "urgent"));
  await assert.rejects(() => S.setTabStatus("gone", "urgent"), "an unknown state is refused even for a tab without terminals");
});

// Applies the recorded `hc label` calls to the fake terminals, as Herdr does.
function applyLabels() {
  for (const [, address, kv] of fake.app.hc) {
    const t = fake.app.terminals.find((x) => x.address === address);
    const value = kv.slice(`${S.KEY}=`.length);
    if (value) t.labels = { ...t.labels, [S.KEY]: value };
    else delete t.labels?.[S.KEY];
  }
  fake.app.hc = [];
}

await test("a mark set from the menu on a tab with a shell pane and a Claude pane goes on the Claude terminal, so the prompt hook's clear of that terminal ends it", async () => {
  const w = world();
  w.panes = [{ ...pane("ps", "a", "t1"), program: { key: "shell" }, focused: true }, pane("pa2", "a", "t2")];
  w.terminals = [term("t1", "wait"), term("t2")];
  fake.reset(w);
  await S.setTabStatus("a", "ready");
  assert.deepEqual(fake.app.hc, [["label", "t1", "tab-status="], ["label", "t2", "tab-status=ready"]]);
  applyLabels();
  assert.equal(S.tabStatus("a", fake.app.panes, fake.app.terminals), "ready", "the other pane's older wait is cleared");
  fake.app.hc.push(["label", "t2", "tab-status="]);
  applyLabels();
  assert.equal(S.tabStatus("a", fake.app.panes, fake.app.terminals), null, "the hook in the Claude pane clears the tab");
  w.panes = [{ ...pane("ps", "a", "t1"), program: { key: "shell" } }, { ...pane("pz", "a", "t3"), program: { key: "shell" }, focused: true }];
  w.terminals.push(term("t3"));
  fake.reset(w);
  await S.setTabStatus("a", "done");
  assert.deepEqual(fake.app.hc, [["label", "t1", "tab-status="], ["label", "t3", "tab-status=done"]], "without Claude: the focused pane");
});

await test("the mark: a filled square for wait and ready, an outline for done, nothing without a state", () => {
  const t = fake.theme();
  assert.equal(S.markEl("wait", t).node.bg, "ansi3");
  assert.equal(S.markEl("ready", t).node.bg, "ansi2");
  assert.equal(S.markEl("done", t).node.bg, undefined);
  assert.equal(S.markEl(null, t), null);
  assert.equal(S.markEl("urgent", t), null);
  assert.deepEqual(S.VALUES.map((v) => v.tip), ["Waits for you", "Ready to merge", "Done, can close"]);
});

// ---- the list popup ----

const { default: TabStatus } = await import("../mods/tab-status/main.js");
const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }) };

function openList(w = world()) {
  w.panes.find((p) => p.pane === "pe").title = "Fixing the coupon";
  w.panes.find((p) => p.pane === "pb").title = "b";
  fake.reset({ ...w, props: { overlay: "o1" }, focused: { space: "s1", tab: "c" } });
  const view = new TabStatus();
  view.init({}, cx);
  return view;
}
const root = (view) => view.render(cx).node;
const listed = (view) => fake.nodesOf(root(view)).filter((n) => n.click).map((n) => fake.textOf(n).trim());
const selectedRow = (view) => fake.nodesOf(root(view)).find((n) => n.click && n.bg === "selected");
const opened = () => fake.app.log.filter(([k]) => k === "run").map(([, name, args]) => `${name} ${args.id}`);

await test("the list: a group that waits for you, then one ready to merge, each row `Space / Tab` with the agent title", () => {
  const view = openList();
  const text = fake.textOf(root(view));
  assert.ok(text.indexOf("Waits for you") < text.indexOf("Ready to merge"), text);
  assert.deepEqual(listed(view), ["S1 / a", "S2 / e Fixing the coupon", "S1 / b", "S2 / d", "BOX/S3 / box/f"]);
  assert.ok(!text.includes("Done"), "done tabs are not listed");
  assert.equal(fake.textOf(selectedRow(view)).trim(), "S1 / a", "the first row is selected");
});

await test("a click on a row selects its space and tab, then closes the popup", () => {
  const view = openList();
  fake.findClick(root(view), "S2 / e")(null, cx);
  assert.deepEqual(opened(), ["space.select s2", "tab.select e"]);
  assert.deepEqual(fake.app.closed, ["o1"]);
  fake.tick();
  assert.deepEqual(fake.app.focused, { space: "s2", tab: "e" });
});

await test("Up and Down move the selection round the list, and Enter opens the selected tab", () => {
  const view = openList();
  view.key({ key: "up" }, cx);
  assert.equal(fake.textOf(selectedRow(view)).trim(), "BOX/S3 / box/f", "Up from the first row goes to the last");
  view.key({ key: "down" }, cx);
  view.key({ key: "down" }, cx);
  assert.equal(fake.textOf(selectedRow(view)).trim(), "S2 / e Fixing the coupon");
  view.key({ key: "enter" }, cx);
  assert.deepEqual(opened(), ["space.select s2", "tab.select e"]);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("Esc closes the popup and opens nothing", () => {
  const view = openList();
  view.key({ key: "escape" }, cx);
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.deepEqual(opened(), []);
});

await test("the tab is read again at the action: a moved tab opens in its new space, a closed one is refused", () => {
  const view = openList();
  const row = fake.findClick(root(view), "S1 / b");
  // While the list is open, tab b moves to s2 (same id here, so the old row's handler still names it), and tab a closes.
  const [s1, s2] = fake.app.spaces;
  s2.tabs.push(s1.tabs.find((t) => t.id === "b"));
  s1.tabs = s1.tabs.filter((t) => t.id !== "b");
  row(null, cx);
  assert.deepEqual(opened(), ["space.select s2", "tab.select b"]);
  fake.app.log = [];
  fake.app.closed = [];
  const stale = fake.findClick(root(view), "S1 / a");
  s1.tabs = s1.tabs.filter((t) => t.id !== "a");
  stale(null, cx);
  assert.deepEqual(opened(), [], "nothing is selected");
  assert.deepEqual(fake.app.closed, [], "the popup stays");
  assert.match(fake.app.toasts.at(-1).body, /closed/);
});

await test("the list follows the labels live, and keeps the selection while the row is listed", () => {
  const view = openList();
  view.key({ key: "down" }, cx);
  assert.equal(fake.textOf(selectedRow(view)).trim(), "S2 / e Fixing the coupon");
  fake.app.terminals = fake.app.terminals.map((t) => (t.address === "t2" ? term("t2") : t));
  assert.deepEqual(listed(view), ["S2 / e Fixing the coupon", "S1 / b", "S2 / d", "BOX/S3 / box/f"], "tab a is now done and leaves the list");
  assert.equal(fake.textOf(selectedRow(view)).trim(), "S2 / e Fixing the coupon");
  fake.app.terminals = fake.app.terminals.map((t) => (t.address === "t6" ? term("t6") : t));
  assert.equal(fake.textOf(selectedRow(view)).trim(), "S1 / b", "a row that leaves hands the selection to the first");
});

await test("with nothing marked the list says so, and Enter does nothing", () => {
  const w = world();
  w.terminals = w.terminals.map((t) => term(t.address, t.address === "t1" ? "done" : undefined));
  const view = openList(w);
  assert.equal(fake.textOf(root(view)).trim(), "No tab waits for you");
  view.key({ key: "enter" }, cx);
  view.key({ key: "down" }, cx);
  assert.deepEqual(opened(), []);
  assert.deepEqual(fake.app.closed, []);
});

await test("a press on the empty part of the popup closes it; a press on the list does not", () => {
  const view = openList();
  const node = root(view);
  let stopped = 0;
  node.kids[0].down.left(null, { stop_propagation: () => stopped++ });
  assert.equal(stopped, 1);
  node.down.left(null, cx);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("the popup records when it closed, by its own Esc or by Herdr, so the chip's press that closed it does not reopen it", () => {
  const view = openList();
  assert.equal(fake.app.shared.get(S.CLOSED_KEY), undefined);
  const before = Date.now();
  view.key({ key: "escape" }, cx);
  assert.ok(fake.app.shared.get(S.CLOSED_KEY) >= before);
  fake.app.shared.delete(S.CLOSED_KEY);
  view.close();
  assert.ok(fake.app.shared.get(S.CLOSED_KEY) >= before, "Herdr's own close call");
});

// ---- sleeping tabs: sleep-tab's shared list, read without its code ----

const SL = await import("../mods/sleep-tab/sleep.js");
const sleeper = (id, status, more = {}) => ({
  id, slept_at: Date.now() - 60000, space_id: "s2", space_name: "S2", tab_id: `gone-${id}`, tab_name: `zz ${id}`, title: `work ${id}`, ...(status && { tab_status: status }), ...more,
});
const sleepList = (...entries) => ({ v: 1, rev: 1, entries });

await test("sleeping tabs with wait or ready join the list after the open ones of their group, and the counts; done, waking, open and old entries do not", () => {
  const { spaces, panes, terminals } = world();
  const list = sleepList(
    sleeper("sleep0001", "ready"), sleeper("sleep0002", "wait", { space_id: "closed", space_name: "Old" }), sleeper("sleep0003", "done"),
    sleeper("sleep0004", "wait", { waking_at: Date.now() }), sleeper("sleep0005", "ready", { tab_id: "a" }), sleeper("sleep0006", null),
  );
  const rows = S.marked(spaces, panes, terminals, list);
  assert.deepEqual(rows.map((r) => `${r.space.name}/${r.tab.name}${r.sleeping ? " z" : ""}`),
    ["S1/a", "S2/e", "Old/zz sleep0002 z", "S1/b", "S2/d", "BOX/S3/box/f", "S2/zz sleep0001 z"]);
  assert.deepEqual(S.counts(spaces, panes, terminals, list), { wait: 3, ready: 4, done: 0 });
  assert.deepEqual(S.counts(spaces, panes, terminals, { entries: "x" }), S.counts(spaces, panes, terminals), "an unreadable list adds nothing");
  assert.deepEqual(S.marked(spaces, panes, terminals, null), S.marked(spaces, panes, terminals));
});

await test("a sleeping row is tagged and shows its title; Enter or a click wakes it through sleep-tab's own popup, then the list closes", () => {
  const w = world();
  const view = openList(w);
  fake.app.shared.set(S.SLEEP_KEY, sleepList(sleeper("sleep0001", "ready")));
  assert.ok(listed(view).includes("S2 / zz sleep0001 sleeping work sleep0001"), listed(view).join("|"));
  fake.findClick(root(view), "zz sleep0001")(null, cx);
  assert.deepEqual(fake.app.overlays, [{ ...SL.listSpec(null), props: { select: "sleep0001", wake: true } }]);
  assert.deepEqual(opened(), [], "the list itself selects no tab");
  assert.deepEqual(fake.app.closed, ["o1"]);
  const again = openList(world());
  fake.app.shared.set(S.SLEEP_KEY, sleepList(sleeper("sleep0001", "ready")));
  again.key({ key: "up" }, cx);
  again.key({ key: "enter" }, cx);
  assert.equal(fake.app.overlays.at(-1).props.select, "sleep0001");
});

await test("sleep-tab keeps the same states, tips and colours, and finds a tab's status as tab-status does", () => {
  assert.deepEqual(SL.STATUS_MARKS, S.VALUES.map(({ value, tip, color }) => ({ value, tip, color })));
  assert.equal(SL.STATUS_KEY, S.KEY);
  assert.equal(S.SLEEP_KEY, SL.KEY);
  const { spaces, panes, terminals } = world();
  for (const t of spaces.flatMap((s) => s.tabs)) {
    const own = panes.filter((p) => p.tab === t.id && p.terminal).map((p) => p.terminal);
    assert.equal(SL.statusOf(own, terminals), S.tabStatus(t.id, panes, terminals), t.id);
  }
});

// ---- the Claude Code hook extras/claude-code/tab-status-clear.sh, with a fake hc on PATH ----

const HOOK = fileURLToPath(new URL("../extras/claude-code/tab-status-clear.sh", import.meta.url));
const hookDir = mkdtempSync(join(tmpdir(), "tab-status-hook-"));
const CALLS = join(hookDir, "calls");
writeFileSync(join(hookDir, "hc"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${CALLS}'\necho "hc says hi"\nexit "\${FAKE_HC_EXIT:-0}"\n`, { mode: 0o755 });
const INPUT = JSON.stringify({ session_id: "s", hook_event_name: "UserPromptSubmit", prompt: "go on" });

// Runs the hook as Claude Code does, with the prompt's JSON on stdin; `path` null leaves hc off PATH.
function runHook(env, path = hookDir) {
  rmSync(CALLS, { force: true });
  const base = { PATH: path ? `${path}:/usr/bin:/bin` : "/usr/bin:/bin", HOME: hookDir };
  const t0 = performance.now();
  const r = spawnSync("/bin/sh", [HOOK], { input: INPUT, env: { ...base, ...env }, encoding: "utf8" });
  return { ...r, ms: performance.now() - t0 };
}
// The hc calls, once the detached call had time to land.
async function calls(wait = 1500) {
  for (const end = Date.now() + wait; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (existsSync(CALLS)) break;
  }
  return existsSync(CALLS) ? readFileSync(CALLS, "utf8").trim().split("\n") : [];
}

await test("the hook clears the label of its own terminal, silently, exit 0", async () => {
  const r = runHook({ HC_TERMINAL_ID: "t4t" });
  console.log(`  hook run time: ${r.ms.toFixed(0)} ms`);
  assert.equal(r.status, 0);
  assert.equal(r.stdout + r.stderr, "", "nothing reaches the prompt");
  assert.deepEqual(await calls(), ["label t4t tab-status="]);
});

await test("without HC_TERMINAL_ID or without hc the hook exits 0 and calls nothing", async () => {
  const outside = runHook({});
  assert.equal(outside.status, 0);
  assert.equal(outside.stdout + outside.stderr, "");
  assert.deepEqual(await calls(300), []);
  const noHc = runHook({ HC_TERMINAL_ID: "t4t" }, null);
  assert.equal(noHc.status, 0);
  assert.equal(noHc.stdout + noHc.stderr, "");
});

await test("a failing hc still leaves the hook silent with exit 0", async () => {
  const r = runHook({ HC_TERMINAL_ID: "t4t", FAKE_HC_EXIT: "1" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout + r.stderr, "");
  assert.deepEqual(await calls(), ["label t4t tab-status="]);
});

await test("the hook does not wait for hc", async () => {
  writeFileSync(join(hookDir, "hc"), `#!/bin/sh\nsleep 3\nprintf '%s\\n' "$*" >> '${CALLS}'\n`, { mode: 0o755 });
  const times = Array.from({ length: 5 }, () => runHook({ HC_TERMINAL_ID: "t4t" }).ms);
  console.log(`  hook run time with an hc that hangs 3 s: max ${Math.max(...times).toFixed(0)} ms`);
  assert.ok(Math.max(...times) < 1000, `${times}`);
});
rmSync(hookDir, { recursive: true, force: true });

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
