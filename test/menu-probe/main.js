// Test only: test/live.mjs installs this as the mod `zz-move-test-menu`, next to copies of
// overrides/move-tab-menu.js and mods/move-tab/move.js. It stands in for the tab menu's space
// list: like the list's choose(), it closes its own popup, then handles the row for the
// focused tab and the space zz-move-test-B. OLD (set by the live test) opens the move-tab popup
// with { tab, to } instead, as the menu did up to 558742c.
import { View, div } from "gpui-kit";
import { props, closeOverlay, openOverlay, focused, spaces, checking } from "herdr";
import { openMove } from "./move-tab-menu.js";

const OLD = false;

export default class MenuProbe extends View {
  init() {
    if (checking()) return;
    closeOverlay(props()?.overlay);
    const tab = focused()?.tab;
    const from = spaces().find((s) => s.tabs.some((t) => t.id === tab));
    const to = spaces().find((s) => s.name === "zz-move-test-B");
    if (!from?.name.startsWith("zz-move-test") || !to) return;
    if (OLD) openOverlay({ mod: "move-tab", kind: "popup", at: "top", offset: 40, width: 520, height: 0.6, props: { tab, to: to.id } });
    else openMove({ tab, to: to.id });
  }
  render() { return div(); }
}
