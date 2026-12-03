// The "Move to space ▸" row of Herdr's tab right-click menu and the space list it opens.
// overrides/apply.mjs copies this file and move.js into the generated menu mod, which adds
// moveItems() to its tab items, shows spaceItems() for its "move-tab" kind, and calls
// openMove() when one of these rows is chosen.

import { spaces, openOverlay, notify, updates, shared, setShared, checking } from "herdr";
import { menuEntries } from "./move.js";

// The build replaces this line with the Herdr version it built for.
const STAMP = null;
const WARNED = "move-tab.stale-warned";
// The generated menu mod this file lives in.
const MENU = "menu-move-tab";

// After a Herdr upgrade the generated mods are old copies: say so once per version.
function warnStale() {
  const running = updates()?.app?.version;
  if (!STAMP || checking() || !running || running === STAMP.version || shared(WARNED) === running) return;
  setShared(WARNED, running);
  notify({
    title: "Move tab menu is out of date",
    body: `Built for Herdr ${STAMP.version}, running ${running}. Run \`node overrides/apply.mjs\` in the herdr-move-tab repo.`,
    level: "warning",
  });
}

// The one tab-menu row [label, "move-tab", { tab, list }], or none when no space can take the tab.
export function moveItems(target) {
  warnStale();
  return menuEntries(spaces(), target?.id).length ? [["Move to space ▸", "move-tab", { tab: target.id, list: true }]] : [];
}

// The space list: one row per other space, capped, "More…" last.
export function spaceItems(target) {
  return menuEntries(spaces(), target?.id).map((e) => [e.label, "move-tab", e.args]);
}

// Herdr's menu draws 31 px rows inside 5 px padding.
const ROW = 31, PAD = 10;

// `list` opens the space list as a second menu at the pointer, next to the clicked row.
// Otherwise the move-tab popup runs the move (`to`) or its picker: the menu closes before a
// move could finish.
export function openMove(args) {
  if (args.list) {
    const rows = spaceItems({ id: args.tab }).length;
    openOverlay({ mod: MENU, kind: "popup", width: 200, height: rows * ROW + PAD, props: { tab: "move-tab", target: { id: args.tab } } });
  } else {
    openOverlay({ mod: "move-tab", kind: "popup", at: "top", offset: 40, width: 520, height: 0.6, props: args });
  }
}
