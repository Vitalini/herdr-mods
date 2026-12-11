# herdr-mods

Six small mods for your own Herdr window. `Cmd+Shift+M` moves the current tab to another space, and the program in it keeps running. `Cmd+Shift+T` reopens the tab you closed last, in the same space and folder, and continues its Claude Code session. Right-click a Claude Code tab and choose "Sleep" to end its session and free its memory; a "Sleeping N" chip keeps it until you wake it into the same conversation. Cmd+R, F2, the right-click "Rename" row or a double-click on a tab opens the rename popup with the shown name in it, the caret at the end. A Cmd-click on `/fin`, `/sms` or `/smsc` in the jira-pane status line types that command into the Claude Code prompt. A Claude Code session marks its tab "waits for you", "ready to merge" or "done" with one `hc label` call; a square shows left of the tab name, a "Ready N · Waits N" chip counts them over all spaces, and `Cmd+Shift+R` lists them. Each mod is one folder under `mods/`: take only the ones you want.

![The tab menu with "Move to space" and the list of spaces beside it, the tab's own space checked](preview.png)

## What it contains

| Folder | What you get | Brief |
|---|---|---|
| `mods/move-tab/` | `Cmd+Shift+M` opens a popup with the spaces, the tab's own one checked. The tab goes last into the space you pick, with its name; Herdr shows that space. An optional right-click row "Move to space" shows the same list beside the tab menu. | [mods/move-tab/RECIPE.md](mods/move-tab/RECIPE.md) |
| `mods/reopen-tab/` | `Cmd+Shift+T` reopens the last closed tab, with its name and folder. For a Claude Code tab it types `claude --resume <session-id>`. It keeps the last 20 closed tabs. | [mods/reopen-tab/RECIPE.md](mods/reopen-tab/RECIPE.md) |
| `mods/sleep-tab/` | "Sleep" in a Claude Code tab's right-click menu ends the session and closes the tab; a "Sleeping N" chip at the right end of the space's tab row lists the sleeping tabs. A click previews one (folder, age, its last screen), "Wake" opens it last in its space and runs `claude --resume`. `Cmd+Shift+S` lists all spaces' sleeping tabs. Conversations are kept past Claude Code's 30-day cleanup. | [mods/sleep-tab/RECIPE.md](mods/sleep-tab/RECIPE.md) |
| `mods/rename-prefill/` | Cmd+R, F2, palette "Rename tab…", the right-click "Rename" row and a double-click on a tab open a rename popup that starts from the shown tab or space name, caret at the end, nothing selected. The same name changes nothing; an empty name clears it; more than 100 characters turns Save off. | [mods/rename-prefill/RECIPE.md](mods/rename-prefill/RECIPE.md) |
| `mods/tab-status/` | A status per tab in the `tab-status` label of its terminal: `wait`, `ready` or `done`, set by the session (`hc label "$HC_TERMINAL_ID" tab-status=ready`) or by the right-click row "Status". An 8 px square left of the tab name shows it; a "Ready N · Waits N" chip counts the marked tabs of all spaces; `Cmd+Shift+R` or a click on the chip lists them, and Enter opens one. A Claude Code hook clears the mark at each new prompt. | [mods/tab-status/RECIPE.md](mods/tab-status/RECIPE.md) |
| `mods/jira-pane-links/` | Cmd-click on `/fin`, `/sms` or `/smsc` in the jira-pane segment types the command into that session's prompt, without Enter. | [docs/jira-pane-links.md](docs/jira-pane-links.md) |

`keys.json` holds the keys that `move-tab`, `reopen-tab`, `sleep-tab`, `rename-prefill` and `tab-status` expect.

## Install

1. Copy each mod folder you want from `mods/` to `~/.config/herdr-app/mods/` (`$HERDR_APP_HOME/mods/` if you set it). If the name is taken, rename the new folder.
2. Merge the `global` section of `keys.json` into yours: `cmd-shift-m` is `mod.open:move-tab`, `cmd-shift-t` is `reopen-tab.reopen`, `cmd-shift-s` is `mod.open:sleep-tab`, `cmd-r` and `f2` are `mod.open:rename-prefill`, `cmd-shift-r` is `mod.open:tab-status`. Ask before you replace a key that is in use. `jira-pane-links` needs no key.
3. Run `herdr-app check ~/.config/herdr-app/mods/<name>` for each mod.
4. Do the steps of each mod's guide:
   - `reopen-tab`: start its tracker once from the palette (**Reopen closed tab: start tracker**), and add the Claude Code hook from `extras/claude-code/` for resume. See [docs/reopen-tab.md](docs/reopen-tab.md).
   - `move-tab`: the right-click row is optional. `node overrides/apply.mjs` builds it from a checkout of this repo. See [docs/move-tab.md](docs/move-tab.md#right-click-menu-optional).
   - `sleep-tab`: needs `move-tab`; then run `node overrides/apply.mjs`, which adds the "Sleep" row and the chip. See [docs/sleep-tab.md](docs/sleep-tab.md).
   - `rename-prefill`: for the "Rename" row and the double-click, run `node overrides/apply.mjs` (needs `move-tab`). See [docs/rename-prefill.md](docs/rename-prefill.md).
   - `tab-status`: for the "Status" row, the mark and the chip, run `node overrides/apply.mjs` (needs `move-tab`); add the Claude Code hook from `extras/claude-code/` to clear the mark at each prompt. See [docs/tab-status.md](docs/tab-status.md).
   - `jira-pane-links`: reload the Claude Code session. See [docs/jira-pane-links.md](docs/jira-pane-links.md).

Before you add them: no mod reaches the network. `move-tab` runs `/bin/sh` with `herdr-app do` and keeps move records in `$TMPDIR/herdr-move-tab-<uid>/`. `reopen-tab` runs `herdr-app do`, `hc`, `/bin/sh`, `/bin/test` and `/bin/sleep`, and reads herdr-core's `~/.local/state/herdr-core/default/terminals.json`. `sleep-tab` runs `hc read`, `hc label` (a kept `tab-status` mark, at wake), and `/bin/sh` with `pgrep`, `cp`, `mv`, `rm` and `touch`; it reads herdr-core's state file and Claude Code's `~/.claude/sessions/` and `~/.claude/projects/`, and writes only `~/.config/herdr-app/sleep-tab/` (mode 700: the last screens, conversation copies, list backups). `rename-prefill` runs only `tab.rename` and `space.rename`. `tab-status` runs `hc label` on the terminals of the tab you mark; its hook runs `hc label` on its own terminal. `jira-pane-links` runs `hc keys`.

## Watch out

- Built and tested on Herdr 0.1.20 on macOS; the overrides also build on 0.1.21.
- The right-click rows and the Sleeping chip are patched copies of Herdr's own menu, tab bar and `main` layout. Run `node overrides/apply.mjs` again after each Herdr upgrade, and after you add or remove `sleep-tab`, `rename-prefill` or `tab-status`.
- A layout switch closes kept windows, the `reopen-tab` tracker too. Start it again from the palette.

## Done when

- `herdr-app check` passes for each mod you copied.
- `Cmd+Shift+M`, then a space: the tab is last in that space, and the program in it still runs.
- `herdr-app status` lists `reopen-tab` under `overlays` with `"errors": []`. Close a tab, press `Cmd+Shift+T`: it is back in the same space and folder.
- A right-click on an idle Claude Code tab, "Sleep": the tab goes and the chip says "Sleeping 1". A click on the chip and a click on the row show the preview; "Wake" brings the tab back last in its space with the same conversation.
- Cmd+R on a named tab: the popup shows that name with the caret after its last letter.
- `hc label "$HC_TERMINAL_ID" tab-status=ready` in a tab: a green square shows left of its name and the chip says "Ready 1"; `Cmd+Shift+R` lists the tab, and Enter opens it.
- A Cmd-click on `/fin` in the jira-pane segment puts `/fin` in that prompt and does not send it.
- `node test/reopen-tab.mjs`, `node test/sleep-tab.mjs`, `node test/rename-prefill.mjs`, `node test/jira-pane-links.mjs`, `node test/tab-status.mjs` and `node test/overrides.mjs` print `PASS`.
