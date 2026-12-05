# herdr-mods

Three small mods for your own Herdr window. `Cmd+Shift+M` moves the current tab to another space, and the program in it keeps running. `Cmd+Shift+T` reopens the tab you closed last, in the same space and folder, and continues its Claude Code session. A Cmd-click on `/fin`, `/sms` or `/smsc` in the jira-pane status line types that command into the Claude Code prompt. Each mod is one folder under `mods/`: take only the ones you want.

![The tab menu with "Move to space" and the list of spaces beside it, the tab's own space checked](preview.png)

## What it contains

| Folder | What you get | Brief |
|---|---|---|
| `mods/move-tab/` | `Cmd+Shift+M` opens a popup with the spaces, the tab's own one checked. The tab goes last into the space you pick, with its name; Herdr shows that space. An optional right-click row "Move to space" shows the same list beside the tab menu. | [mods/move-tab/RECIPE.md](mods/move-tab/RECIPE.md) |
| `mods/reopen-tab/` | `Cmd+Shift+T` reopens the last closed tab, with its name and folder. For a Claude Code tab it types `claude --resume <session-id>`. It keeps the last 20 closed tabs. | [mods/reopen-tab/RECIPE.md](mods/reopen-tab/RECIPE.md) |
| `mods/jira-pane-links/` | Cmd-click on `/fin`, `/sms` or `/smsc` in the jira-pane segment types the command into that session's prompt, without Enter. | [docs/jira-pane-links.md](docs/jira-pane-links.md) |

`keys.json` holds the keys that `move-tab` and `reopen-tab` expect.

## Install

1. Copy each mod folder you want from `mods/` to `~/.config/herdr-app/mods/` (`$HERDR_APP_HOME/mods/` if you set it). If the name is taken, rename the new folder.
2. Merge the `global` section of `keys.json` into yours: `cmd-shift-m` is `mod.open:move-tab`, `cmd-shift-t` is `reopen-tab.reopen`. Ask before you replace a key that is in use. `jira-pane-links` needs no key.
3. Run `herdr-app check ~/.config/herdr-app/mods/<name>` for each mod.
4. Do the steps of each mod's guide:
   - `reopen-tab`: start its tracker once from the palette (**Reopen closed tab: start tracker**), and add the Claude Code hook from `extras/claude-code/` for resume. See [docs/reopen-tab.md](docs/reopen-tab.md).
   - `move-tab`: the right-click row is optional. `node overrides/apply.mjs` builds it from a checkout of this repo. See [docs/move-tab.md](docs/move-tab.md#right-click-menu-optional).
   - `jira-pane-links`: reload the Claude Code session. See [docs/jira-pane-links.md](docs/jira-pane-links.md).

Before you add them: no mod reaches the network. `move-tab` runs `/bin/sh` with `herdr-app do` and keeps move records in `$TMPDIR/herdr-move-tab-<uid>/`. `reopen-tab` runs `herdr-app do`, `hc`, `/bin/sh`, `/bin/test` and `/bin/sleep`, and reads herdr-core's `~/.local/state/herdr-core/default/terminals.json`. `jira-pane-links` runs `hc keys`.

## Watch out

- Built and tested on Herdr 0.1.20 on macOS.
- The right-click row is a patched copy of Herdr's own menu, tab bar and `main` layout. Run `node overrides/apply.mjs` again after each Herdr upgrade.
- A layout switch closes kept windows, the `reopen-tab` tracker too. Start it again from the palette.

## Done when

- `herdr-app check` passes for each mod you copied.
- `Cmd+Shift+M`, then a space: the tab is last in that space, and the program in it still runs.
- `herdr-app status` lists `reopen-tab` under `overlays` with `"errors": []`. Close a tab, press `Cmd+Shift+T`: it is back in the same space and folder.
- A Cmd-click on `/fin` in the jira-pane segment puts `/fin` in that prompt and does not send it.
- `node test/reopen-tab.mjs`, `node test/jira-pane-links.mjs` and `node test/overrides.mjs` print `PASS`.
