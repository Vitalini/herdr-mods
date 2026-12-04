# Move tab to space

`Cmd+Shift+M` opens a popup that lists the other spaces. Picking one moves the active tab there. The program in the tab keeps running (same terminal, same process), the tab keeps its name and lands last in the picked space, and Herdr shows that space with the tab active.

## What you see

- A popup at the top of the window, 520 px wide. Title: "Move «tab» from «space» to…". Under it a filter field ("Move to space…") and one row per target space with its tab count ("1 tab", "3 tabs").
- Type to filter by space name. Up/Down select (wrapping), Enter or a click moves, Esc closes. The key or the palette entry again also closes it.
- When the tab is the only one in its space, the first Enter shows: "«Space» has no other tab and will close. Press Enter again to move the tab and close the space." Any other key cancels that question.
- While the move runs, the popup shows "Moving to «space»…" and ignores Up/Down/Enter. Then it closes.
- Instead of the list, one line when nothing can move: "No tab to move.", "Only a tab with one terminal pane can move. Close its other panes first.", or "No other space on this machine." Enter shows the same text as a toast and closes the popup.
- Toasts:
  - "Nothing moved" (warning) when the pane did not go away within 5 s.
  - "Move tab failed" (error) with the error text. When the terminal is left without a pane, the text names it and the command that shows it again: `herdr-app do terminal.keep '{"terminal":"<address>"}'`.
  - "Finished an interrupted move" (info) and "Interrupted move" (warning, the terminal has ended) when the popup opens and finds a move left behind.
  - "Move tab: recovery failed" (error) with the error text.

## How it behaves

- Source: `focused().tab`. Its space, from `spaces()`. Its panes, from `panes()` filtered by tab.
- Refuse when the tab has more than one pane, or its only pane is a mod pane (`terminal: null`). The app gives no split geometry, so splits cannot be rebuilt, and a mod pane cannot be parked.
- Targets: every other space whose `machine` equals the source space's (`null` for this computer), in space order. `terminal.keep` places a terminal only on its own machine.
- Move, in order:
  1. If a pending record is there, do not start ("Nothing moved": another move has not finished). Else save it in `shared("move-tab.pending")`: `{terminal, from_space, to_space, tab_name, tab_named, pane_name, at}`. `at` is renewed before each wait; a record younger than 15 s belongs to a running move.
  2. `terminal.park {terminal}`. Poll `panes()` every 100 ms, for up to 5 s, until no pane shows the terminal. If it is still shown: toast "Nothing moved" and stop; the record stays and the next open clears it.
  3. `space.select {id: target}`. If that fails or the target is gone, select the source space instead; if that is gone too, select nothing (the shown space is used).
  4. `terminal.keep {terminal}`. Poll for up to 5 s until the terminal has a pane. If not, or if `terminal.keep` fails, do step 3 and 4 once more. If it still has no pane, throw the error with the address and the `terminal.keep` command; the record stays.
  5. `tab.rename {id: <new tab>, name}`: the old name when the tab was named, else `""` (called by its number again). `terminal.keep` names the new tab after the terminal, so this rename always runs.
  6. `pane.rename {pane, name}` when the pane had a name. `tab.select {id}` and `pane.focus {pane}`.
  7. Clear the record.
- The last tab of a space: parking its pane closes the tab, and an empty space closes too. The move runs only after the second Enter; the move function refuses a last tab without that flag.
- A move that stops short sets the record's `at` to 0: it is no longer running, so the next open repairs it at once.
- Recovery, each time the popup opens, before anything else: no record, nothing to do. A record younger than 15 s: leave it, and do not move ("has not finished"). The terminal has a pane: put the names back (step 5 and the pane rename; a keep may have landed before its rename) and clear the record. The terminal still runs without a pane: steps 3 to 7 with the record. The terminal has ended: clear the record and toast.
- Before the move, read the tab and the spaces again: a tab that became its space's last one since the popup opened asks first, and a gone target is refused. A click on a space row never confirms closing a space; the confirm line has its own "Move and close «Space»" row.

## Built from

- **Mod** `mods/move-tab/`: `mod.json` with `"place": "none"`, an `overlay` of `kind: "popup"` (`at: "top"`, `offset: 40`, `width: 520`, `height: 0.6`) and one palette entry `{"title": "Move tab to space…", "command": "mod.open", "args": {"name": "move-tab"}, "words": "move tab space transfer"}`.
- **Key**: `"cmd-shift-m": "mod.open:move-tab"` in the `global` section of `keys.json`. `mod.open` toggles, so the key also closes the popup.
- **`move.js`**: the move, with no `herdr` import. It gets its effects as arguments: run a command and return the reply, find a terminal's pane and tab, check that a space exists, check that a terminal still runs, sleep, load and save the record. It exports `inspect(spaces, panes, tabId)`, `moveTab(deps, source, target, {closeSource})` and `recover(deps)`.
- **`main.js`**: one view class, the popup. It passes the app's versions of the effects: `exec("herdr-app", ["do", name, JSON.stringify(args)])` (because `run()` returns nothing, and the move needs errors and replies), `panes()`, `spaces()`, `terminals()` (`state === "live"`), `cx.sleep`, `shared`/`setShared`.
- **herdr**: `checking`, `props`, `closeOverlay`, `notify`, `exec`, `focused`, `spaces`, `panes`, `terminals`, `theme`, `shared`, `setShared`. **gpui-base**: `v_flex`, `h_flex`, `InputState`, `Input`.
- **Test** `test/live.mjs`: runs the same `move.js` from Node against the running app, with `herdr-app do`, `herdr-app ls`, `hc get`, `hc read` and a JSON file as the record store.

