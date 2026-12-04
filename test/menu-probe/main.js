// Test only: test/live.mjs installs this as the mod `zz-move-test-menu`, next to copies of
// overrides/move-tab-menu.js and mods/move-tab/move.js. It closes its own popup, then, for the
// focused tab of a zz-move-test space:
// - a tab named zz-move-test-shot: opens the generated tab menu (menu-move-tab) as the tab bar
//   does (at the pointer), with the space list already open (prop listOpen), for a screenshot;
// - any other tab: handles the space row for zz-move-test-B with the menu adapter's openMove(),
//   as a click on that row of the list does. OLD (set by the live test) opens the move-tab popup
//   with { tab, to } instead, as the menu did up to 558742c.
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
    if (from.tabs.find((t) => t.id === tab)?.name === "zz-move-test-shot") {
      openOverlay({ mod: "menu-move-tab", kind: "popup", frame: "none", width: 404, props: { tab: "tab", target: { id: tab, space: from.id }, listOpen: true } });
    } else if (OLD) openOverlay({ mod: "move-tab", kind: "popup", at: "top", offset: 40, width: 520, height: 0.6, props: { tab, to: to.id } });
    else openMove({ tab, to: to.id });
  }
  render() { return div(); }
}
