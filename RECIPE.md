# Move tab to space

`Cmd+Shift+M` opens a popup that lists the other spaces. Picking one moves the active tab there. The program in the tab keeps running (same terminal, same process), the tab keeps its name and lands last in the picked space, and Herdr shows that space with the tab active.

## What you see

- A popup at the top of the window, 520 px wide. Title: "Move «tab» from «space» to…". Under it a filter field ("Move to space…") and one row per target space with its tab count ("1 tab", "3 tabs").
- Type to filter by space name. Up/Down select (wrapping), Enter or a click moves, Esc closes. The key or the palette entry again also closes it.
- When the tab is the only one in its space, the first Enter shows: "«Space» has no other tab and will close. Press Enter again to move the tab and close the space." Any other key cancels that question.
- A pick closes the popup at once. The move goes on without it; nothing is shown in between.
- Instead of the list, one line when nothing can move: "No tab to move.", "Only a tab with one terminal pane can move. Close its other panes first.", or "No other space on this machine." Enter shows the same text as a toast and closes the popup.
- Only a failure shows something: a "Move tab" error toast per failure, shown by the popup (a failed move opens it). The texts: the tab is back in its source space, or in the space that was shown; the terminal has ended; the tab did not leave within 15 s; or the terminal runs without a pane, with the command that shows it again: `herdr-app do terminal.keep '{"terminal":"<address>"}'`.

## How it behaves

- Source: `focused().tab`. Its space, from `spaces()`. Its panes, from `panes()` filtered by tab.
- Refuse when the tab has more than one pane, or its only pane is a mod pane (`terminal: null`). The app gives no split geometry, so splits cannot be rebuilt, and a mod pane cannot be parked.
- Targets: every other space whose `machine` equals the source space's (`null` for this computer), in space order. `terminal.keep` places a terminal only on its own machine.
- Move: the popup or the menu starts the runner (below) with `exec("/bin/sh", ["-c", RUNNER, "move-tab", "move", terminal, from, to, tabNameJSON, paneNameJSON], {timeout: 120000})` and does not wait for it. The runner, in one process:
  1. Makes `/tmp/herdr-move-tab/<terminal>.lock/` with its pid and arguments. If it exists and its pid is alive, exit 3: the same move was asked twice. Then takes `run.lock` (one runner at a time) and first finishes moves whose runner died (the sweep).
  2. `terminal.park {terminal}`, then polls `herdr-app ls` every 100 ms until no pane shows the terminal (up to 15 s; else a failure note, and the record stays for the next sweep).
  3. For the target, then the source space, then the shown space: `space.select`, `terminal.keep`, poll up to 5 s for a pane. "no running terminal" ends it ("has ended").
  4. Finds the new pane's tab and space in `herdr-app ls`. `tab.rename {id, name}`: the old name when the tab was named, else `""` (called by its number again). `pane.rename` when the pane had a name. `tab.select`, `pane.focus`.
  5. Not in the target: a note in `/tmp/herdr-move-tab/failed`, then `herdr-app do mod.open '{"name":"move-tab"}'`. Removes the lock.
- The last tab of a space: parking its pane closes the tab, and an empty space closes too. The move runs only after the second Enter; the move function refuses a last tab without that flag.
- Sweep (`RUNNER sweep`), each time the popup opens: for every lock whose pid is dead, steps 3 to 5 with its arguments; then print the failure notes and delete them. The popup toasts each line, and closes when it was opened only for them.
- Before the move, read the tab and the spaces again: a tab that became its space's last one since the popup opened asks first, and a gone target is refused. A click on a space row never confirms closing a space; the confirm line has its own "Move and close «Space»" row.

## Built from

