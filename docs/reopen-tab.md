# reopen-tab

A [Herdr](https://herdr.dev) mod: `Cmd+Shift+T` reopens the tab you closed last, in the same space, with the same name and folder.
If that tab ran Claude Code, the new tab gets `claude --resume <session-id>` typed in, so the same session continues.

![Reopen closed tab](../mods/reopen-tab/preview.png)

Each further press reopens the tab closed before that one. The mod keeps the last 20 closed tabs.

Herdr has no built-in "reopen closed tab" yet. The request is open: [herdrdev/herdr-app#1243](https://github.com/herdrdev/herdr-app/issues/1243).

## Contents

Paths are relative to the root of the [herdr-mods](../README.md) repo.

| Path | What it is |
|---|---|
| `mods/reopen-tab/` | The mod: `mod.json` and `main.js`. Also [`RECIPE.md`](../mods/reopen-tab/RECIPE.md), a brief to build the mod from scratch, and `preview.png`, for the [Herdr mod gallery](https://herdr.dev/mods). |
| `keys.json` | The keys of both mods in this repo; this mod uses `cmd-shift-t`. |
| [`extras/claude-code/hc-resume-report.sh`](../extras/claude-code/hc-resume-report.sh) | The Claude Code hook that makes the resume command available. |

## Install

Option A, through your agent:

1. Give your coding agent in Herdr the link `https://github.com/Vitalini/herdr-mods` and ask it to add the `reopen-tab` mod. Herdr's `AGENTS.md` tells it how.
2. Continue with "Start the tracker" below.

Option B, by hand:

1. Copy the mod folder:

   ```sh
   git clone https://github.com/Vitalini/herdr-mods.git ~/herdr-mods
   cp -R ~/herdr-mods/mods/reopen-tab ~/.config/herdr-app/mods/
   ```

2. Add this line to the `global` section of `~/.config/herdr-app/keys.json`:

   ```json
   "cmd-shift-t": "reopen-tab.reopen",
   ```

   If `cmd-shift-t` is already bound there, pick another key. On Linux, use a free key: `ctrl-shift-t` may be taken by Herdr's own defaults.

3. Check the mod:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/reopen-tab
   ```

Note: after any edit, Herdr treats `keys.json` as yours and stops adding new default shortcuts to it on upgrades.

## Start the tracker

The mod works in a hidden 2 by 2 px window. Nothing starts it on install. Start it once, in one of two ways:

- Open the command palette and run **Reopen closed tab: start tracker**.
- Or run `herdr-app do mod.open --name reopen-tab`.

The window is kept: Herdr opens it again on each later start, by itself. A layout switch closes it (Herdr keeps windows per layout), for example the `move-tab` overrides build or its `--remove`: start the tracker again after one. Until the tracker runs, the key does nothing and closed tabs are not recorded.

## Claude Code resume setup

The resume command comes from Herdr Core. Each terminal can report how to resume the program in it (OSC 7577). The hook in [`extras/claude-code/`](../extras/claude-code/) makes Claude Code send that report when a session starts. The mod reads it from `~/.local/state/herdr-core/default/terminals.json`. Without the hook, tabs still come back, as plain shells.

1. Copy the hook:

   ```sh
   mkdir -p ~/.claude/hooks
   cp ~/herdr-mods/extras/claude-code/hc-resume-report.sh ~/.claude/hooks/
   chmod +x ~/.claude/hooks/hc-resume-report.sh
   ```

2. Add it under `hooks.SessionStart` in `~/.claude/settings.json`. If you already have a `SessionStart` list, add only the inner object to it.

   ```json
   {
     "hooks": {
       "SessionStart": [
         {
           "matcher": "*",
           "hooks": [
             {
               "type": "command",
               "command": "sh ~/.claude/hooks/hc-resume-report.sh",
               "timeout": 5
             }
           ]
         }
       ]
     }
   }
   ```

3. Start Claude Code sessions again. A session that started before the hook was installed has no resume report until it is restarted.

The hook does nothing outside Herdr: it exits when `OSC7577_TOKEN` is not set. Herdr Core sets that variable in the terminals it runs. The hook keeps `--dangerously-skip-permissions` when the session was started with it.

## Check that it works

1. `herdr-app status` shows `"reopen-tab"` under `overlays` and `"errors": []`.
2. Open a throwaway tab. In it, run `echo $HC_TERMINAL_ID` (for example `t21`), then start `claude`. From another tab, check that the terminal has a resume report:

   ```sh
   jq -r --arg t t21 '.terminals[] | select(.address == $t) | .resume.words[]?.record | select(.gone_since == null) | .argv | join(" ")' ~/.local/state/herdr-core/default/terminals.json
   ```

   It prints `<path>/claude --resume <id>`. Wait 3 seconds after that, so the mod reads it too.
3. Close the throwaway tab.
4. Press `Cmd+Shift+T`. A tab with the same name comes back in the same space and folder, and `claude --resume <id>` is typed into it.

## What it reads and runs

- Reads `~/.local/state/herdr-core/default/terminals.json` every 3 seconds.
- Runs `herdr-app` (`do tab.new`, `do space.new`), `hc` (`read`, `send`), `/bin/sh`, `/bin/test` and `/bin/sleep`.
- Types text only into the tab it just made, and only a command of the form `claude ... --resume <id>`.
- Keeps its stack in Herdr's shared state, key `reopen-tab.stack` (`~/.config/herdr-app/shared.json`).
- No network.

## Platforms

- macOS: tested.
- Linux: expected to work, not tested. The hook looks for `lsof` at `/usr/sbin/lsof` and uses `shasum`.
- Windows: not supported (the mod runs `/bin/sh`, `/bin/test` and `/bin/sleep`).

## Limits

- One terminal per tab. A tab with splits comes back as one terminal, and a toast says how many panes were not restored.
- Tabs closed under another layout where the tracker does not run, or while the tracker is not running, are not recorded.
- A running Claude turn and its background agents are lost. The session continues from its last saved state.
- The tab's position in the space is not restored.
- Only this computer's spaces. Tabs on other machines are not recorded.
- A tab put to sleep with [`sleep-tab`](sleep-tab.md) is not recorded, also when it wakes before the tracker looks. `Cmd+Shift+T` skips a session that is asleep or open in another tab.
- A tab moved to another space is not recorded: its terminal shows up in a tab again. The tracker waits 1.5 s for that. A slower move is recorded first and taken off the stack again when its terminal shows up in a tab. A reopen during a move waits up to 5 s for the move to land.

## Troubleshooting

- **The key does nothing.** The tracker is not running, for example after a layout switch: run "Reopen closed tab: start tracker" and check `herdr-app status`. Or another binding uses the key: search `~/.config/herdr-app/keys.json` for `cmd-shift-t`.
- **The tab comes back as a plain shell.** The terminal had no resume report: the hook is not installed, or the session started before the hook. Use the `jq` line above to check.
- **"Nothing to reopen".** The tab was closed while the tracker was not running or under another layout, or its folder was deleted.
- **After a Herdr upgrade.** Run `herdr-app check ~/.config/herdr-app/mods/reopen-tab` and check `herdr-app status` for errors.

## Uninstall

1. Delete `~/.config/herdr-app/mods/reopen-tab/`.
2. Remove the `cmd-shift-t` line from `~/.config/herdr-app/keys.json`.
3. Remove the `hc-resume-report.sh` entry from `hooks.SessionStart` in `~/.claude/settings.json`, and delete `~/.claude/hooks/hc-resume-report.sh`. Skip this if you want Herdr Core to keep resuming Claude sessions after a reboot: the hook also does that.

## Status

Tested on Herdr 0.1.18 / macOS; the recording also on 0.1.20. `node test/reopen-tab.mjs` tests the recording offline; `node test/live.mjs`, with the tracker running, moves a tab and closes one in its own spaces and checks the stack. Not yet verified: persistence across an app restart.

## License

Apache-2.0. See [`LICENSE`](../LICENSE).
