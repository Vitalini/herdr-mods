# move-tab

A [Herdr](https://herdr.dev) mod: `Cmd+Shift+M` moves the tab you are looking at to another space. The program in it keeps running: same process, same output, nothing restarts. A Claude Code session in it keeps working.

The tab keeps its name and lands as the last tab of the space you pick. Herdr then shows that space, with the moved tab active.

![The tab menu with "Move to space" and the list of spaces beside it, the tab's own space checked](../mods/move-tab/preview.png)

Herdr has no built-in way to move a tab to another space yet: `tab.move` only reorders tabs inside one space. The request is open: [herdrdev/herdr-app#192](https://github.com/herdrdev/herdr-app/issues/192).

## Contents

Paths are relative to the root of the [herdr-mods](../README.md) repo.

| Path | What it is |
|---|---|
| `mods/move-tab/` | The mod: `mod.json`, `main.js` (the popup) and `move.js` (the move). Also [`RECIPE.md`](../mods/move-tab/RECIPE.md), a brief to build the mod from scratch, and `preview.png`, for the [Herdr mod gallery](https://herdr.dev/mods). |
| `keys.json` | The keys of both mods in this repo; this mod uses `cmd-shift-m`. |
| `overrides/` | Repo tooling for the optional right-click menu: `apply.mjs` (build, check, remove), `patches.mjs` (the anchors), `move-tab-menu.js` (the menu rows). |
| `test/live.mjs` | A test that moves tabs in the running app, in spaces it makes and closes itself. |
| `test/overrides.mjs` | Offline tests of the right-click menu and of `apply.mjs`, in temporary Herdr homes. |

## Install

Option A, through your agent:

1. Give your coding agent in Herdr the link `https://github.com/Vitalini/herdr-mods` and ask it to add the `move-tab` mod. Herdr's `AGENTS.md` tells it how.

Option B, by hand:

1. Copy the mod folder:

   ```sh
   git clone https://github.com/Vitalini/herdr-mods.git ~/herdr-mods
   cp -R ~/herdr-mods/mods/move-tab ~/.config/herdr-app/mods/
   ```

2. Add this line to the `global` section of `~/.config/herdr-app/keys.json`:

   ```json
   "cmd-shift-m": "mod.open:move-tab",
   ```

   If `cmd-shift-m` is already bound there, pick another key. The `move-pane` mod from iiro/herdr-mods suggests the same key: with both installed, give one of them another key. On Linux, use `ctrl-shift-m` or another free key.

3. Check the mod:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/move-tab
   ```

The paths above use the default app folder `~/.config/herdr-app`. If you set `HERDR_APP_HOME`, use that folder instead.

Note: after any edit, Herdr treats `keys.json` as yours and stops adding new default shortcuts to it on upgrades.

## Use

1. Press `Cmd+Shift+M`, or open the command palette and run **Move tab to space…**.
2. The popup lists the spaces on the same machine, with their tab counts. The tab's own space is in the list with a check mark, and the cursor starts on it; picking it closes the popup and moves nothing. Type to filter, use Up and Down, press Enter. Esc, or the key again, closes it without a change.
3. If the tab is the only one in its space, the space closes when the tab leaves. The popup asks first: press Enter a second time to move the tab and close the space.

## Right-click menu (optional)

Right-click a tab: the menu has one more row, **Move to space**, with a chevron on its right. Click it, or rest the pointer on it for 300 ms, and the spaces on the same machine open beside the menu, level with that row: on the right, or on the left when the window has no room on the right. The tab menu stays as it is. The list looks like the **Move to List** submenu of the space-groups sidebar mod: the tab's own space is in its place in the list, with a check mark in place of the folder icon and the highlight on it. A click on it closes the menu and moves nothing. Move the pointer to another row of the menu and the list closes after 180 ms (a diagonal move toward the list does not close it). Click another space and that tab moves there, also when it is not the active tab. Nothing is shown while it moves; only a failure shows a toast. The list shows up to 8 rows; with more spaces, its last row **More…**, under a line, opens the `Cmd+Shift+M` popup for that tab, and the tab's own space keeps a row (it takes the last one when it would fall under **More…**). Keys: Right or Enter on the row opens the list with the cursor on the tab's own space, Up and Down move in it, Enter picks, Left closes it, Esc closes everything. The same rules apply: a tab with splits is not moved (a toast says why), and the last tab of a space asks first ("Move and close «Space»").

Herdr's tab menu is fixed and mods cannot add rows to it yet ([herdrdev/herdr-app#1596](https://github.com/herdrdev/herdr-app/issues/1596)). So a script copies three of Herdr's own installed files under new names, patches them, and switches the window to the copy of the layout:

- `mods/menu-move-tab/`: the `menu` mod, with the move row and the space list beside the menu.
- `mods/<tab bar>-move-tab/`: the tab bar of the `main` layout (`sheet-tabs` on Herdr 0.1.20, `tabs` on 0.1.18), opening that menu on right-click.
- `layouts/main-move-tab.json`: the `main` layout with that tab bar.

Herdr's own files are never written. The repo holds no copy of them, only short anchors and the patch fragments; the copies exist only in your Herdr folder, built from your installed Herdr.

Commands, from the root of a checkout of this repo, with the mod installed and Herdr running (tested with Node.js 26):

```sh
node overrides/apply.mjs            # build the copies and show the main-move-tab layout
node overrides/apply.mjs --check    # OK <version>, STALE ... (exit 1), or NONE
node overrides/apply.mjs --remove   # delete the copies and show Herdr's main layout again
```

- If a patched file of the installed Herdr does not look as expected, the build stops, names the file and the anchor, and changes nothing.
- Only Herdr's `main` layout gets the row. The `terminals` and `win98` layouts keep Herdr's menu.
- On Herdr 0.1.20, layout options you picked for `main` in Settings > Look must be picked again for `main-move-tab`. The build prints a note when there are some.
- A layout switch closes the kept windows of other mods: Herdr keeps them per layout. If a mod keeps a window (for example `reopen-tab`, whose tracker then stops), start it again once from the palette after each switch: the first build, `--remove`, and a build run while another layout is shown. The script prints a note when it switched.
- If Herdr is not running, the build only writes the files and says so. Start Herdr and run it again, or pick `main-move-tab` with `Cmd+Shift+L` (`Ctrl+Shift+L` on Linux).
- `--remove` switches back to `main` only when `main-move-tab` is shown, and deletes only what the build made. The build refuses to replace a `menu-move-tab`, tab-bar copy or `main-move-tab.json` that it did not make.
- `Cmd+Shift+L` (`Ctrl+Shift+L` on Linux) cycles through the layouts: press it until Herdr's `main` shows, and again to come back to `main-move-tab`.

### After a Herdr upgrade

The copies are frozen at the Herdr version they were built from. They keep working, but they miss changes Herdr made to those three files. The first tab right-click after an upgrade shows a toast: "Built for Herdr X, running Y". Then run, in the root of this repo:

```sh
node overrides/apply.mjs
```

It rebuilds the copies from the new Herdr files. If it fails with a named anchor, the old copies stay in place; run `--remove` to go back to Herdr's own menu, and open an issue here.

### Troubleshooting

- **The tab bar is empty after the switch.** Press `Cmd+Shift+L` (`Ctrl+Shift+L` on Linux) until Herdr's `main` layout shows, or run `node overrides/apply.mjs --remove`. `herdr-app status` names the mod that failed.
- **No "Move to space" row.** Check that `herdr-app status` shows `"layout": "main-move-tab"`, and that there is another space on the same machine.

## Check that it works

1. Open a throwaway tab and run a counter in it:

   ```sh
   i=0; while :; do i=$((i+1)); echo tick $i; sleep 1; done
   ```

2. Press `Cmd+Shift+M` and pick another space.
3. Herdr shows that space. The tab is last, has its old name, and the counter goes on from where it was, not from 1.
4. `herdr-app status` shows `"errors": []`.

## What it reads and runs

- Reads the app's spaces, panes and terminals through the mod API.
- Runs `herdr-app do` with `terminal.park`, `space.select`, `terminal.keep`, `tab.rename`, `pane.rename`, `tab.select` and `pane.focus`. Only for the tab being moved and the space picked.
- Runs each move as one `/bin/sh` process (the script is in `move.js`), so closing the popup or the menu cannot stop it half-way. While it runs it keeps a folder per terminal in `$TMPDIR/herdr-move-tab-<uid>/` (pid and arguments; a folder only you can open), and failure notes in `failed` there. Both are removed when the move ends or the popup has shown the notes.
- No network.

## How it works

Herdr runs every terminal in herdr-core, apart from the window. The mod takes the tab's pane away (`terminal.park`: the terminal keeps running), shows the target space (`space.select`), and gives the terminal a pane there again (`terminal.keep`: a new last tab in the shown space). Then it puts the tab name and the pane name back. The whole move takes a fraction of a second. If the target cannot take the terminal, it goes back to its source space, else to the shown space: a terminal that is still running always gets a pane again.

## Platforms

- macOS: tested.
- Linux: expected to work, not tested.
- Windows: not tested.

## Limits

- One pane per tab. A tab with splits, or with a mod pane, is not moved; a toast says why. Close the other panes first.
- The tab always lands last in the target space. Drag it in the tab bar to reorder it.
- Only spaces on the same machine. Herdr cannot place a terminal on another machine.
- The window shows the target space after the move. The move takes a fraction of a second; a space you pick in that moment can get the tab instead, because Herdr places it in the shown space.
- The target space must exist. The popup does not make a new space.

## Troubleshooting

- **The key does nothing.** Search `~/.config/herdr-app/keys.json` for `cmd-shift-m`: another binding may use it. Check `herdr-app status` for errors.
- **A terminal disappeared after a failed move.** Open the mod once (`Cmd+Shift+M` or the palette): it finishes a move whose process was killed. Or show the terminal by hand, with the address from the error toast:

  ```sh
  herdr-app do terminal.keep '{"terminal":"<address>"}'
  ```

- **"did not leave within 15 s".** Herdr did not take the tab's pane away. If the tab disappears later, open the mod again: it shows the terminal.
- **After a Herdr upgrade.** Run `herdr-app check ~/.config/herdr-app/mods/move-tab` and check `herdr-app status` for errors. If Herdr adds `tab.move` into another space, this mod is no longer needed.

## Test

`node test/live.mjs` moves tabs in the running app. It makes its own spaces named `zz-move-test-*` with counter terminals, refuses to touch anything else, closes its spaces at the end, and puts the shown space, tab and pane back. It also moves the active tab through the real menu path, with a test mod (`zz-move-test-menu`) it installs and removes, and fails when a move view is left open. With the `reopen-tab` tracker running, it also checks that a moved tab is not recorded there as closed and a closed one is, once, and puts the reopen-tab stack back as it was, also after Ctrl-C. Until the stack is read back, a copy stays in `mods/zz-move-test-stack/before.json` of the app folder; a run that could not put it back keeps that folder and says how to use it, and the next run refuses to start while it exists. It prints one `PASS` or `FAIL` line per check and a summary line. Each run leaves the closed test spaces in Herdr's list of recent spaces.

`node test/overrides.mjs` tests the popup, the move runner (against a fake `herdr-app`, including its failure paths) and the right-click menu offline: the menu rows, and `apply.mjs` build, check, rebuild and remove in temporary Herdr homes made from the installed Herdr and, when `HERDR_SRC` names a clone of herdrdev/herdr-app, from its source tags. It never touches your Herdr folder. It needs Node.js 22.15 or newer (`module.registerHooks`).

## Uninstall

1. If you built the right-click menu: `node overrides/apply.mjs --remove`.
2. Delete `~/.config/herdr-app/mods/move-tab/`.
3. Remove the `cmd-shift-m` line from `~/.config/herdr-app/keys.json`.

## Status

Tested on Herdr 0.1.18 and 0.1.20 / macOS with the live test. The right-click menu is built and checked on 0.1.20; the live test opens it with the space list beside it (screenshot) and moves the active tab through the same code as a click on a space. Not yet verified: a real right-click, the hover and grace timers and the keys by a person, and the list on the left near the window's right edge.

## Credits

The look of the space list follows the **Move to List** submenu of [AlexJoom/herdr-space-lists](https://github.com/AlexJoom/herdr-space-lists) (`space-groups/menu.js`, Apache-2.0): the current item with a check mark in the accent color in place of its icon, the cursor on it when the list opens, and a line above the last action row.

## License

Apache-2.0. See [`LICENSE`](../LICENSE). Herdr is also Apache-2.0; the files `apply.mjs` generates are copies of your installed Herdr's files, and each one starts with a comment naming its Herdr version, its source mod and the changes made.
