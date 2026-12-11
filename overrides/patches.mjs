// What overrides/apply.mjs changes in Herdr's shipped files. An anchor is a short piece of
// a shipped line; it must occur exactly once in its file, or the build stops.

export const SUFFIX = "-move-tab";
export const LAYOUT = "main";
export const MENU = "menu";

// The tab bar is found, not named (it is `tabs` on 0.1.18, `sheet-tabs` on 0.1.20): the mod
// of the main layout whose main.js opens the menu for a tab with this line.
export const TABBAR_ANCHOR = 'mod: "menu", kind: "popup", width: 200, props: { tab: "tab"';

export const MENU_HUNKS = [
  {
    name: "import the move rows",
    anchor: 'import { v_flex, h_flex } from "gpui-base";',
    replace: 'import { v_flex, h_flex } from "gpui-base";\nimport { moveItems, openSide, hoverMove, moveKey, moveFrame, moveIcon, moveTrail, chooseOnce } from "./move-tab-menu.js";',
  },
  {
    name: "the move row before Close in the tab menu",
    anchor: '["Close", "tab.close", { id: tg.id }],',
    replace: '...moveItems(tg), ["Close", "tab.close", { id: tg.id }],',
  },
  {
    name: "the move row draws its own icon",
    anchor: "function menuIcon(command, args) {",
    replace: 'function menuIcon(command, args) {\n  if (command === "move-tab") return moveIcon(args);',
  },
  {
    name: "the move row ends in a chevron",
    anchor: ".child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))",
    replace: '.child(it[1] === "move-tab" ? moveTrail(t) : div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))',
  },
  {
    name: "resting on the move row opens the space list; another row closes it",
    anchor: ".on_click((_e, cx) => this.choose(i, cx))",
    replace: ".on_click((_e, cx) => this.choose(i, cx))\n            .on_hover((on, cx) => hoverMove(this, i, it, on, cx))",
  },
  {
    name: "the move row opens the space list; any other row chooses once",
    anchor: "choose(i, cx) {",
    replace: "choose(i, cx) {\n    if (openSide(this, i, items(props(), this.git)[i], cx)) return;\n    if (!chooseOnce(this)) return;",
  },
  {
    name: "Right, Left, Up, Down and Enter reach the space list first",
    anchor: ".on_key_down((e, cx) => {",
    replace: ".on_key_down((e, cx) => {\n        if (moveKey(this, e, list, cx)) return cx.notify();",
  },
  {
    name: "the menu is drawn as a panel, with the space list beside it",
    anchor: "  render(cx) {\n    const t = theme();",
    replace: "  render(cx) {\n    return moveFrame(this, cx, () => this.menuPanel(cx), items(props(), this.git));\n  }\n\n  menuPanel(cx) {\n    const t = theme();",
  },
];

export const TABBAR_HUNKS = [
  {
    name: "right-click opens the generated menu",
    anchor: TABBAR_ANCHOR,
    // No frame from Herdr (each panel draws its own), and room for the space list beside the
    // menu: WIDTH in move-tab-menu.js.
    replace: TABBAR_ANCHOR.replace('"menu", kind: "popup", width: 200', `"${MENU}${SUFFIX}", kind: "popup", frame: "none", width: 404`),
  },
];

// With the sleep-tab mod installed: the "Sleep" row, applied to the menu after MENU_HUNKS.
export const SLEEP_MENU_HUNKS = [
  {
    name: "import the sleep row",
    anchor: 'from "./move-tab-menu.js";',
    replace: 'from "./move-tab-menu.js";\nimport { sleepItems, sleepIcon, chooseSleep } from "./sleep-tab-menu.js";',
  },
  {
    name: "the sleep row after the move row",
    anchor: "...moveItems(tg), ",
    replace: "...moveItems(tg), ...sleepItems(tg), ",
  },
  {
    name: "the sleep row draws a moon",
    anchor: 'if (command === "move-tab") return moveIcon(args);',
    replace: 'if (command === "move-tab") return moveIcon(args);\n  if (command === "sleep-tab") return sleepIcon();',
  },
  {
    name: "the sleep row opens the sleep popup",
    anchor: "if (!chooseOnce(this)) return;",
    replace: "if (!chooseOnce(this)) return;\n    if (chooseSleep(items(props(), this.git)[i])) return;",
  },
];

// With sleep-tab installed and the sheet-tabs tab bar (Herdr 0.1.20): the "Sleeping N" chip.
export const SLEEP_TABBAR_HUNKS = [
  {
    name: "import the Sleeping chip",
    anchor: '} from "./sidebar.js";',
    replace: '} from "./sidebar.js";\nimport { sleepChip, sleepWidth } from "./sleep-tab-bar.js";',
  },
  {
    name: "the chip takes its room from the tabs",
    anchor: "const tabRoom = rowWidth - left - right - restore - captionWidth - 28;",
    replace: "const tabRoom = rowWidth - left - right - restore - captionWidth - 28 - sleepWidth(space, compact);",
  },
  {
    name: "the Sleeping chip at the right end of the tab row",
    anchor: ".child(div().flex_1())",
    replace: ".child(div().flex_1())\n      .child(sleepChip(space, compact))",
  },
];

