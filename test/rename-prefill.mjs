// Offline tests of the rename-prefill mod (`node test/rename-prefill.mjs`): the rules alone, then the popup on a fake app.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    return next(specifier, context);
  },
});
const R = await import("../mods/rename-prefill/rename.js");
const { default: RenamePrefill } = await import("../mods/rename-prefill/main.js");

let passed = 0;
let skipped = 0;
const failures = [];
async function test(name, fn) {
  try {
    if ((await fn()) === "skip") skipped++;
    else passed++;
  } catch (err) {
    failures.push(name);
    console.log(`FAIL ${name}\n  ${String(err?.stack ?? err).split("\n").slice(0, 6).join("\n  ")}`);
  }
}

const claude = { name: "Claude Code", key: "claude", agent: true };
const zsh = { name: "zsh", key: "zsh" };
const pane = (tab, program, title = "", terminal = `term-${tab}`) => ({ pane: `p-${tab}`, tab, terminal, title, program });
const unnamed = (id, index = 1) => ({ id, name: String(index), named: false });
const named = (id, name) => ({ id, name, named: true });

// ---- visibleTabName: the tab bar's label ----

await test("a named plain tab shows its name; an unnamed one its program, or Terminal with none", () => {
  assert.equal(R.visibleTabName(named("t1", "build"), [pane("t1", zsh)]), "build");
  assert.equal(R.visibleTabName(unnamed("t1"), [pane("t1", zsh)]), "zsh");
  assert.equal(R.visibleTabName(unnamed("t1"), [pane("t1", null)]), "Terminal");
  assert.equal(R.visibleTabName(unnamed("t1"), []), "Terminal");
});

await test("an unnamed agent tab shows its telling title, with the status glyph and [ ! ] gone", () => {
  assert.equal(R.visibleTabName(unnamed("t1"), [pane("t1", claude, "✳ Fix the login bug")]), "Fix the login bug");
  assert.equal(R.visibleTabName(unnamed("t1"), [pane("t1", claude, "⠂ [ ! ] Fix it")]), "Fix it");
});

await test("an agent title that is a path, has @, is the terminal id or the program shows the program", () => {
  for (const title of ["✳ ~/work/app", "/tmp/x", "me@host: ~", "term-t1", "Claude Code", "claude"]) {
    assert.equal(R.visibleTabName(unnamed("t1"), [pane("t1", claude, title)]), "Claude Code", title);
  }
});

await test("a tab named after its program follows the agent title; a name the person gave stays", () => {
  assert.equal(R.visibleTabName(named("t1", "Claude Code"), [pane("t1", claude, "✳ Review PR")]), "Review PR");
  assert.equal(R.visibleTabName(named("t1", "mine"), [pane("t1", claude, "✳ Review PR")]), "mine");
});

await test("the lead pane is the first agent pane, else the first pane", () => {
  const panes = [pane("t1", zsh), { ...pane("t1", claude, "✳ Agent work"), pane: "p2" }];
  assert.equal(R.visibleTabName(unnamed("t1"), panes), "Agent work");
});

