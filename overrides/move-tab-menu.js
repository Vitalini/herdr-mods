// The "Move to space" row of Herdr's tab right-click menu and the space list it opens beside
// the menu; any other row registered in SIDES (the "Status" row of tab-status-menu.js) opens its
// list the same way. overrides/apply.mjs copies this file and move.js into the generated menu mod, which
// adds moveItems() to its tab items, draws itself through moveFrame(), calls openSide() first in
// its choose(), hoverMove() when the pointer enters or leaves a row, moveKey() first in its key
// handler, moveIcon() for the icon of the move row and moveTrail() in place of its shortcut.
//
// The tab bar opens that menu as a popup with no frame of its own (`frame: "none"`) and room for
// two panels: moveFrame() draws the menu and, while it is open, the space list as two panels in
// the one popup. One popup means the pointer, the clicks and Esc reach both panels.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  spaces, panes, props, theme, settings, openOverlay, closeOverlay, notify, exec, updates, shared, setShared, checking,
} from "herdr";
import { inspect, menuEntries, runnerArgs, RUN_LIMIT } from "./move.js";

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
    body: `Built for Herdr ${STAMP.version}, running ${running}. Run \`node overrides/apply.mjs\` in the herdr-mods repo.`,
    level: "warning",
  });
}

// The one tab-menu row [label, "move-tab", { tab, list }], or none when no space can take the tab.
export function moveItems(target) {
  warnStale();
  return menuEntries(spaces(), target?.id).length ? [["Move to space", "move-tab", { tab: target.id, list: true }]] : [];
}

const isMoveRow = (it) => it?.[1] === "move-tab" && it[2]?.list;

// The space list for a tab: one row per space of its machine, its own marked `current`, capped,
// "More…" last.
export const spaceRows = (tab) => menuEntries(spaces(), tab);

const icon = (name) => `mods/workspace-chrome/${name}.svg`;

// Icons from Herdr's own set: a folder for the move row and a space, a search glass for "More…"
// (it opens the picker).
export function moveIcon(args) {
  return icon(args?.to || args?.list ? "folder" : "search");
}

export const moveTrail = (t) => svg(icon("chevron-right")).size(12).flex_none().text_color(t.dim);