// With the rename-prefill mod installed: the Rename rows and a double-click on a tab open it, applied after the move and Sleep hunks.
export const RENAME_MENU_HUNKS = [
  {
    name: "import the rename opener",
    anchor: 'from "./move-tab-menu.js";',
    replace: 'from "./move-tab-menu.js";\nimport { chooseRename } from "./rename-open.js";',
  },
  {
    name: "the Rename rows open the rename popup",
    anchor: "if (!chooseOnce(this)) return;",
    replace: "if (!chooseOnce(this)) return;\n    if (chooseRename(items(props(), this.git)[i])) return;",
  },
  {
    name: "the Rename row shows the key of the rename popup",
    anchor: "function shortcut(name, args) {",
    replace: 'function shortcut(name, args) {\n  if (name === "tab.rename") return shortcut("mod.open", { name: "rename-prefill" });',
  },
];

export const RENAME_TABBAR_HUNKS = [
  {
    name: "import the rename opener",
    // The end of the line only: Herdr 0.1.21 imports more names from gpui-kit.
    anchor: 'from "gpui-kit";',
    replace: 'from "gpui-kit";\nimport { openRename } from "./rename-open.js";',
  },
  {
    name: "a double-click on a tab opens the rename popup",
    anchor: 'if (e.click_count === 2) run("tab.rename", { id: c.id });',
    replace: 'if (e.click_count === 2) openRename("tab", c.id);',
  },
];

// With the tab-status mod installed: the "Status" row and its list of states, applied after the move, Sleep and Rename hunks.
export const STATUS_MENU_HUNKS = [
  {
    name: "import the status row",
    anchor: 'from "./move-tab-menu.js";',
    replace: 'from "./move-tab-menu.js";\nimport { statusItems, statusIcon } from "./tab-status-menu.js";',
  },
  {
    name: "the status row before the move row",
    anchor: "...moveItems(tg), ",
    replace: "...statusItems(tg), ...moveItems(tg), ",
  },
  {
    name: "the status row draws its own icon",
    anchor: 'if (command === "move-tab") return moveIcon(args);',
    replace: 'if (command === "move-tab") return moveIcon(args);\n  if (command === "tab-status") return statusIcon();',
  },
  {
    name: "the status row ends in a chevron",
    anchor: 'it[1] === "move-tab" ? moveTrail(t)',
    replace: 'it[1] === "move-tab" || it[1] === "tab-status" ? moveTrail(t)',
  },
];

// With tab-status installed and the sheet-tabs tab bar (Herdr 0.1.20): the mark left of a tab's name and the status chip, applied after the Sleep and Rename hunks.
export const STATUS_TABBAR_HUNKS = [
  {
    name: "import the status mark and chip",
    anchor: '} from "./sidebar.js";',
    replace: '} from "./sidebar.js";\nimport { statusMark, statusChip, statusWidth } from "./tab-status-bar.js";',
  },
  {
    name: "the status mark left of the tab name",
    anchor: ".child(div().min_w(0).max_w(170).truncate().child(name))",
    replace: ".children(statusMark(c.id))\n        .child(div().min_w(0).max_w(170).truncate().child(name))",
  },
  {
    name: "the status chip takes its room from the tabs",
    anchor: "captionWidth - 28",
    replace: "captionWidth - 28 - statusWidth(compact)",
  },
  {
    name: "the status chip before the Sleeping chip",
    anchor: ".child(div().flex_1())",
    replace: ".child(div().flex_1())\n      .child(statusChip(compact))",
  },
];

// Our own files, copied into the generated menu and tab bar (repo path -> file name there).
export const MENU_FILES = { "overrides/move-tab-menu.js": "move-tab-menu.js", "mods/move-tab/move.js": "move.js" };
export const SLEEP_MENU_FILES = { "overrides/sleep-tab-menu.js": "sleep-tab-menu.js", "mods/sleep-tab/sleep.js": "sleep.js" };
export const TABBAR_FILES = { "overrides/sleep-tab-bar.js": "sleep-tab-bar.js", "mods/sleep-tab/sleep.js": "sleep.js" };
export const RENAME_FILES = { "overrides/rename-open.js": "rename-open.js" };
export const STATUS_MENU_FILES = { "overrides/tab-status-menu.js": "tab-status-menu.js", "mods/tab-status/status.js": "status.js" };
export const STATUS_TABBAR_FILES = { "overrides/tab-status-bar.js": "tab-status-bar.js", "mods/tab-status/status.js": "status.js" };

// The line of move-tab-menu.js that the build replaces with the version it built for.
export const STAMP_ANCHOR = "const STAMP = null;";
