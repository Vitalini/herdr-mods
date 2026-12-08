# rename-prefill

A [Herdr](https://herdr.dev) mod: the rename popup starts from the name you see. Cmd+R, F2, the right-click "Rename" row and a double-click on a tab open it with the tab's shown name in the input, the caret at the end and nothing selected. Edit the name, or press Enter to keep it.

Herdr 0.1.20's own rename popup starts empty, or with the whole name selected, so the first key you type replaces it.

## Contents

Paths are relative to the root of the [herdr-mods](../README.md) repo.

| Path | What it is |
|---|---|
| `mods/rename-prefill/` | The mod: `mod.json` (popup and palette entry), `main.js` (the popup), `rename.js` (the shown name and what Save does). |
| `overrides/rename-open.js` | Opens the popup from the generated right-click menu and tab bar. |
| `test/rename-prefill.mjs` | Offline tests of the popup against a fake app. |
| `test/live-rename.mjs`, `test/rename-probe/` | The live test and its probe. |

## Install

1. Copy the mod folder and check it:

   ```sh
   git clone https://github.com/Vitalini/herdr-mods.git ~/herdr-mods
   cp -R ~/herdr-mods/mods/rename-prefill ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/rename-prefill
   ```

2. Point the rename keys at the mod in `~/.config/herdr-app/keys.json`, `global` section:

   ```json
   "cmd-r": "mod.open:rename-prefill",
   "f2": "mod.open:rename-prefill"
   ```

   `shift-f2` stays on Herdr's `space.rename`.

3. Optional, for the right-click "Rename" row and the double-click: build the patched menu and tab bar from a checkout of this repo (they need `move-tab`, see [move-tab.md](move-tab.md#right-click-menu-optional)):

   ```sh
   node overrides/apply.mjs
   node overrides/apply.mjs --check   # OK 0.1.20
   ```

   Run it again after you add or remove `rename-prefill`; `--check` says STALE until you do.

The paths above use the default app folder `~/.config/herdr-app`. If you set `HERDR_APP_HOME`, use that folder instead.

## Use

| Where | What opens |
|---|---|
| Cmd+R, F2, palette "Rename tab…" | The popup for the focused tab. |
| Right-click a tab, "Rename" | The popup for that tab. The row shows the Cmd+R key. |
| Double-click a tab | The popup for that tab. |
| Right-click a space, "Rename" (the generated menu) | The popup for that space. |

In the popup:

- Enter or Save renames. The name is trimmed and each run of spaces becomes one space.
- The same name as before changes nothing.
- An empty name clears a name you set, so the tab shows its program's title again. On a tab without a name it changes nothing.
- More than 100 characters: a red `N/100` shows and Save is off.
- Esc or Cancel closes without a change. If the tab closed meanwhile, a toast says "That tab is gone."

The shown name is the one the tab bar draws: the name you set; else the agent pane's live title when it tells something; else the program's name, or "Terminal". The title is cleaned the way Herdr 0.1.20's tab bar cleans it. `rename.js` keeps a copy of that code; `test/rename-prefill.mjs` fails if the installed tab bar changes it.

## Test

```sh
node test/rename-prefill.mjs   # offline
node test/live-rename.mjs      # in the running app, only in its own zz-rename-test space
```

The live test saves `reopen-tab.stack` and `sleep-tab.tabs` before its first change and refuses to start while a copy from an earlier run is left. It makes one space with a plain counter tab, opens the popup for that tab and for that space, and reads back the input text and the caret. Then it closes the space, puts the stack back, and checks that both lists, the tab and space counts, the selection and the open overlays equal the start. It sends no clicks and no keys.

## Uninstall

1. Put `cmd-r` and `f2` back to `tab.rename` in `keys.json`.
2. `rm -r ~/.config/herdr-app/mods/rename-prefill`, then `node overrides/apply.mjs` to build the menu without it.
