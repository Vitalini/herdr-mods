# Rename prefill

Cmd+R, F2, the right-click "Rename" row and a double-click on a tab open a rename popup that starts from the name you see: the tab's or space's shown name in the input, the caret at the end, nothing selected.

## What you see

- **Popup.** At the top, 40 px down, 380 × 200 px. Title "Rename tab" or "Rename space", the label "Name", the input, then "Cancel" and "Save". Over 100 characters a red `N/100` shows under the input and Save is off.
- **Prefill.** The name you set; else the first agent pane's live title when it tells something, else the program's name or "Terminal", cleaned like Herdr 0.1.20's tab bar does it (`clean` and `label` of `mods/sheet-tabs/main.js`, copied into `rename.js`). The caret goes to the end after the focus and again 600 ms later, unless you moved it.
- **Keys.** Enter saves, Esc closes.

## How it behaves

- **Save.** Read the target again by id. Gone: close, toast "That tab is gone.". Trim and fold each run of white space into one space. The same as the shown name: close, change nothing. Over 100 code points: keep the popup open. Empty on an unnamed item: close, change nothing. Empty on a named item: `tab.rename {id, name: ""}` clears it. Else `tab.rename` or `space.rename` with `{id, name}`.
- **Target.** `props.kind` (`"tab"` or `"space"`) and `props.id`; with none, the focused tab. No tab: toast "No tab to rename.".
- **Offsets.** `set_selected_range` counts UTF-16 units: an emoji name puts the caret at `name.length`.

## Built from

- **Mod** `mods/rename-prefill/`: `mod.json` with `"place": "none"`, a popup overlay and the palette entry "Rename tab…". `main.js`: one view. `rename.js`: the shown name and the save decision, no `herdr` import.
- **Overrides**: `overrides/rename-open.js` (`renameSpec`, `openRename`, `chooseRename`), copied into the menu and the tab bar by `overrides/apply.mjs` when `mods/rename-prefill/mod.json` exists. Menu hunks: the import, `if (chooseRename(...)) return;` after `chooseOnce`, and the "Rename" hint from the `mod.open:rename-prefill` key. Tab-bar hunks: the import, and the double-click calls `openRename("tab", c.id)` instead of `run("tab.rename", ...)`. `overrides.json` records `features.rename`; `--check` says STALE when it no longer matches.
- **Keys**: `"cmd-r": "mod.open:rename-prefill"`, `"f2": "mod.open:rename-prefill"`; `shift-f2` stays on `space.rename`.
