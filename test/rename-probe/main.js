// Test only: installed by test/live-rename.mjs as a 2 px window overlay, it does the one step named in DIR/probe-in.json and writes DIR/probe-out.json.
import { View, div } from "gpui-kit";
import { props, closeOverlay, openOverlay, shared, setShared, checking, readTextFile, writeTextFile, spaces, panes } from "herdr";
import { findTarget, prefillOf } from "./rename.js";

const DIR = null;
const PREFIX = "zz-rename-test";
const STACK = "reopen-tab.stack";
const REPORT = `${PREFIX}.report`;
const stackKey = (e) => `${e.closed_at}|${e.space_name}|${e.tab_name}`;

function step(p) {
  if (p.mode === "open") {
    // What the popup should show, worked out the way it does, then the popup itself, reporting its input to REPORT.
    setShared(REPORT, null);
    const target = findTarget(p.kind, p.id, spaces());
    openOverlay({ mod: "rename-prefill", kind: "popup", width: 380, height: 200, props: { kind: p.kind, id: p.id, report: REPORT } });
    return { expected: target && prefillOf(target, panes()) };
  }
  if (p.mode === "read") return { report: shared(REPORT) ?? null };
  if (p.mode !== "restore") return { error: `unknown mode ${p.mode}` };
  // The stack as before the run plus the person's later closes; the report key goes.
  setShared(REPORT, null);
  const stack = shared(STACK) ?? [];
  if (!Array.isArray(p.stack) || !Array.isArray(stack)) return { stack: null };
  const had = new Set(p.stack.map(stackKey));
  const restored = [...p.stack, ...stack.filter((e) => !had.has(stackKey(e)) && !String(e?.space_name).startsWith(PREFIX))].slice(-20);
  setShared(STACK, restored);
  return { stack: restored.length };
}

export default class RenameProbe extends View {
  init(_p, cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let out;
      try {
        out = step(JSON.parse((await readTextFile(`${DIR}/probe-in.json`)) ?? "{}"));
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
