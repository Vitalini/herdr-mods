// Offline tests of the tab-status mod (`node test/tab-status.mjs`): the rules that read the `tab-status` label and the call that writes it, on a fake app.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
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

await test("setting a tab's status labels every terminal of the tab, remote addresses as they are", async () => {
  const w = world();
  fake.reset(w);
  assert.deepEqual(await S.setTabStatus("a", "ready"), []);
  assert.deepEqual(fake.app.hc, [["label", "t1", "tab-status=ready"], ["label", "t2", "tab-status=ready"]]);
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

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
