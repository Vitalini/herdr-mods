# Tab status

A tab says what it needs from you. A Claude Code session, or you from the right-click menu, marks a tab "Waits for you", "Ready to merge" or "Done". A square left of the tab name shows it, a "Ready N · Waits N" chip counts the marked tabs of all spaces, and `Cmd+Shift+R` lists them; Enter opens one.

## What you see

- **Mark.** An 8 px square with 2 px corners left of the tab name: wait filled in `ansi3`, ready filled in `ansi2`, done a 1 px outline in `muted`. Tooltips "Waits for you", "Ready to merge", "Done, can close". Herdr's own status dot and spinner stay right of the name.
- **Menu row.** "Status ▸" between "New tab" and "Move to space ▸", for any tab on this computer. Beside the menu, in the same frameless popup: Waits for you, Ready to merge, Done, and "Clear" under a rule while a state is set. A check on the current state, the state's square on the others, an x on Clear.
- **Chip.** "Ready N · Waits N" (compact: "N · N") with the squares, left of the "Sleeping N" chip, in the look of the panel buttons. Counts over all spaces; a part at zero is left out; none: nothing. Tooltip "Marked tabs in all spaces: …".
- **List.** A frameless popup at the top, 40 px down, 520 px wide, up to 60% high. Groups "Waits for you" and "Ready to merge"; rows 44 px with the square, `Space / Tab` and the agent's title (the first pane title that is not the tab's name). Done tabs are not listed. Empty: "No tab waits for you".

## How it behaves

- **Label.** The state is the core label `tab-status=wait|ready|done` on a terminal; any other value is no state. A tab's state is the most urgent among its terminals (wait > ready > done). No tab id is stored, so a moved tab keeps its mark and a closed tab needs no cleanup.
- **Set.** A session runs `[ -z "$HC_TERMINAL_ID" ] || hc label "$HC_TERMINAL_ID" tab-status=<value>`; `tab-status=` clears. The menu pick, read at the pick, puts `tab-status=<value>` on one terminal of the tab (its Claude pane, else the focused pane) and `tab-status=` on the others, so the session's prompt hook clears it; Clear clears every terminal; a failed call shows a toast.
- **Live.** The core sends a `labels` event, Herdr updates `terminals()`, and the mark, chip and list render again. No timer, no poll.
- **List keys.** Up/Down wrap, Enter or a click runs `space.select` and `tab.select` for the tab as it is now, then closes; a tab closed meanwhile gives the toast "That tab is closed." and the list stays. Esc or a press outside closes. On close the list writes `shared("tab-status.closed-at")`; a chip click within 300 ms of it does not open the list again.
- **Clear on prompt.** `extras/claude-code/tab-status-clear.sh`, a `UserPromptSubmit` hook: with `HC_TERMINAL_ID` set and `hc` on PATH it starts `hc label "$HC_TERMINAL_ID" tab-status=` in the background, prints nothing and exits 0.

## Built from

- **Mod** `mods/tab-status/`: `mod.json` with `"place": "none"`, the popup overlay and the palette entry "Tab status…". `main.js`: one view. `status.js`: `VALUES`, `parse`, `tabStatus`, `marked`, `counts`, `labelArgs`, `setTabStatus`, `markEl`.
- **Overrides**: `overrides/tab-status-menu.js` (`statusItems`, `statusRows`, `pickStatus`; adds its side list to the `SIDES` registry of `move-tab-menu.js`) and `overrides/tab-status-bar.js` (`statusMark`, `statusWidth`, `statusChip`), copied with `status.js` by `overrides/apply.mjs` when `mods/tab-status/mod.json` exists. Menu hunks: the import, `...statusItems(tg)` before `...moveItems(tg)`, the row's icon and chevron. Tab-bar hunks (`sheet-tabs` only): the import, the mark before the name, `- statusWidth(compact)` in the tab room, the chip before the Sleeping chip. `overrides.json` records `features.status_row` and `features.status_chip`; `--check` says STALE when they no longer match.
- **Key**: `"cmd-shift-r": "mod.open:tab-status"`.
