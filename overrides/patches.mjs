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

// Our own files, copied into the generated menu (repo path -> file name there).
export const MENU_FILES = { "overrides/move-tab-menu.js": "move-tab-menu.js", "mods/move-tab/move.js": "move.js" };

// The line of move-tab-menu.js that the build replaces with the version it built for.
export const STAMP_ANCHOR = "const STAMP = null;";
