// The "Sleep" row of Herdr's tab right-click menu. With the sleep-tab mod installed,
// overrides/apply.mjs copies this file and mods/sleep-tab/sleep.js into the generated menu mod,
// which adds sleepItems() to its tab items, sleepIcon() to its icons, and calls chooseSleep()
// in its choose() before it runs a row as a command.

import { spaces, panes, props, openOverlay, closeOverlay } from "herdr";
import { ICON, MOD, isClaudePane, sleepSpec } from "./sleep.js";

// The row [label, "sleep-tab", { tab }] for a tab on this computer that runs Claude Code, else none.
export function sleepItems(target) {
  const local = spaces().some((s) => s.machine == null && s.tabs.some((t) => t.id === target?.id));
  return local && panes().some((p) => p.tab === target.id && isClaudePane(p)) ? [["Sleep", MOD, { tab: target.id }]] : [];
}

export const sleepIcon = () => ICON;

// The Sleep row closes the menu and opens the sleep popup, which asks first when it must; any other row returns false.
export function chooseSleep(it) {
  if (it?.[1] !== MOD) return false;
  closeOverlay(props()?.overlay);
  openOverlay(sleepSpec(it[2].tab));
  return true;
}
