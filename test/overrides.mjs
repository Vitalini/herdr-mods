// Offline tests of the right-click layer: `node test/overrides.mjs`.
// Part 1 checks the menu rows helper and the popup's props mode against a fake app.
// Part 2 (next) runs overrides/apply.mjs in temporary Herdr homes.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { menuEntries } from "../mods/move-tab/move.js";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;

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

await test("rows for the other spaces, in space order", () => {
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Beta", []), space("s3", "Gamma", [])];
  assert.deepEqual(menuEntries(spaces, "t1"), [
    { label: "Move to «Beta»", args: { tab: "t1", to: "s2" } },
    { label: "Move to «Gamma»", args: { tab: "t1", to: "s3" } },
  ]);
});

await test("a space on another machine is not listed", () => {
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Remote", [], "m2"), space("s3", "Gamma", [])];
  assert.deepEqual(menuEntries(spaces, "t1").map((e) => e.args.to), ["s3"]);
});

await test("more targets than the cap give one picker row", () => {
  const others = Array.from({ length: 7 }, (_, i) => space(`o${i}`, `Other ${i}`, []));
  assert.deepEqual(menuEntries([space("s1", "Alpha", [tab("t1")]), ...others], "t1"), [
    { label: "Move to space…", args: { tab: "t1" } },
  ]);
});

await test("only one space gives no rows", () => {
  assert.deepEqual(menuEntries([space("s1", "Alpha", [tab("t1"), tab("t2")])], "t2"), []);
});

await test("a long space name is cut to a 22-character label", () => {
  const long = "x".repeat(40);
  const [row] = menuEntries([space("s1", "Alpha", [tab("t1")]), space("s2", long, [])], "t1");
  assert.equal(row.label.length, 22);
  assert.equal(row.label, `Move to «${"x".repeat(11)}…»`);
});

await test("a split tab still gets rows (the popup refuses it)", () => {
  // menuEntries does not look at panes: two panes in t1 change nothing.
  const spaces = [space("s1", "Alpha", [tab("t1")]), space("s2", "Beta", [])];
  assert.equal(menuEntries(spaces, "t1").length, 1);
});

// ---- the popup, opened with props ----

registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    // The build copies move.js next to the menu adapter; in the repo it lives in the mod.
    if (specifier === "./move.js" && context.parentURL?.endsWith("/overrides/move-tab-menu.js")) {
      return { url: new URL("../mods/move-tab/move.js", import.meta.url).href, shortCircuit: true };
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

// Where a terminal's tab is now: [space name, tab index, tab].
function placeOf(terminal) {
  const pane = fake.app.panes.find((p) => p.terminal === terminal);
  for (const s of fake.app.spaces) {
    const i = s.tabs.findIndex((t) => t.id === pane?.tab);
    if (i >= 0) return [s.name, i, s.tabs[i]];
  }
  return null;
}

await test("popup with a tab and a target moves that tab at once and closes", async () => {
  const { text } = await open({ tab: "t2", to: "s2", overlay: "o1" });
  const [where, i, t] = placeOf("term2");
  assert.equal(where, "Beta");
  assert.equal(i, 2, "lands last");
  assert.equal(t.name, "two");
  assert.deepEqual(fake.app.closed, ["o1"]);
  assert.equal(fake.app.toasts.length, 0);
  assert.ok(text().includes("Moving to «Beta»"));
});

await test("popup refuses a split tab with a toast and closes", async () => {
  await open({ tab: "t4", to: "s1", overlay: "o1" });
  assert.deepEqual(fake.app.sent, []);
  assert.match(fake.app.toasts[0]?.body ?? "", /one terminal pane/);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup asks before moving a space's last tab; Esc cancels", async () => {
  const { view, cx, text } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  assert.deepEqual(fake.app.sent, []);
  assert.ok(text().includes("«Gamma» has no other tab and will close."));
  assert.ok(text().includes("Move and close «Gamma»"));
  assert.ok(text().includes("Cancel"));
  view.key({ key: "escape" }, cx);
  assert.deepEqual(fake.app.sent, []);
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup moves the last tab after Enter", async () => {
  const { view, cx, settle } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  view.key({ key: "enter" }, cx);
  await settle();
  assert.equal(placeOf("term5")[0], "Alpha");
  assert.ok(!fake.app.spaces.some((s) => s.name === "Gamma"), "the source space closed");
  assert.deepEqual(fake.app.closed, ["o1"]);
});

await test("popup moves the last tab after a click on the confirm row", async () => {
  const { view, cx, settle } = await open({ tab: "t5", to: "s1", overlay: "o1" });
  fake.findClick(view.render(cx).node, "Move and close")(null, cx);
  await settle();
  assert.equal(placeOf("term5")[0], "Alpha");
});

await test("popup with only a tab is the picker for that tab, not the focused one", async () => {
  const { view, text } = await open({ tab: "t2", overlay: "o1" });
  assert.equal(view.src.tab, "t2");
  assert.deepEqual(fake.app.sent, []);
  assert.ok(text().includes("Move «two» from «Alpha» to…"));
  assert.deepEqual(view.targets().map((s) => s.name), ["Beta", "Gamma"]);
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

// ---- the menu adapter ----

const menu = await import("../overrides/move-tab-menu.js");

await test("menu adapter gives move-tab items for the right-clicked tab and opens the popup", () => {
  fake.reset({ ...world(), focused: { space: "s1", tab: "t1" } });
  const items = menu.moveItems({ id: "t2", space: "s1" });
  assert.deepEqual(items, [
    ["Move to «Beta»", "move-tab", { tab: "t2", to: "s2" }],
    ["Move to «Gamma»", "move-tab", { tab: "t2", to: "s3" }],
  ]);
  menu.openMove(items[1][2]);
  assert.equal(fake.app.overlays[0].mod, "move-tab");
  assert.deepEqual(fake.app.overlays[0].props, { tab: "t2", to: "s3" });
  assert.equal(fake.app.toasts.length, 0, "an unbuilt adapter never warns");
});

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
