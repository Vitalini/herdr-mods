// "Move to «Space»" rows for Herdr's tab right-click menu. overrides/apply.mjs copies this
// file and move.js into the generated menu mod, which calls moveItems() in its tab items
// and openMove() when such a row is chosen.

import { spaces, openOverlay, notify, updates, shared, setShared, checking } from "herdr";
import { menuEntries } from "./move.js";

// The build replaces this line with the Herdr version it built for.
const STAMP = null;
const WARNED = "move-tab.stale-warned";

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

// Menu items [label, "move-tab", { tab, to? }] for the right-clicked tab.
export function moveItems(target) {
  warnStale();
  return menuEntries(spaces(), target?.id).map((e) => [e.label, "move-tab", e.args]);
}

// The move-tab popup runs the move: the menu closes before a move could finish.
export function openMove(args) {
  openOverlay({ mod: "move-tab", kind: "popup", at: "top", offset: 40, width: 520, height: 0.6, props: args });
}
