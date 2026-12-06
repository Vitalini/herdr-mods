// Test only: installed by test/live-sleep.mjs (and for the demo of docs/sleep-tab.md) as a 2 px window overlay, it does the one step named in DIR/probe-in.json and writes DIR/probe-out.json.
import { View, div } from "gpui-kit";
import { props, closeOverlay, openOverlay, shared, setShared, checking, readTextFile, writeTextFile, panes, terminals } from "herdr";
import { KEY, sleepSpec, listSpec, readList, without } from "./sleep.js";
import { snapshot } from "./store.js";

const DIR = null;
const PREFIX = "zz-sleep-test";
const STACK = "reopen-tab.stack";
const stackKey = (e) => `${e.closed_at}|${e.space_name}|${e.tab_name}`;
const ours = (e) => String(e?.space_name).startsWith(PREFIX);

function step(p) {
  if (p.mode === "sleep") {
    const own = panes().filter((x) => x.tab === p.tab);
    openOverlay(sleepSpec(p.tab));
    return { panes: own, terminals: terminals().filter((t) => own.some((x) => x.terminal === t.address)) };
  }
  if (p.mode === "list") {
    const spec = listSpec(p.space);
    openOverlay({ ...spec, ...(p.at && { at: p.at }), props: { ...spec.props, select: p.select, ...(p.wake && { wake: true }), ...(p.remove && { remove: true }) } });
    return { opened: true };
  }
  if (p.mode === "menu") {
    openOverlay({ mod: "menu-move-tab", kind: "popup", frame: "none", width: 404, ...(p.at && { at: p.at }), props: { tab: "tab", target: { id: p.tab, space: p.space } } });
    return { opened: true };
  }
  if (p.mode === "seed") {
    setShared(KEY, p.list);
    return { seeded: p.list.entries.length };
  }
  if (p.mode !== "restore") return { error: `unknown mode ${p.mode}` };
  // The stack as before the run plus the person's later closes; from the sleeping list only the run's entries go.
  const out = {};
  const stack = shared(STACK) ?? [];
  if (Array.isArray(p.stack) && Array.isArray(stack)) {
    const had = new Set(p.stack.map(stackKey));
    const restored = [...p.stack, ...stack.filter((e) => !had.has(stackKey(e)) && !ours(e))].slice(-20);
    setShared(STACK, restored);
    out.stack = restored.length;
  }
  const value = shared(KEY);
  const list = readList(value).list;
  const drop = value != null && list ? list.entries.filter(ours).map((e) => e.id) : [];
  if (drop.length) {
    const next = without(list, drop);
    setShared(KEY, next);
    snapshot(next);
  }
  out.dropped = drop;
  return out;
}

export default class SleepProbe extends View {
  init(_p, cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let out;
      try {
        const p = JSON.parse((await readTextFile(`${DIR}/probe-in.json`)) ?? "{}");
        await cx.sleep(0);
        out = step(p);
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
