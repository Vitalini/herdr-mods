// Test only: test/live.mjs installs this as `zz-move-test-stack` with BEFORE and SINCE filled in, and opening it puts back the reopen-tab stack of the run's start plus tabs closed since outside zz-move-test spaces.
import { View, div } from "gpui-kit";
import { props, closeOverlay, shared, setShared, checking } from "herdr";

const BEFORE = null;
const SINCE = Infinity;

export default class StackProbe extends View {
  init() {
    if (checking()) return;
    closeOverlay(props()?.overlay);
    const stack = shared("reopen-tab.stack");
    if (!Array.isArray(BEFORE) || !Array.isArray(stack)) return;
    const others = stack.filter((e) => e.closed_at >= SINCE && !String(e.space_name).startsWith("zz-move-test"));
    setShared("reopen-tab.stack", [...BEFORE, ...others].slice(-20));
  }
  render() { return div(); }
}
