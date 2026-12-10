// The status mark left of a tab's name and the "Ready N · Waits N" chip at the right end of the tab row, copied into the generated sheet-tabs tab bar by overrides/apply.mjs when the tab-status mod is installed.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, terminals, theme, run, shared } from "herdr";
import { VALUES, CLOSED_KEY, SLEEP_KEY, tabStatus, counts, markEl } from "./status.js";

// The tab row's height (TAB_HEIGHT in sheet-tabs).
const ROW_H = 35;
// A click this soon after the list closed comes from the press that closed it: it does not open the list again.
const REOPEN_MS = 300;
// The chip's parts, in the order they read.
const PARTS = ["ready", "wait"].map((value) => VALUES.find((v) => v.value === value));

// The tab's mark as a list for `.children()`: one square with its tooltip, or none.
export function statusMark(tabId) {
  const el = markEl(tabStatus(tabId, panes(), terminals()), theme(), `tab-status-${tabId}`);
  return el ? [el] : [];
}

// The chip's parts with a count above zero, as [state, text].
function shown(compact) {
  const n = counts(spaces(), panes(), terminals(), shared(SLEEP_KEY));
  return PARTS.filter((v) => n[v.value] > 0).map((v) => [v, compact ? String(n[v.value]) : `${v.short} ${n[v.value]}`]);
}

// About the chip's width at 12.5 px text, or 0 when it is not shown.
export function statusWidth(compact) {
  const parts = shown(compact);
  return parts.length ? 18 + 16 * (parts.length - 1) + parts.reduce((w, [, text]) => w + 13 + 7 * text.length, 0) : 0;
}

export function statusChip(compact) {
  const parts = shown(compact);
  if (!parts.length) return div();
  const t = theme();
  const tip = parts.map(([v, text]) => (compact ? `${v.short} ${text}` : text)).join(", ");
  let chip = h_flex().id("tab-status-chip").h(28).px(9).gap(5).flex_none().items_center().rounded(7)
    .text_size(12.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .accessibility_label(`Tab status: ${tip}`).tooltip(`Marked tabs in all spaces: ${tip}`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => {
      if (Date.now() - (Number(shared(CLOSED_KEY)) || 0) >= REOPEN_MS) run("mod.open", { name: "tab-status" });
    });
  parts.forEach(([v, text], i) => {
    if (i) chip = chip.child(div().px(3).child("·"));
    chip = chip.child(markEl(v.value, t)).child(div().child(text));
  });
  return h_flex().h(ROW_H).self_end().flex_none().items_center().child(chip);
}
