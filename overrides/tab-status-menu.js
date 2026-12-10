// The "Status" row of Herdr's tab right-click menu and the list of states it opens beside the menu, copied into the generated menu by overrides/apply.mjs when the tab-status mod is installed.

import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, terminals, notify } from "herdr";
import { SIDES } from "./move-tab-menu.js";
import { VALUES, tabStatus, setTabStatus, markEl } from "./status.js";

export const MOD = "tab-status";

const icon = (name) => `mods/workspace-chrome/${name}.svg`;

// The row [label, "tab-status", { tab, list }] for a tab on this computer, else none.
export function statusItems(target) {
  const local = spaces().some((s) => s.machine == null && s.tabs.some((t) => t.id === target?.id));
  return local ? [["Status", MOD, { tab: target.id, list: true }]] : [];
}

export const statusIcon = () => icon("circle-check");

// One row per state, the tab's own marked `current`, and "Clear" last while a state is set.
export function statusRows(tab) {
  const now = tabStatus(tab, panes(), terminals());
  const rows = VALUES.map((v) => ({ label: v.label, args: { tab, value: v.value }, current: v.value === now }));
  return now ? [...rows, { label: "Clear", args: { tab, value: null } }] : rows;
}

export function pickStatus(args) {
  setTabStatus(args.tab, args.value).then(
    (failed) => failed.length && notify({ title: "Tab status", body: "Could not set the status of that tab.", level: "warning" }),
    () => {},
  );
}

// A check on the current state, the state's mark on the others, an x on "Clear".
function rowIcon(r, t) {
  if (r.current || !r.args.value) {
    return svg(icon(r.current ? "check" : "x")).size(14).flex_none().text_color(r.current ? t.accent : t.muted);
  }
  return h_flex().size(14).flex_none().items_center().justify_center().child(markEl(r.args.value, t));
}

SIDES[MOD] = { rows: (it) => statusRows(it[2].tab), pick: pickStatus, icon: rowIcon, ruled: (r) => !r.args.value };
