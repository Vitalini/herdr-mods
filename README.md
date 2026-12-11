# herdr-mods

Mods for [Herdr](https://herdr.dev), the terminal app. Each mod is one folder under `mods/`: install only the ones you want.

| Mod | What it does | Default key | Docs |
|---|---|---|---|
| `move-tab` | Moves the current tab to another space. The program in it keeps running. Optional right-click menu row "Move to space". | `Cmd+Shift+M` | [docs/move-tab.md](docs/move-tab.md) |
| `reopen-tab` | Reopens the tab you closed last, in the same space and folder. A Claude Code session in it continues with `claude --resume`. | `Cmd+Shift+T` | [docs/reopen-tab.md](docs/reopen-tab.md) |
| `sleep-tab` | Right-click a Claude Code tab, "Sleep": the session ends and frees its memory, and a "Sleeping N" chip in the space's tab row keeps the tab. The chip lists them with a preview; "Wake" continues the conversation in a new tab. | `Cmd+Shift+S` (all sleeping tabs) | [docs/sleep-tab.md](docs/sleep-tab.md) |
| `rename-prefill` | The rename popup starts from the tab's or space's shown name, the caret at the end. Cmd+R, F2, the right-click "Rename" row and a double-click on a tab open it. | `Cmd+R`, `F2` | [docs/rename-prefill.md](docs/rename-prefill.md) |
| `tab-status` | Marks a tab "waits for you", "ready to merge" or "done": a Claude Code session sets it with one `hc label` call, or you pick it in the right-click row "Status". A square left of the tab name shows it, a "Ready N · Waits N" chip counts the marked tabs of all spaces, and a list opens them. A Claude Code hook clears the mark at each new prompt. | `Cmd+Shift+R` (the list) | [docs/tab-status.md](docs/tab-status.md) |
| `jira-pane-links` | Cmd-click `/fin`, `/sms` or `/smsc` in the jira-pane status line to type it into that Claude Code prompt. | — | [docs/jira-pane-links.md](docs/jira-pane-links.md) |

## Contents

| Path | What it is |
|---|---|
| `mods/move-tab/`, `mods/reopen-tab/`, `mods/sleep-tab/`, `mods/rename-prefill/`, `mods/tab-status/`, `mods/jira-pane-links/` | The mods. Each folder is what you copy into `~/.config/herdr-app/mods/`. `move-tab`, `reopen-tab`, `sleep-tab`, `rename-prefill` and `tab-status` also hold a `RECIPE.md` (a brief to build the mod from scratch), the first three a `preview.png`; Herdr ignores both. |
| [`RECIPE.md`](RECIPE.md), `preview.png` | The brief and the picture of the whole pack, for the [Herdr mod gallery](https://herdr.dev/mods). |
| `keys.json` | The key bindings of `move-tab`, `reopen-tab`, `sleep-tab`, `rename-prefill` and `tab-status`, as an example. |
| `overrides/` | Repo tooling: a script that builds patched copies of Herdr's shipped mods. It adds the right-click row of `move-tab`, with `sleep-tab` installed its "Sleep" row and "Sleeping N" chip, with `rename-prefill` installed the "Rename" row and the double-click open its popup, and with `tab-status` installed the "Status" row, the tab mark and the status chip. |
| `extras/claude-code/` | The Claude Code hooks: `hc-resume-report.sh` for the `claude --resume` of `reopen-tab`, `tab-status-clear.sh` that clears the `tab-status` mark at each new prompt. |
| `test/` | Tests for `move-tab`, `reopen-tab`, `sleep-tab`, `rename-prefill`, `tab-status`, `jira-pane-links` and `overrides/`. |
| [`NOTICE`](NOTICE) | Copyright lines and licence text of the MIT code that `sleep-tab` adapts. |
| `docs/` | One guide per mod. |

## Requirements

- Herdr 0.1.20 or 0.1.21. The generated tab bar and menu (`overrides/apply.mjs`) build on 0.1.18, 0.1.20 and 0.1.21 (offline tests and `herdr-app check` on 0.1.21). `move-tab` is tested on 0.1.18 and 0.1.20, `reopen-tab` on 0.1.18 (its recording also on 0.1.20), `sleep-tab`, `rename-prefill`, `tab-status` and `jira-pane-links` on 0.1.20.
- macOS (tested). Linux is expected to work and is not tested.
- Node.js 22.15 or newer, only for `overrides/` and the tests.

## Install one mod

1. Copy the mod folder. Replace `move-tab` with the mod you want:

   ```sh
   git clone https://github.com/Vitalini/herdr-mods.git ~/herdr-mods
   cp -R ~/herdr-mods/mods/move-tab ~/.config/herdr-app/mods/
   ```

2. Add the mod's key to the `global` section of `~/.config/herdr-app/keys.json`. The lines are in [`keys.json`](keys.json):

   ```json
   "cmd-shift-t": "reopen-tab.reopen",
   "cmd-shift-m": "mod.open:move-tab",
   "cmd-shift-s": "mod.open:sleep-tab",
   "cmd-shift-r": "mod.open:tab-status",
   ```

   If a key is already bound, pick another one. `jira-pane-links` needs no key: skip this step.

   Keep the clone if you build the overrides below: they are rebuilt and removed from it.

3. Check the mod:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/move-tab
   ```

4. Do the mod's own steps in its guide. `reopen-tab` needs its tracker started once, and the Claude Code hook for resume. `sleep-tab` needs `move-tab` and a build of the overrides below for its menu row and chip; so do the row, mark and chip of `tab-status`, and its Claude Code hook clears the mark. `jira-pane-links` needs the Claude Code session reloaded.

The paths above use the default app folder `~/.config/herdr-app`. If you set `HERDR_APP_HOME`, use that folder instead. Or give your coding agent in Herdr the link `https://github.com/Vitalini/herdr-mods` and ask it to add a mod by name.

## Overrides: the right-click menu

Herdr's tab menu is fixed, so `overrides/apply.mjs` copies Herdr's own installed `menu` mod, the tab bar and the `main` layout under new names, patches the copies, and switches to them. Herdr's files are never written. It needs the `move-tab` mod installed and Herdr running. Run it from the root of a checkout of this repo:

```sh
node overrides/apply.mjs            # build the copies and show the main-move-tab layout
node overrides/apply.mjs --check    # OK <version>, STALE ... (exit 1), or NONE
node overrides/apply.mjs --remove   # delete the copies and show Herdr's main layout again
```

Switching the layout closes the kept windows of other mods. After the first build and after `--remove`, start the `reopen-tab` tracker again from the palette: **Reopen closed tab: start tracker**.

**After a Herdr upgrade,** run `node overrides/apply.mjs` again. The copies are frozen at the Herdr version they were built from; the first tab right-click after an upgrade shows a toast that says so. Details: [docs/move-tab.md](docs/move-tab.md#right-click-menu-optional).

**Another mod in a block of the layout.** The build makes `main-move-tab` again from Herdr's `main`, so a hand edit of that layout is lost at the next build. To give a block to another installed mod (for example a sidebar mod that replaces the Spaces list), write `~/.config/herdr-app/herdr-mods.json`:

```json
{ "layout_blocks": { "spaces": { "mod": "space-groups" } } }
```

The key is the block's `"id"` in the layout. The value is the block's new `content`: `mod`, and `props` if the mod needs them. Each build applies it. Only a block that holds a mod can change, and not the tab bar. If the file is not valid JSON, has a wrong type or an unknown key, names a mod folder that is not installed or a block id that is not found once, the build stops with a message and writes nothing: the layout stays as the last build made it. To undo, delete the entry or the file and run the build again.

**A new block for a mod** (a side panel, or a 0-pixel spot for a mod that only runs) goes in `add_blocks`, keyed by the new block's id:

```json
{ "add_blocks": { "pr-flow": { "into": "work-body", "after": "sheet-right-margin", "mod": "pr-flow", "px": 356, "padding": [0, 8] } } }
```

`into` is a row or column of the layout, found once. `after` is one of its children (without it, the block goes last). `px` is the block's width in a row or height in a column. `props` and `padding` are optional. The same rules apply: an id that is already used, a container or child that is not found, or any wrong value stops the build and writes nothing. Hide a panel without a rebuild: `herdr-app do layout.toggle '{"id":"pr-flow"}'`.

## Uninstall

1. If you built the overrides: `node overrides/apply.mjs --remove`.
2. Delete the mod folder, for example `~/.config/herdr-app/mods/move-tab/`.
3. Remove the mod's line from `~/.config/herdr-app/keys.json`.
   For `tab-status`, also remove its Claude Code hook: see [docs/tab-status.md](docs/tab-status.md#uninstall).
   For `rename-prefill`, put `cmd-r` and `f2` back to `tab.rename` and run `node overrides/apply.mjs` after deleting its folder.
   For `sleep-tab`, wake or remove the tabs you still need first, and run `node overrides/apply.mjs` after deleting its folder: see [docs/sleep-tab.md](docs/sleep-tab.md#uninstall). For `jira-pane-links`, remove `"jira-pane-links"` from the layout's `link_handlers` instead (on `main-move-tab`, run `node overrides/apply.mjs` after deleting its folder).
4. For `reopen-tab`, also remove the Claude Code hook: see [docs/reopen-tab.md](docs/reopen-tab.md#uninstall).

## Tests

```sh
node test/jira-pane-links.mjs  # offline
node test/rename-prefill.mjs   # offline
node test/reopen-tab.mjs       # offline
node test/sleep-tab.mjs        # offline
node test/tab-status.mjs       # offline, with the Claude Code hook against a fake hc
node test/overrides.mjs        # offline; HERDR_SRC=<clone of herdrdev/herdr-app> adds its source tags
node test/live.mjs             # moves tabs in the running app, only in its own zz-move-test-* spaces; with the reopen-tab tracker running, also checks what it records
node test/live-sleep.mjs       # sleeps and wakes tabs with a fake claude in the running app, only in its own zz-sleep-test-* spaces
node test/live-rename.mjs      # opens the rename popup in the running app, only in its own zz-rename-test space, and reads back its input
node test/live-tab-status.mjs  # marks, lists and moves tabs in the running app, only in its own zz-tab-status-test-* spaces
```

## License

Apache-2.0. See [`LICENSE`](LICENSE). `sleep-tab` adapts small parts of two MIT-licensed mods; see [`NOTICE`](NOTICE).
