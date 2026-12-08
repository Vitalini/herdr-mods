// Opens the rename-prefill popup from the generated tab menu and tab bar; copied into both by overrides/apply.mjs when the rename-prefill mod is installed.

import { props, openOverlay, closeOverlay } from "herdr";

// A popup at the pointer (no `at`), which is on the tab or the menu row.
export const renameSpec = (kind, id) => ({ mod: "rename-prefill", kind: "popup", width: 380, height: 200, props: { kind, id } });

export const openRename = (kind, id) => openOverlay(renameSpec(kind, id));

const KINDS = { "tab.rename": "tab", "space.rename": "space" };

// The Rename row closes the menu and opens the popup; any other row returns false.
export function chooseRename(it) {
  const kind = KINDS[it?.[1]];
  if (!kind) return false;
  closeOverlay(props()?.overlay);
  openRename(kind, it[2].id);
  return true;
}
