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
    replace: 'import { v_flex, h_flex } from "gpui-base";\nimport { moveItems, spaceItems, openMove, hoverMove, moveIcon, chooseOnce } from "./move-tab-menu.js";',
  },
  {
    name: "the move row before Close in the tab menu",
    anchor: '["Close", "tab.close", { id: tg.id }],',
    replace: '...moveItems(tg), ["Close", "tab.close", { id: tg.id }],',
  },
  {
    name: "the space list is a menu of its own kind",
    anchor: 'case "space":',
    replace: 'case "move-tab":\n      return spaceItems(tg);\n    case "space":',
  },
  {
    name: "the move rows draw their own icons",
    anchor: "function menuIcon(command, args) {",
    replace: 'function menuIcon(command, args) {\n  if (command === "move-tab") return moveIcon(args);',
  },
  {
    name: "resting on the move row opens the space list",
    anchor: ".on_click((_e, cx) => this.choose(i, cx))",
    replace: ".on_click((_e, cx) => this.choose(i, cx))\n            .on_hover((on, cx) => hoverMove(this, it, on, cx, () => this.choose(i, cx)))",
  },
  {
    name: "a menu chooses once (a hover timer and a click are not two choices)",
    anchor: "choose(i, cx) {",
    replace: "choose(i, cx) {\n    if (!chooseOnce(this)) return;",
  },
  {
    name: "a move row opens the space list or the tab menu, or starts the move",
    anchor: 'if (it[1] === "worktree")',
    replace: 'if (it[1] === "move-tab") openMove(it[2]); else if (it[1] === "worktree")',
  },
];

export const TABBAR_HUNKS = [
  {
    name: "right-click opens the generated menu",
    anchor: TABBAR_ANCHOR,
    replace: TABBAR_ANCHOR.replace('"menu"', `"${MENU}${SUFFIX}"`),
  },
];

// Our own files, copied into the generated menu (repo path -> file name there).
export const MENU_FILES = { "overrides/move-tab-menu.js": "move-tab-menu.js", "mods/move-tab/move.js": "move.js" };

// The line of move-tab-menu.js that the build replaces with the version it built for.
export const STAMP_ANCHOR = "const STAMP = null;";