## Watch out

- A popup copy dies 250 ms after it closes, and Esc or the key can close it during a move. Keep the move's state in the shared record, not in the copy.
- Each `herdr-app do` call returns after the app has taken the command, so `terminal.keep` sees the target space as shown. `terminal.park` and `terminal.keep` finish in the background: poll for the pane.
- `terminal.keep` marks the new tab as named, after the terminal's address. Rename it, with `""` for a tab that had no name.
- Parking the last tab of the shown space shows another space at once. The `space.select` right after fixes the end state.
- `herdr-app check` runs `init` for real: return early when `checking()` is true. Create the focus handle before that return, because `render` uses it.
- Wrap the whole move in try/catch. A rejected `exec` otherwise ends the task without a toast.
- `herdr-app ls` shows no pane names and no `named` flag for tabs. A Node test cannot read a pane name back.
- A `reopen-tab` mod that diffs tabs records the park as a closed tab.

## Right-click menu (optional layer)

- **Menu.** A tab right-click shows one more row, "Move to space ▸", before "Close", when another space on the same machine exists. Never one row per space: there may be hundreds. A click, or the pointer resting on the row for 300 ms (`on_hover` starts a `cx.timer.after`, leaving the row cancels it), opens a second menu at the pointer (a `popup` without `at`), 200 px wide. Its first row is "‹ Back", which opens the tab menu for the same tab again (`props: {tab: "tab", target: {id, space}}`, as the tab bar does). Then one row per other space in space order, labels cut to 24 characters with "…". Up to 8 space rows, Back not counted; with more than 8 spaces the 8th is "More…", which opens the popup's picker for that tab.
- **Icons.** Herdr's menu gives unknown commands the terminal icon, so the move rows draw their own from `mods/workspace-chrome/`: `folder` for "Move to space ▸" and every space, `chevron-left` for Back, `search` for "More…".
- **Hand-off.** A space row closes the menu and opens the `move-tab` popup with `props: {tab, to}`. The popup moves that tab at once, shows the refusal as a toast and closes, or asks first for a last tab ("Move and close «Space»", Enter confirms, Esc cancels). With `props: {tab}` and no `to` it is the picker for that tab. It closes itself with `closeOverlay` only when `props().overlay` is set.
- **`menuEntries(spaces, tabId, max = 8)`** in `move.js`: the space-list rows `[{label, args: {tab, to?}}]`, with the same target rule as `inspect`. `overrides/move-tab-menu.js` turns it into menu items: `moveItems(target)` (the one row, args `{tab, list: true}`), `spaceItems(target)` (Back with args `{tab, back: true}`, then the list), `openMove(args)` (`list` opens `menu-move-tab` with `props: {tab: "move-tab", target: {id}}` and a height of 31 px per row + 10; `back` opens it with the tab menu's props; otherwise the popup), `hoverMove(menu, item, hovered, cx, open)` (the 300 ms timer, kept on the menu view) and `moveIcon(args)`.
- **Overrides, not edits.** Herdr restores any edited shipped file at start, so `overrides/apply.mjs` writes copies under new names: `mods/menu-move-tab/`, `mods/<tab bar>-move-tab/` and `layouts/main-move-tab.json`, then runs `layout.switch` to it. It checks every source file's FNV-1a 64 against `installed.json`, applies anchored string replacements from `overrides/patches.mjs` (each anchor must match exactly once), runs `herdr-app check` on every copy before the swap, and records the version and fingerprints in `mods/menu-move-tab/overrides.json`. `--check` compares them, `--remove` switches back to `main` and deletes only what it made.
- **Menu patch:** import `moveItems`, `spaceItems`, `openMove`, `hoverMove`, `moveIcon`; `menuIcon` returns `moveIcon(args)` for `move-tab` rows; each row's `on_click` is followed by an `on_hover` that calls `hoverMove`; `...moveItems(tg)` before the tab "Close" row; a `case "move-tab": return spaceItems(tg);` kind in `items()`; `if (it[1] === "move-tab") openMove(it[2]); else` before the `worktree` branch of `choose()`. **Tab bar patch:** its right-click opens `menu-move-tab` instead of `menu`. **Layout:** the node that uses the tab bar uses the copy.
- **Stale copies.** After an upgrade the first tab right-click compares the build version with `updates().app.version` and toasts once per version (`shared("move-tab.stale-warned")`): run `node overrides/apply.mjs`.
- **Watch out:** a mod opened as a tab starts only when that tab is shown, so a live probe must show it. A layout switch closes kept windows of other mods (they are kept per layout); the script says so when it switches. Herdr learns of new mod folders from file events a moment later: wait before `layout.switch`, then read `herdr-app status` until it shows no error for the copies. Never replace a mod or layout under the generated names that has no `cloned_from`. `Ctrl+Shift+L` (`layout.switch`, cycles layouts) is the way back when a copy fails to load.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/move-tab` passes.
- `herdr-app do mod.open --name move-tab` shows the popup with the other spaces, `herdr-app status` lists `move-tab` under `overlays` with `"errors": []`, and a second call closes it.
- `node test/overrides.mjs` prints `PASS`; `node overrides/apply.mjs --check` prints `OK <version>` and a second build prints `unchanged`.
- `node test/live.mjs` prints `PASS`: a named and an unnamed tab move with the same pid and a counter that goes on, the names come back, the source space keeps its other tabs, a last tab moves only with the confirm flag, a tab with a split is refused, and a left-behind record is recovered into the target space, or into the source space when the target is gone.
