// The "Move to space ▸" row of Herdr's tab right-click menu and the space list it opens.
// overrides/apply.mjs copies this file and move.js into the generated menu mod, which adds
// moveItems() to its tab items, shows spaceItems() for its "move-tab" kind, calls openMove()
// when one of these rows is chosen, hoverMove() when the pointer enters or leaves a row,
// moveIcon() for the icon of these rows, and chooseOnce() first in its choose().

import { spaces, panes, openOverlay, notify, exec, updates, shared, setShared, checking } from "herdr";
import { inspect, menuEntries, runnerArgs, RUN_LIMIT } from "./move.js";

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

// The space list: "Back" to the tab menu, then one row per other space, capped, "More…" last.
export function spaceItems(target) {
  const rows = menuEntries(spaces(), target?.id).map((e) => [e.label, "move-tab", e.args]);
  return rows.length ? [["Back", "move-tab", { tab: target.id, back: true }], ...rows] : [];
}

// Icons from Herdr's own set: a folder for a space, a left chevron for Back, a search glass
// for "More…" (it opens the picker).
export function moveIcon(args) {
  const name = args?.back ? "chevron-left" : args?.to || args?.list ? "folder" : "search";
  return `mods/workspace-chrome/${name}.svg`;
}

// Herdr's menu draws 31 px rows inside 5 px padding.
const ROW = 31, PAD = 10;
// How long the pointer rests on "Move to space ▸" before the list opens.
export const HOVER_MS = 300;

// `list` opens the space list and `back` the tab menu, each as a menu at the pointer. A space
// (`to`) starts the move runner at once: the runner is its own process, so the menu closing
// right after cannot stop it. A space's last tab asks first in the move-tab popup; "More…"
// opens the popup's picker.
export function openMove(args) {
  if (args.list) {
    const rows = spaceItems({ id: args.tab }).length;
    openOverlay({ mod: MENU, kind: "popup", width: 200, height: rows * ROW + PAD, props: { tab: "move-tab", target: { id: args.tab } } });
  } else if (args.back) {
    const space = spaces().find((s) => s.tabs.some((t) => t.id === args.tab));
    openOverlay({ mod: MENU, kind: "popup", width: 200, props: { tab: "tab", target: { id: args.tab, space: space?.id } } });
  } else if (args.to) {
    const found = inspect(spaces(), panes(), args.tab);
    const target = found.targets?.find((s) => s.id === args.to);
    if (found.error || !target) notify({ title: "Move tab", body: found.error ?? "That space is gone.", level: "info" });
    else if (found.source.last) openPopup(args);
    else exec("/bin/sh", runnerArgs("move", found.source, target.id), RUN_LIMIT).catch(() => {});
  } else {
    openPopup(args);
  }
}

const openPopup = (args) =>
  openOverlay({ mod: "move-tab", kind: "popup", at: "top", offset: 40, width: 520, height: 0.6, props: args });

// A menu acts once: a hover timer that fires after a click (or Enter), or a second click,
// would open a second list or start a second move.
export function chooseOnce(menu) {
  menu.moveHover?.cancel();
  if (menu.moveChosen) return false;
  menu.moveChosen = true;
  return true;
}

// Resting on "Move to space ▸" for HOVER_MS runs `open` (the menu's own choose); leaving the
// row first, or entering another, cancels it. `menu` is the menu view that holds the timer.
export function hoverMove(menu, item, hovered, cx, open) {
  menu.moveHover?.cancel();
  menu.moveHover = hovered && item[1] === "move-tab" && item[2]?.list ? cx.timer.after(HOVER_MS, () => open()) : null;
}
