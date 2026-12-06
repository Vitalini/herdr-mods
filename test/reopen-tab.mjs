// Offline tests of the reopen-tab tracker against the fake "herdr" module and a fake clock: `node test/reopen-tab.mjs`.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "herdr"].includes(specifier)) return { url: FAKE, shortCircuit: true };
    return next(specifier, context);
  },
});
const { default: ReopenTab } = await import("../mods/reopen-tab/main.js");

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

const clock = { now: 1000 };
Date.now = () => clock.now;
const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// The host on a fake app where Alpha holds tabs "one" and "two", Beta holds "three", tab tN has terminal termN in /w/N, and `look()` is a redraw.
function host() {
  fake.reset({
    spaces: [
      { id: "s1", name: "Alpha", named: true, machine: null, tabs: [{ id: "t1", name: "one", named: true }, { id: "t2", name: "two", named: true }] },
      { id: "s2", name: "Beta", named: true, machine: null, tabs: [{ id: "t3", name: "three", named: true }] },
    ],
    panes: ["1", "2", "3"].map((n) => ({ pane: `p${n}`, tab: `t${n}`, terminal: `term${n}`, cwd: `/w/${n}` })),
    props: { role: "host", overlay: "o1" },
  });
  // Changes a test schedules with `later` happen when a wait of the view passes their time.
  const due = [];
  const cx = {
    spawn: (fn) => { fn(cx); },
    timer: { every() {} },
    sleep: async (ms = 0) => {
      clock.now += ms;
      for (const e of due.filter((d) => d.at <= clock.now)) {
        due.splice(due.indexOf(e), 1);
        e.fn();
      }
    },
  };
  const view = new ReopenTab();
  view.init({}, cx);
  const look = () => view.render(cx);
  look();
  return {
    view,
    look,
    later(ms, fn) { due.push({ at: clock.now + ms, fn }); },
    // The tab goes; its terminal keeps running without a pane (terminal.park).
    park(n) {
      for (const s of fake.app.spaces) s.tabs = s.tabs.filter((t) => t.id !== `t${n}`);
      fake.app.panes = fake.app.panes.filter((p) => p.terminal !== `term${n}`);
    },
    // The tab and its terminal go (tab.close).
    close(n) {
      this.park(n);
      fake.app.terminals = fake.app.terminals.filter((t) => t.address !== `term${n}`);
    },
    // The running terminal gets a pane again, in a new last tab of Beta (terminal.keep).
    keep(n) {
      fake.app.spaces[1].tabs.push({ id: `t${n}0`, name: `term${n}`, named: true });
      fake.app.panes.push({ pane: `p${n}0`, tab: `t${n}0`, terminal: `term${n}`, cwd: `/w/${n}` });
    },
    names: () => (fake.app.shared.get("reopen-tab.stack") ?? []).map((e) => e.tab_name),
  };
}

await test("a moved tab (park, then keep in another space) is not recorded", () => {
  const h = host();
  h.park(1);
  h.look();
  clock.now += 300;
  h.keep(1);
  h.look();
  clock.now += 5000;
  h.look();
  assert.deepEqual(h.names(), []);
});

await test("a closed tab whose terminal has ended is recorded at once, with its folder", () => {
  const h = host();
  h.close(2);
  h.look();
  assert.deepEqual(h.names(), ["two"]);
  assert.equal(fake.app.shared.get("reopen-tab.stack")[0].folder, "/w/2");
});

await test("a closed tab whose terminal is still ending is recorded within 2 s", () => {
  const h = host();
  h.park(2);
  h.look();
  clock.now += 1000;
  h.look();
  clock.now += 1000;
  h.look();
  assert.deepEqual(h.names(), ["two"]);
});

await test("a tab closed while another one is being moved is recorded; the moved one is not", () => {
  const h = host();
  h.park(1);
  h.close(2);
  h.look();
  assert.deepEqual(h.names(), ["two"]);
  h.keep(1);
  h.look();
  clock.now += 5000;
  h.look();
  assert.deepEqual(h.names(), ["two"]);
});

// The stack holds one older entry "old"; tab.new and space.new calls are recorded in `made`.
function withOld() {
  fake.app.shared.set("reopen-tab.stack", [{ closed_at: 1, space_id: "s2", space_name: "Beta", space_named: true, tab_name: "old", tab_named: true, folder: "/w/old", resume_argv: null, panes_total: 1 }]);
  const made = [];
  fake.app.exec = async (cmd, args) => {
    if (cmd === "herdr-app") made.push(args);
    return { code: cmd === "/bin/sh" ? 1 : 0, stdout: "{}", stderr: "" };
  };
  return made;
}
const namesMade = (made) => made.map((a) => a[a.indexOf(a.includes("--tab") ? "--tab" : "--name") + 1]);

