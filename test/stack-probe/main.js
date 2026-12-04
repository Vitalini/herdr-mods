// Test only: test/live.mjs installs this with BEFORE filled in; opening it puts that reopen-tab stack back, keeps entries added since outside zz-move-test spaces, and writes what it set to done.json.
import { View, div } from "gpui-kit";
import { props, closeOverlay, shared, setShared, checking, appHome, writeTextFile } from "herdr";

const BEFORE = null;
const key = (e) => `${e.closed_at}|${e.space_name}|${e.tab_name}`;

export default class StackProbe extends View {
  init(_p, cx) {
    if (checking()) return;
    const overlay = props()?.overlay;
    const stack = shared("reopen-tab.stack") ?? [];
    if (!Array.isArray(BEFORE) || !Array.isArray(stack)) return closeOverlay(overlay);
    const had = new Set(BEFORE.map(key));
    const added = stack.filter((e) => !had.has(key(e)) && !String(e?.space_name).startsWith("zz-move-test"));
    const restored = [...BEFORE, ...added].slice(-20);
    setShared("reopen-tab.stack", restored);
    // Closing the popup cancels its pending calls, so it closes after the write.
    cx.spawn(async () => {
      try {
        await writeTextFile(`${appHome()}/mods/zz-move-test-stack/done.json`, JSON.stringify(restored), null);
      } finally {
        closeOverlay(overlay);
      }
    });
  }
  render() { return div(); }
}