// A space row (`to`) starts the move runner at once: the runner is its own process, so the menu
// closing right after cannot stop it. A space's last tab asks first in the move-tab popup;
// "More…" opens the popup's picker.
export function openMove(args) {
  if (args.to) {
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

// The menu rows that open a list beside the menu, by command: rows(it) is the list of menu row
// `it`, pick(args) acts on a picked row that is not the current one, icon(row, t) draws a row's
// icon, ruled(row) puts a rule above it. Another file adds its entry when it is imported.
export const SIDES = {
  "move-tab": {
    rows: (it) => spaceRows(it[2].tab),
    pick: openMove,
    icon: (r, t) => svg(r.current ? icon("check") : moveIcon(r.args)).size(14).flex_none().text_color(r.current ? t.accent : t.muted),
    // As above "New list…" in "Move to List".
    ruled: (r) => !r.args.to,
  },
};

const sideOf = (it) => (it?.[2]?.list && SIDES[it[1]]) || null;

// A menu acts once: a hover timer that fires after a click, or a second click, would start a
// second move.
export function chooseOnce(menu) {
  cancelTimers(menu);
  if (menu.moveChosen) return false;
  menu.moveChosen = true;
  return true;
}

// How long the pointer rests on "Move to space" before the list opens.
export const HOVER_MS = 300;
// How long the list stays after the pointer enters another row of the menu, so that a diagonal
// move from the row toward the list, across a neighbour row, does not close it.
export const GRACE_MS = 180;

function cancelTimers(menu) {
  menu.moveHover?.cancel();
  menu.moveGrace?.cancel();
  menu.moveHover = menu.moveGrace = null;
}

// Opens the list beside the menu when `it` is a row of SIDES (a click, Enter, Right, or the hover
// timer) and says whether it was. `keys` puts the keyboard in the list.
export function openSide(menu, i, it, cx, keys = false) {
  if (!sideOf(it)) return false;
  showList(menu, i, it, keys);
  cx.notify();
  return true;
}

function showList(menu, i, it, keys) {
  cancelTimers(menu);
  menu.at = i;
  menu.moveOpen = true;
  menu.moveKeys = keys;
  menu.moveAt = Math.max(0, sideOf(it).rows(it).findIndex((r) => r.current));
}

function closeSide(menu, cx) {
  cancelTimers(menu);
  menu.moveOpen = menu.moveKeys = false;
  cx.notify();
}

// The pointer entered (`hovered`) or left row `i` of the menu. Resting on a row of SIDES opens its
// list; entering another row while a list is open closes it after GRACE_MS, unless the keyboard
// is in the list.
export function hoverMove(menu, i, it, hovered, cx) {
  if (sideOf(it)) {
    cancelTimers(menu);
    if (hovered && !(menu.moveOpen && menu.at === i)) menu.moveHover = cx.timer.after(HOVER_MS, (cx) => openSide(menu, i, it, cx));
  } else if (hovered) {
    cancelTimers(menu);
    if (menu.moveOpen && !menu.moveKeys) menu.moveGrace = cx.timer.after(GRACE_MS, (cx) => closeSide(menu, cx));
  }
}

// The pointer on the list keeps it open.
export function hoverList(menu, hovered) {
  if (hovered) cancelTimers(menu);
}

export function pick(menu, row, side = SIDES["move-tab"]) {
  if (!chooseOnce(menu)) return;
  closeOverlay(props()?.overlay);
  if (!row.current) side.pick(row.args);
}

// Keys before the menu's own: Right or Enter on a row of SIDES opens the list with the keyboard in
// it; there Up and Down move, Enter picks, Left closes it. Esc stays the menu's (closes all).
// Returns whether the key was taken.
export function moveKey(menu, e, list, cx) {
  const it = list[menu.at];
  if (menu.moveOpen && menu.moveKeys) {
    const side = sideOf(it);
    const rows = side ? side.rows(it) : [];
    // The list emptied while it was open (the other spaces went away): hand the keys back to the menu.
    if (!rows.length) {
      closeSide(menu, cx);
      return false;
    }
    if (e.key === "down") menu.moveAt = (menu.moveAt + 1) % rows.length;
    else if (e.key === "up") menu.moveAt = (menu.moveAt + rows.length - 1) % rows.length;
    else if (e.key === "enter") rows[menu.moveAt] && pick(menu, rows[menu.moveAt], side);
    else if (e.key === "left") closeSide(menu, cx);
    else return false;
    return true;
  }
  if (e.key === "right" || e.key === "enter") return openSide(menu, menu.at, it, cx, true);
  // Left closes the list; Up and Down leave its row, and the list closes with it.
  if (menu.moveOpen && ["left", "up", "down"].includes(e.key)) closeSide(menu, cx);
  return false;
}

// Herdr's menu: 200 px panels, 31 px rows inside 5 px padding, a 1 px border.
export const PANEL = 200, GAP = 4, ROW = 31;
// The popup the tab bar opens: both panels side by side.
export const WIDTH = 2 * PANEL + GAP;

// The list goes left of the menu when the window has no room for it on the right; the popup then
// keeps inside the window by sliding left, which puts the menu in its right column.
export function listSide(pointer, viewport, zoom = 1) {
  return pointer && viewport && (pointer.x + 8) / zoom + WIDTH > viewport.width / zoom ? "left" : "right";
}

const stop = (_e, cx) => cx.stop_propagation();

// Check on the current row and rule above "More…" as in "Move to List", AlexJoom/herdr-space-lists space-groups/menu.js (Apache-2.0).
function listRow(menu, side, r, j, t) {
  return v_flex()
    .when(side.ruled(r), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
    .child(h_flex()
      .id(`ml-${j}`)
      .h(ROW)
      .px(8)
      .gap(9)
      .rounded(7)
      .items_center()
      .text_color(t.foreground)
      .when(j === menu.moveAt, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click(() => pick(menu, r, side))
      .child(side.icon(r, t))
      .child(div().flex_1().min_w(0).truncate().child(r.label)));
}

// The whole popup: `panel()` draws the menu as Herdr does, `list` is its items.
export function moveFrame(menu, cx, panel, list) {
  const t = theme();
  // `herdr-app check` renders with a context that has no window: no pointer, no viewport.
  menu.moveOrigin ??= cx.mouse_position?.();
  const k = list.findIndex(isMoveRow);
  // The probe opens the menu with the list already open, as a click on the move row leaves it.
  if (menu.moveOpen === undefined && k >= 0 && props()?.listOpen) showList(menu, k, list[k], false);
  const open = menu.moveOpen ? sideOf(list[menu.at]) : null;
  const rows = open ? open.rows(list[menu.at]) : [];
  const box = (el) => el.w(PANEL).flex_none().bg(t.popover).border_1().border_color(t.border).rounded(8).shadow_lg().on_mouse_down("left", stop);
  const side = listSide(menu.moveOrigin, cx.viewport_size?.(), Number(settings().zoom) || 1);
  const listPanel = rows.length
    ? box(v_flex().id("move-list").mt(menu.at * ROW).p(5).text_size(12.8))
      .on_hover((on) => hoverList(menu, on))
      .children(rows.map((r, j) => listRow(menu, open, r, j, t)))
    : null;
  const menuPanel = box(div().overflow_hidden()).child(panel());
  // A press on the empty part of the popup closes it, as a press outside does.
  return h_flex()
    .id("move-frame")
    .w_full()
    .items_start()
    .gap(GAP)
    .when(side === "left", (el) => el.justify_end())
    .on_mouse_down("left", () => closeOverlay(props()?.overlay))
    .children((side === "left" ? [listPanel, menuPanel] : [menuPanel, listPanel]).filter(Boolean));
}