await test("a reopen right after a close reopens that tab, also while its terminal is still ending", async () => {
  const h = host();
  const made = withOld();
  h.park(2);
  h.later(2000, () => h.close(2));
  fake.app.command("reopen");
  await settled();
  assert.deepEqual(namesMade(made), ["two"]);
  assert.deepEqual(h.names(), ["old"]);
});

await test("a move slower than the wait is recorded, then taken off the stack when its terminal shows up in a tab", () => {
  const h = host();
  fake.app.shared.set("reopen-tab.stack", [{ closed_at: 1, space_id: "s2", space_name: "Beta", space_named: true, tab_name: "old", tab_named: true, folder: "/w/old", resume_argv: null, panes_total: 1 }]);
  h.park(1);
  h.look();
  clock.now += 2000;
  h.look();
  assert.deepEqual(h.names(), ["old", "one"]);
  clock.now += 10000;
  h.keep(1);
  h.look();
  assert.deepEqual(h.names(), ["old"]);
});

await test("a reopen during a slow move waits for it and reopens the tab closed before", async () => {
  const h = host();
  const made = withOld();
  h.park(1);
  h.look();
  clock.now += 2000;
  h.look();
  h.later(1000, () => h.keep(1));
  fake.app.command("reopen");
  await settled();
  assert.deepEqual(namesMade(made), ["old"]);
  assert.deepEqual(h.names(), []);
});

await test("a reopen does not wait for ever while the layout is not ready", async () => {
  const h = host();
  const made = withOld();
  h.park(2);
  h.look();
  fake.app.spaces = [];
  fake.app.command("reopen");
  await settled();
  assert.deepEqual(namesMade(made), ["old"]);
});

// sleep-tab writes its entry in the same turn as it closes the tab.
const asleep = (tab, session = null) => fake.app.shared.set("sleep-tab.tabs", { v: 1, rev: 1, entries: [{ id: "sleep0001", tab_id: tab, session }] });

await test("a tab put to sleep is not recorded, whether its terminal ends at once or after the move wait", () => {
  const h = host();
  asleep("t2");
  h.close(2);
  h.look();
  assert.deepEqual(h.names(), []);
  asleep("t1");
  h.park(1);
  h.look();
  clock.now += 2000;
  h.close(1);
  h.look();
  assert.deepEqual(h.names(), []);
});

await test("a tab put to sleep and woken before the tracker looked is not recorded: its session runs in the woken tab", () => {
  const h = host();
  const id = "44444444-2222-4333-8444-555555555555";
  const other = "55555555-2222-4333-8444-555555555555";
  h.view.resume.set("term2", { argv: ["claude", "--resume", id], cwd: "/w/2" });
  h.close(2);
  fake.app.terminals.push({ address: "term9", state: "live", argv: ["/bin/zsh", "-lic", '"$@"; exec "$0" -li', "/bin/zsh", "/bin/sh", "-c", "wake", "sleep-tab-wake", "/c", "/t", "claude", "--resume", id] });
  h.look();
  assert.deepEqual(h.names(), []);
  // A closed tab whose session runs nowhere else is recorded, also while its own terminal, which names that session, is ending.
  h.view.resume.set("term1", { argv: ["claude", "--resume", other], cwd: "/w/1" });
  fake.app.terminals.find((x) => x.address === "term1").foreground = { argv: ["claude", "--resume", other] };
  h.park(1);
  h.look();
  clock.now += 2000;
  h.look();
  assert.deepEqual(h.names(), ["one"]);
});

await test("a closed tab is recorded when the same session also runs in a tab that sleep-tab did not wake", () => {
  const h = host();
  const id = "66666666-2222-4333-8444-555555555555";
  h.view.resume.set("term2", { argv: ["claude", "--resume", id], cwd: "/w/2" });
  fake.app.terminals.push({ address: "term9", state: "live", argv: ["/bin/zsh", "-lic", '"$@"; exec "$0" -li', "/bin/zsh", "claude", "--resume", id],
    foreground: { argv: ["claude", "--resume", id] } });
  h.close(2);
  h.look();
  assert.deepEqual(h.names(), ["two"]);
});

await test("a reopen skips a closed tab whose session is asleep and reopens the one before it", async () => {
  const h = host();
  const made = withOld();
  const id = "33333333-2222-4333-8444-555555555555";
  fake.app.shared.set("reopen-tab.stack", [...fake.app.shared.get("reopen-tab.stack"),
    { closed_at: 2, space_id: "s2", space_name: "Beta", space_named: true, tab_name: "slept", tab_named: true, folder: "/w/s", resume_argv: ["claude", "--resume", id], panes_total: 1 }]);
  asleep("t9", id);
  fake.app.command("reopen");
  await settled();
  assert.deepEqual(namesMade(made), ["old"]);
  assert.deepEqual(h.names(), []);
});

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
