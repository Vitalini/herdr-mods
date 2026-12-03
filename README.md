# herdr-move-tab

A [Herdr](https://herdr.dev) mod: `Cmd+Shift+M` moves the tab you are looking at to another space. The program in it keeps running: same process, same output, nothing restarts. A Claude Code session in it keeps working.

The tab keeps its name and lands as the last tab of the space you pick. Herdr then shows that space, with the moved tab active.

Herdr has no built-in way to move a tab to another space yet: `tab.move` only reorders tabs inside one space. The request is open: [herdrdev/herdr-app#192](https://github.com/herdrdev/herdr-app/issues/192).

## Contents

| Path | What it is |
|---|---|
| `mods/move-tab/` | The mod: `mod.json`, `main.js` (the popup) and `move.js` (the move). |
| `keys.json` | The one key the mod expects. |
| `RECIPE.md` | A brief to build the mod from scratch. |
| `test/live.mjs` | A test that moves tabs in the running app, in spaces it makes and closes itself. |

## Install

Option A, through your agent:

1. Give your coding agent in Herdr the link `herdr.dev/mods/Vitalini/herdr-move-tab` (or `https://github.com/Vitalini/herdr-move-tab`) and ask it to add the mod. Herdr's `AGENTS.md` tells it how.

Option B, by hand:

1. Copy the mod folder:

   ```sh
   git clone https://github.com/Vitalini/herdr-move-tab.git /tmp/herdr-move-tab
   cp -R /tmp/herdr-move-tab/mods/move-tab ~/.config/herdr-app/mods/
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
2. The popup lists the other spaces on the same machine, with their tab counts. Type to filter, use Up and Down, press Enter. Esc, or the key again, closes it without a change.
3. If the tab is the only one in its space, the space closes when the tab leaves. The popup asks first: press Enter a second time to move the tab and close the space.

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
- Keeps one record while a move runs, in Herdr's shared state, key `move-tab.pending` (`~/.config/herdr-app/shared.json`). The record is cleared when the move ends.
- No network.

## How it works

Herdr runs every terminal in herdr-core, apart from the window. The mod takes the tab's pane away (`terminal.park`: the terminal keeps running), shows the target space (`space.select`), and gives the terminal a pane there again (`terminal.keep`: a new last tab in the shown space). Then it puts the tab name and the pane name back. The whole move takes a fraction of a second.

## Platforms

- macOS: tested.
- Linux: expected to work, not tested.
- Windows: not tested.

## Limits

- One pane per tab. A tab with splits, or with a mod pane, is not moved; a toast says why. Close the other panes first.
- The tab always lands last in the target space. Drag it in the tab bar to reorder it.
- Only spaces on the same machine. Herdr cannot place a terminal on another machine.
- The window shows the target space after the move.
- The target space must exist. The popup does not make a new space.
- With the `reopen-tab` mod also running, a moved tab is recorded there as a closed tab. Its Reopen key later opens a plain shell in the old space for it.

## Troubleshooting

- **The key does nothing.** Search `~/.config/herdr-app/keys.json` for `cmd-shift-m`: another binding may use it. Check `herdr-app status` for errors.
- **A terminal disappeared after a failed move.** Open the mod once (`Cmd+Shift+M` or the palette): it finishes an interrupted move first. Or show the terminal by hand, with the address from the error toast:

  ```sh
  herdr-app do terminal.keep '{"terminal":"<address>"}'
  ```

- **"Nothing moved".** The tab's pane did not go away within 5 seconds. Nothing changed; try again.
- **After a Herdr upgrade.** Run `herdr-app check ~/.config/herdr-app/mods/move-tab` and check `herdr-app status` for errors. If Herdr adds `tab.move` into another space, this mod is no longer needed.

## Test

`node test/live.mjs` moves tabs in the running app. It makes its own spaces named `zz-move-test-*` with counter terminals, refuses to touch anything else, closes its spaces at the end, and puts the shown space, tab and pane back. It prints one `PASS` or `FAIL` line per check and a summary line. Each run leaves the closed test spaces in Herdr's list of recent spaces.

## Uninstall

1. Delete `~/.config/herdr-app/mods/move-tab/`.
2. Remove the `cmd-shift-m` line from `~/.config/herdr-app/keys.json`.

## Status

Tested on Herdr 0.1.18 / macOS with the live test. Not yet verified: a real key press, by a person, in daily use.

## License

Apache-2.0. See `LICENSE`.
