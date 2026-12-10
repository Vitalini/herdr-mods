// Test only: installed by test/live-tab-status.mjs as a 2 px window overlay next to copies of status.js, tab-status-menu.js, move-tab-menu.js and move.js. It does the one step named in DIR/probe-in.json, writes DIR/probe-out.json and closes itself.
import { View, div } from "gpui-kit";
import { props, closeOverlay, shared, setShared, checking, readTextFile, writeTextFile, spaces, panes, terminals } from "herdr";
import { KEY, tabStatus, marked, counts } from "./status.js";
import { MOD, statusRows } from "./tab-status-menu.js";
import { SIDES } from "./move-tab-menu.js";

const DIR = null;
const PREFIX = "zz-tab-status-test";
const STACK = "reopen-tab.stack";
const stackKey = (e) => `${e.closed_at}|${e.space_name}|${e.tab_name}`;
const ours = () => spaces().filter((s) => String(s.name).startsWith(PREFIX));

// What the chip, the list and the menu read, for this run's spaces, and the label of every terminal.
function read(tabs) {
  const status = Object.fromEntries(tabs.map((t) => [t, tabStatus(t, panes(), terminals())]));
  const menu = Object.fromEntries(tabs.map((t) => [t, statusRows(t).map((r) => `${r.current ? "* " : ""}${r.label}`)]));
  return {
    status,
    menu,
    counts: counts(ours(), panes(), terminals()),
    total: counts(spaces(), panes(), terminals()),
    rows: marked(ours(), panes(), terminals()).map((r) => ({ tab: r.tab.id, status: r.status })),
    labels: Object.fromEntries(terminals().map((t) => [t.address, t.labels?.[KEY] ?? null])),
  };
}

async function step(p, cx) {
  if (p.mode === "read") return read(p.tabs ?? []);
  if (p.mode === "pick") {
    // The pick of the menu's side list, as a click on its row runs it; then wait for the label event.
    if (!ours().some((s) => s.tabs.some((t) => t.id === p.tab))) return { error: `tab ${p.tab} is not in a ${PREFIX} space` };
    SIDES[MOD].pick({ tab: p.tab, value: p.value });
    const want = p.value ?? null;
    for (let i = 0; i < 30 && tabStatus(p.tab, panes(), terminals()) !== want; i++) await cx.sleep(100);
    return { status: tabStatus(p.tab, panes(), terminals()) };
  }
  if (p.mode !== "restore") return { error: `unknown mode ${p.mode}` };
  // The stack as before the run plus the person's later closes.
  const stack = shared(STACK) ?? [];
  if (!Array.isArray(p.stack) || !Array.isArray(stack)) return { stack: null };
  const had = new Set(p.stack.map(stackKey));
  const restored = [...p.stack, ...stack.filter((e) => !had.has(stackKey(e)) && !String(e?.space_name).startsWith(PREFIX))].slice(-20);
  setShared(STACK, restored);
  return { stack: restored.length };
}

export default class TabStatusProbe extends View {
  init(_p, cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let out;
      try {
        out = await step(JSON.parse((await readTextFile(`${DIR}/probe-in.json`)) ?? "{}"), cx);
      } catch (e) {
        out = { error: String(e?.message ?? e) };
      }
      // Closing the overlay cancels its pending calls, so it closes after the write.
      try {
        await writeTextFile(`${DIR}/probe-out.json`, JSON.stringify(out), null);
      } finally {
        closeOverlay(props()?.overlay);
      }
    });
  }
  render() { return div(); }
}