- **Mod** `mods/move-tab/`: `mod.json` with `"place": "none"`, an `overlay` of `kind: "popup"` (`at: "top"`, `offset: 40`, `width: 520`, `height: 0.6`) and one palette entry `{"title": "Move tab to space…", "command": "mod.open", "args": {"name": "move-tab"}, "words": "move tab space transfer"}`.
- **Key**: `"cmd-shift-m": "mod.open:move-tab"` in the `global` section of `keys.json`. `mod.open` toggles, so the key also closes the popup.
- **`move.js`**: no `herdr` import. `inspect(spaces, panes, tabId)`, `menuEntries`, the `RUNNER` shell script (`String.raw`, POSIX sh, uses only `herdr-app ls` and `herdr-app do`), `runnerArgs(mode, source, to)` and `RUN_LIMIT`.
- **`main.js`**: one view class, the popup: picker, last-tab confirm, error line; starts the runner and closes; runs the sweep on open.
- **herdr**: `checking`, `props`, `closeOverlay`, `notify`, `exec`, `focused`, `spaces`, `panes`, `theme`. **gpui-base**: `v_flex`, `h_flex`, `InputState`, `Input`.
- **Tests**: `test/overrides.mjs` runs the runner against a fake `herdr-app` (`test/fake-herdr-app.mjs`). `test/live.mjs` runs it against the running app with its own record folder (`HERDR_MOVE_TAB_DIR`, which also stops the failure popup), and drives the real menu path with a test mod (`test/menu-probe`) that closes itself and calls the menu's `openMove()`, as the space list does.

## Watch out

- Never run a move inside a view. A host call (`exec`, `cx.sleep`) belongs to the view that is current when it is made, and Herdr cancels it, without settling the promise, when that view goes. Promise steps queued outside a host callback run when the next view renders, inside that view: an `exec` reached that way from a popup's `init` belonged to the closing menu or to the moved pane's header, and the move stopped after the park. The runner process starts synchronously at `exec` and does not need the promise. A view that must call the host from `init` awaits `cx.sleep(0)` first, so its work runs as its own.
- Each `herdr-app do` call returns after the app has taken the command, so `terminal.keep` sees the target space as shown. `terminal.park` and `terminal.keep` finish in the background: poll for the pane.
- `terminal.keep` marks the new tab as named, after the terminal's address. Rename it, with `""` for a tab that had no name.
- Parking the last tab of the shown space shows another space at once. The `space.select` right after fixes the end state.
- `herdr-app check` runs `init` for real: return early when `checking()` is true. Create the focus handle before that return, because `render` uses it.
- `exec` kills its program after 30 s unless `timeout` says more; a closed view does not kill it.
- `mod.open` toggles: a failed move closes a move-tab popup that is open at that moment instead of opening one. The failure note waits for the next open.
- `herdr-app ls` shows no pane names and no `named` flag for tabs. A Node test cannot read a pane name back.
- A `reopen-tab` mod that diffs tabs records the park as a closed tab.

## Right-click menu (optional layer)

