// The "Sleeping N" chip at the right end of the tab row, for the shown space. With the sleep-tab
// mod installed and the sheet-tabs tab bar, overrides/apply.mjs copies this file and
// mods/sleep-tab/sleep.js into the generated tab bar, which takes sleepWidth() from the room of
// its tabs and draws sleepChip() after its spacer, left of Files and Changes.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, shared, openOverlay, theme } from "herdr";
import { KEY, CLOSED_KEY, ICON, readList, visibleEntries, listSpec } from "./sleep.js";

// The tab row's height (TAB_HEIGHT in sheet-tabs).
const ROW_H = 35;
// A click this soon after the list closed comes from the press that closed it: it does not open the list again.
const REOPEN_MS = 300;

// Sleeping tabs of `space`; none when the shared list cannot be read.
export function sleepCount(space) {
  const list = space && readList(shared(KEY)).list;
  return list ? visibleEntries(list, { spaces: spaces(), now: Date.now(), space: space.id }).length : 0;
}

// About the chip's width at 12.5 px text, or 0 when it is not shown.
export function sleepWidth(space, compact) {
  const n = sleepCount(space);
  return n ? (compact ? 38 : 96) + 7 * String(n).length : 0;
}

// Compact: the moon and the count only.
export function sleepChip(space, compact) {
  const n = sleepCount(space);
  if (!n) return div();
  const t = theme();
  return h_flex().h(ROW_H).self_end().flex_none().items_center()
    .child(h_flex().id("sleep-chip").h(28).px(9).gap(6).flex_none().items_center().rounded(7)
      .text_size(12.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(`Sleeping tabs: ${n}`).tooltip(`Sleeping tabs in «${space.name}»: ${n}`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => {
        if (Date.now() - (Number(shared(CLOSED_KEY)) || 0) >= REOPEN_MS) openOverlay(listSpec(space.id));
      })
      .child(svg(ICON).size(14).flex_none())
      .child(compact ? String(n) : `Sleeping ${n}`));
}