// The copy must stay the tab bar's code: compared with the installed Herdr's sheet-tabs, comments and spacing aside.
await test("the copied label code equals the installed sheet-tabs/main.js", () => {
  const shipped = join(process.env.HERDR_APP_HOME ?? join(homedir(), ".config/herdr-app"), "mods/sheet-tabs/main.js");
  if (!existsSync(shipped)) return "skip";
  const pick = (text) => {
    const clean = text.match(/^const clean = .*$/m)?.[0];
    const label = text.match(/^function label\(tab, lead\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(clean && label, "clean and label found");
    return (clean + label).replace(/^\s*\/\/.*$/gm, "").replace(/\s+/g, " ");
  };
  const text = readFileSync(shipped, "utf8");
  assert.equal(pick(readFileSync(new URL("../mods/rename-prefill/rename.js", import.meta.url), "utf8")), pick(text));
  // visibleTabName's lead pane: the tab bar's own lookup.
  assert.ok(text.replace(/\s+/g, " ").includes("allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id)"), "lead pane lookup");
});

// ---- decide: what Enter does ----

const tabTarget = (item) => ({ kind: "tab", id: item.id, item });

await test("Enter: unchanged does nothing, named or not; a new text renames, tidied to one line", () => {
  assert.deepEqual(R.decide(tabTarget(unnamed("t1")), "Fix it", "  Fix it "), { action: "none" });
  assert.deepEqual(R.decide(tabTarget(named("t1", "x")), "x", "x"), { action: "none" });
  assert.deepEqual(R.decide(tabTarget(unnamed("t1")), "Fix it", "a\nb   c "), { action: "rename", name: "a b c" });
});

await test("Enter on an empty text clears a named item and leaves an unnamed one alone", () => {
  assert.deepEqual(R.decide(tabTarget(named("t1", "x")), "x", "   "), { action: "clear", name: "" });
  assert.deepEqual(R.decide(tabTarget(unnamed("t1")), "zsh", ""), { action: "none" });
});

await test("over 100 characters stays open; 100 emoji are 100; a gone target says so", () => {
  assert.equal(R.decide(tabTarget(unnamed("t1")), "", "x".repeat(101)).action, "too-long");
  assert.equal(R.decide(tabTarget(unnamed("t1")), "", "🙂".repeat(100)).action, "rename");
  assert.deepEqual(R.decide(null, "x", "y"), { action: "gone" });
  const long = "x".repeat(120);
  assert.deepEqual(R.decide(tabTarget(unnamed("t1")), long, long), { action: "none" }, "a long shown name closes unchanged");
});

await test("findTarget finds a tab in any space and a space by id; null for a gone one", () => {
  const spaces = [{ id: "s1", name: "A", tabs: [unnamed("t1")] }, { id: "s2", name: "B", tabs: [named("t2", "two")] }];
  assert.equal(R.findTarget("tab", "t2", spaces).item.name, "two");
  assert.equal(R.findTarget("space", "s2", spaces).item.name, "B");
  assert.equal(R.findTarget("tab", "t9", spaces), null);
  assert.equal(R.findTarget("tab", undefined, spaces), null);
});

// ---- the popup on a fake app ----

function world() {
  return {
    spaces: [
      { id: "s1", name: "herdr-mods", named: false, tabs: [unnamed("t1", 1), named("t2", "build 🚀")] },
      { id: "s2", name: "Work", named: true, tabs: [unnamed("t3", 1)] },
    ],
    panes: [pane("t1", claude, "✳ Fix the login bug"), pane("t2", zsh), pane("t3", zsh)],
  };
}

function open(props, { focused = { space: "s1", tab: "t1" }, selectOnFocus = false } = {}) {
  fake.reset({ ...world(), focused, props });
  fake.app.selectOnFocus = selectOnFocus;
  const timers = [];
  const cx = {
    focus_handle: () => ({ focus() {} }),
    timer: { after: (ms, fn) => timers.push({ ms, fn }) },
    notify() {},
    stop_propagation() {},
  };
  const view = new RenamePrefill();
  view.init(props, cx);
  const flush = () => timers.splice(0).sort((a, b) => a.ms - b.ms).forEach((t) => t.fn(cx));
  const type = (text) => { view.input.text = text; view.input.handlers.change({}, cx); };
  return { view, cx, timers, flush, type, enter: () => view.input.handlers.submit({}, cx) };
}
const runs = () => fake.app.log.filter((l) => l[0] === "run");

await test("open on an unnamed agent tab: the input holds its title, caret at the end, nothing selected, also after the refocus", () => {
  const p = open({ kind: "tab", id: "t1", overlay: "o1" }, { selectOnFocus: true });
  const n = "Fix the login bug".length;
  assert.equal(p.view.input.value(), "Fix the login bug");
  assert.deepEqual(p.view.input.selected_range(), { start: n, end: n });
  assert.deepEqual(p.timers.map((t) => t.ms), [600]);
  p.flush();
  assert.ok(p.view.input.focused >= 2, "focused again after 600 ms");
  assert.deepEqual(p.view.input.selected_range(), { start: n, end: n });
});

await test("a caret the person moved before the refocus stays; an emoji counts in UTF-16 units", () => {
  const p = open({ kind: "tab", id: "t2", overlay: "o1" });
  const n = "build 🚀".length;
  assert.equal(n, 8);
  assert.deepEqual(p.view.input.selected_range(), { start: n, end: n });
  p.view.input.set_selected_range({ start: 2, end: 2 });
  p.flush();
  assert.deepEqual(p.view.input.selected_range(), { start: 2, end: 2 });
});

await test("the key (no props) renames the focused tab; with no focused tab a toast and the popup closes", () => {
  const p = open({ overlay: "o1" }, { focused: { space: "s2", tab: "t3" } });
  assert.equal(p.view.input.value(), "zsh");
  p.type("logs");
  p.enter();
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.deepEqual(runs(), [["run", "tab.rename", { id: "t3", name: "logs" }]]);

  const none = open({ overlay: "o2" }, { focused: null });
  assert.equal(none.view.ready, false);
  assert.deepEqual(fake.app.closed, ["o2"]);
  assert.equal(fake.app.toasts[0].body, "No tab to rename.");
});

await test("Enter unchanged closes and runs nothing, for an unnamed and a named tab", () => {
  for (const id of ["t1", "t2"]) {
    const p = open({ kind: "tab", id, overlay: "o1" });
    p.enter();
    assert.deepEqual(fake.app.closed, ["o1"], id);
    assert.deepEqual(runs(), [], id);
  }
});

await test("a changed name closes the popup and runs tab.rename", () => {
  const p = open({ kind: "tab", id: "t1", overlay: "o1" });
  p.type("Login fix");
  p.enter();
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.deepEqual(runs(), [["run", "tab.rename", { id: "t1", name: "Login fix" }]]);
});

await test("an empty text clears a named tab and does nothing on an unnamed one", () => {
  const named_ = open({ kind: "tab", id: "t2", overlay: "o1" });
  named_.type("   ");
  named_.enter();
  assert.deepEqual(runs(), [["run", "tab.rename", { id: "t2", name: "" }]]);
  const plain = open({ kind: "tab", id: "t1", overlay: "o1" });
  plain.type("");
  plain.enter();
  assert.deepEqual(runs(), []);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("newlines and runs of spaces become one space; 101 characters keep the popup open with 101/100 and Save off", () => {
  const p = open({ kind: "tab", id: "t1", overlay: "o1" });
  p.type("a\nb   c ");
  p.enter();
  assert.deepEqual(runs(), [["run", "tab.rename", { id: "t1", name: "a b c" }]]);

  const long = open({ kind: "tab", id: "t1", overlay: "o1" });
  long.type("x".repeat(101));
  long.enter();
  assert.deepEqual([runs(), fake.app.closed], [[], []]);
  const tree = long.view.render().node;
  assert.match(fake.textOf(tree), /101\/100/);
  assert.equal(fake.findClick(tree, "Save"), undefined, "Save has no click");
  long.type("x".repeat(100));
  assert.doesNotMatch(fake.textOf(long.view.render().node), /\/100/);
});

await test("a tab closed while the popup is open: a toast, no command", () => {
  const p = open({ kind: "tab", id: "t1", overlay: "o1" });
  p.type("new");
  fake.app.spaces[0].tabs.shift();
  p.enter();
  assert.deepEqual(runs(), []);
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.equal(fake.app.toasts[0].body, "That tab is gone.");
});

await test("Esc and Cancel close and run nothing", () => {
  const p = open({ kind: "tab", id: "t1", overlay: "o1" });
  p.type("new");
  let stopped = false;
  p.view.key({ key: "escape" }, { stop_propagation: () => { stopped = true; } });
  assert.ok(stopped);
  fake.findClick(p.view.render().node, "Cancel")();
  assert.deepEqual(fake.app.closed, ["o1", "o1"]);
  assert.deepEqual(runs(), []);
});

await test("a space: the input holds its shown name; rename and clear run space.rename", () => {
  const p = open({ kind: "space", id: "s1", overlay: "o1" });
  assert.equal(p.view.input.value(), "herdr-mods");
  assert.match(fake.textOf(p.view.render().node), /Rename space/);
  p.type("Mods");
  p.enter();
  assert.deepEqual(runs(), [["run", "space.rename", { id: "s1", name: "Mods" }]]);
  const named_ = open({ kind: "space", id: "s2", overlay: "o1" });
  named_.type("");
  named_.enter();
  assert.deepEqual(runs(), [["run", "space.rename", { id: "s2", name: "" }]]);
});

await test("the report prop (live test only) shares value and caret 900 ms after open; without it nothing is shared", () => {
  const p = open({ kind: "tab", id: "t1", overlay: "o1", report: "zz-rename-test.report" });
  assert.deepEqual(p.timers.map((t) => t.ms), [600, 900]);
  p.flush();
  const n = "Fix the login bug".length;
  assert.deepEqual(fake.app.shared.get("zz-rename-test.report"), { value: "Fix the login bug", range: { start: n, end: n } });
  const q = open({ kind: "tab", id: "t1", overlay: "o1" });
  q.flush();
  assert.equal(fake.app.shared.size, 0);
});

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests, ${skipped} skipped`);
process.exitCode = failures.length ? 1 : 0;