- **Menu.** A tab right-click shows one more row, "Move to space ▸", before "Close", when another space on the same machine exists. Never one row per space: there may be hundreds. A click, or the pointer resting on the row for 300 ms (`on_hover` starts a `cx.timer.after`, leaving the row cancels it), opens a second menu at the pointer (a `popup` without `at`), 200 px wide. Its first row is "Back", which opens the tab menu for the same tab again (`props: {tab: "tab", target: {id, space}}`, as the tab bar does). Then one row per other space in space order, labels cut to 24 characters with "…". Up to 8 space rows, Back not counted; with more than 8 spaces the 8th is "More…", which opens the popup's picker for that tab.
- **Icons.** Herdr's menu gives unknown commands the terminal icon, so the move rows draw their own from `mods/workspace-chrome/`: `folder` for "Move to space ▸" and every space, `chevron-left` for Back, `search` for "More…".
- **Hand-off.** A space row closes the menu and starts the runner for that tab: no popup. A split tab gets the refusal as a toast. A space's last tab opens the `move-tab` popup with `props: {tab, to}`, which asks first ("Move and close «Space»", Enter confirms, Esc cancels). With `props: {tab}` and no `to` the popup is the picker for that tab. It closes itself with `closeOverlay` only when `props().overlay` is set.
- **Once.** `chooseOnce(menu)` runs first in the menu's `choose()`: it cancels a pending hover timer and ignores a second choice, so a hover and a click never open two lists or start two moves.
- **`menuEntries(spaces, tabId, max = 8)`** in `move.js`: the space-list rows `[{label, args: {tab, to?}}]`, with the same target rule as `inspect`. `overrides/move-tab-menu.js` turns it into menu items: `moveItems(target)` (the one row, args `{tab, list: true}`), `spaceItems(target)` (Back with args `{tab, back: true}`, then the list), `openMove(args)` (`list` opens `menu-move-tab` with `props: {tab: "move-tab", target: {id}}` and a height of 31 px per row + 10; `back` opens it with the tab menu's props; `to` starts the move as above; otherwise the picker), `hoverMove(menu, item, hovered, cx, open)` (the 300 ms timer, kept on the menu view) and `moveIcon(args)`.
- **Overrides, not edits.** Herdr restores any edited shipped file at start, so `overrides/apply.mjs` writes copies under new names: `mods/menu-move-tab/`, `mods/<tab bar>-move-tab/` and `layouts/main-move-tab.json`, then runs `layout.switch` to it. It checks every source file's FNV-1a 64 against `installed.json`, applies anchored string replacements from `overrides/patches.mjs` (each anchor must match exactly once), runs `herdr-app check` on every copy before the swap, and records the version and fingerprints in `mods/menu-move-tab/overrides.json`. `--check` compares them, `--remove` switches back to `main` and deletes only what it made.
- **Menu patch:** import `moveItems`, `spaceItems`, `openMove`, `hoverMove`, `moveIcon`, `chooseOnce`; `if (!chooseOnce(this)) return;` first in `choose()`; `menuIcon` returns `moveIcon(args)` for `move-tab` rows; each row's `on_click` is followed by an `on_hover` that calls `hoverMove`; `...moveItems(tg)` before the tab "Close" row; a `case "move-tab": return spaceItems(tg);` kind in `items()`; `if (it[1] === "move-tab") openMove(it[2]); else` before the `worktree` branch of `choose()`. **Tab bar patch:** its right-click opens `menu-move-tab` instead of `menu`. **Layout:** the node that uses the tab bar uses the copy.
- **Stale copies.** After an upgrade the first tab right-click compares the build version with `updates().app.version` and toasts once per version (`shared("move-tab.stale-warned")`): run `node overrides/apply.mjs`.
- **Watch out:** a mod opened as a tab starts only when that tab is shown, so a live probe must show it. A layout switch closes kept windows of other mods (they are kept per layout); the script says so when it switches. Herdr learns of new mod folders from file events a moment later: wait before `layout.switch`, then read `herdr-app status` until it shows no error for the copies. Never replace a mod or layout under the generated names that has no `cloned_from`. `Ctrl+Shift+L` (`layout.switch`, cycles layouts) is the way back when a copy fails to load.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/move-tab` passes.
- `herdr-app do mod.open --name move-tab` shows the popup with the other spaces, `herdr-app status` lists `move-tab` under `overlays` with `"errors": []`, and a second call closes it.
- `node test/overrides.mjs` prints `PASS`; `node overrides/apply.mjs --check` prints `OK <version>` and a second build prints `unchanged`.
- `node test/live.mjs` prints `PASS`: three menu-path moves of the active tab land in the target with no move view left open; a named and an unnamed tab move with the same pid and a counter that goes on, the names come back, the source space keeps its other tabs, a last tab moves and its space closes, a tab with a split is refused, a killed runner's move is finished by the sweep, and a gone target puts the tab back in its source space. `LIVE_OLD_PATH=1` runs the menu case through the popup as the menu did up to 558742c; that fails with "the terminal has no pane".
