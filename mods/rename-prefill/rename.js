// The rules of the rename popup, with no `herdr` import: the name a tab or space shows, and what Enter does.

export const MOD = "rename-prefill";
// Our cap on a name: Herdr has none.
export const MAX = 100;

// Copied from Herdr 0.1.20 mods/sheet-tabs/main.js:8-22 (Apache-2.0); test/rename-prefill.mjs checks it against the installed file.
// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// The name the tab bar shows for a tab: its lead pane is the first agent pane, else its first pane (sheet-tabs/main.js:205).
export function visibleTabName(tab, panes) {
  const lead = panes.find((p) => p.tab === tab.id && p.program?.agent) ?? panes.find((p) => p.tab === tab.id);
  return label(tab, lead);
}

// { kind, id, item } for a tab or space that is still there, else null.
export function findTarget(kind, id, spaces) {
  if (id == null) return null;
  if (kind === "space") {
    const item = spaces.find((s) => s.id === id);
    return item ? { kind, id, item } : null;
  }
  for (const s of spaces) {
    const item = s.tabs.find((t) => t.id === id);
    if (item) return { kind, id, item };
  }
  return null;
}

// What the popup shows first: the tab bar's label, or the space list's name.
export const prefillOf = (target, panes) => (target.kind === "tab" ? visibleTabName(target.item, panes) : target.item.name);

// One line: runs of whitespace (newlines too) become one space, the ends are trimmed.
export const tidy = (text) => text.replace(/\s+/g, " ").trim();
// Characters, not UTF-16 units: an emoji counts once.
export const lengthOf = (text) => [...tidy(text)].length;

// What Enter does with the text: "none", "rename" or "clear" (with `name`), "gone", or "too-long" (stay open).
export function decide(target, prefill, text) {
  if (!target) return { action: "gone" };
  const name = tidy(text);
  if (unchanged(prefill, text)) return { action: "none" };
  if (lengthOf(name) > MAX) return { action: "too-long", name };
  // An unnamed item keeps following its program or folder: an unchanged or empty text names nothing.
  if (!name) return target.item.named ? { action: "clear", name: "" } : { action: "none" };
  return { action: "rename", name };
}

// The text still says what the popup showed (a shown name over 100 characters may close unchanged).
export const unchanged = (prefill, text) => tidy(text) !== "" && tidy(text) === tidy(prefill);
