# Reopen closed tab

`Cmd+Shift+T` brings back the tab the person closed last: in the same space, with the same tab name and the same folder. If that tab ran Claude Code, the new shell gets `claude --resume <session-id>` typed into it, so the same session continues. Each further press brings back the tab closed before that one.

![Reopen closed tab](preview.png)

## What you see

- Nothing while it works. The mod runs in a kept overlay window of 2 by 2 px at the top-left corner, with no frame. It draws an empty `div`.
- A restored tab is a normal shell tab, and it gets the focus.
- Toasts:
  - "Nothing to reopen" (info) when the stack has no usable entry.
  - "Restored 1 of N panes" (info) when the closed tab had N terminal panes.
  - "Resume command not sent" (warning) when the recorded command is not a `claude ... --resume <id>` command.
  - "Reopen failed" (error) with the error text when a command fails.

## How it behaves

- `cmd-shift-t` in the `global` section of `keys.json` sends `reopen` to the mod (`reopen-tab.reopen`). The palette has "Reopen closed tab" (the same command) and "Reopen closed tab: start tracker" (`mod.open {name: "reopen-tab"}`).
- Recording. Every second, and on every redraw, the host builds a snapshot of the local tabs: tab id to space id, space name, whether the space was named, tab name, whether the tab was named, and its terminal panes with their folders. A tab id that was in the previous snapshot and is gone now was closed, unless its terminal still runs (`terminals()`): then the tab waits up to 1.5 s. If the terminal shows up in a pane again (a move: `terminal.park`, then `terminal.keep` in another space), nothing is recorded; when it ends or the 1.5 s run out, the tab is recorded. A tab recorded while its terminal still ran is kept in memory for 10 minutes: if that terminal shows up in a pane (a slow move), its entry is taken off the stack again. Each gone tab is decided alone, so a close during a move is recorded. A settled tab stays in `spaces()`, so settling does not count. The first snapshot after a start is only a baseline.
- Resume words. Every 3 seconds the host reads the core's terminal state file and keeps, for each terminal, the newest resume record that is still live (`gone_since === null`): its argv and the folder Claude reported. It also keeps the read before that one, because the core drops a closed terminal's record quickly.
- Stack. A closed tab becomes one entry: `{closed_at, space_id, space_name, space_named, tab_name, tab_named, folder, resume_argv, panes_total}`. The folder is the Claude folder when there is a resume record, else the pane folder. Entries with no folder are not kept. A new entry for a Claude session removes an older entry for the same session. The stack keeps the newest 20.
- Reopen. First decide the tabs still waiting, and the tabs recorded in the last 5 s while their terminal still ran, for at most 5 s, so a reopen during a close or a move gets the right tab. Take the newest entry off the stack. Skip it, and take the next one, when its folder does not exist any more or its Claude session is already live in another terminal. Then:
  - Space still there: `tab.new --space <id> --folder <folder> --focus true`, plus `--name` when the tab was named.
  - Space gone: `space.new --folder <folder>`, plus `--name` and `--tab` when they were named. Other entries from the same closed space are moved to the new space id, so they come back into it and not into one new space each.
  - Wait up to 5 s (20 times 250 ms) until `hc read <terminal> --lines 5` shows text (the shell prompt). Then `hc send <terminal> "<argv>"`, each word shell-quoted when it needs it.
- Entries whose folder is gone are also pruned when the host starts.

## Built from

- **Mod** `mods/reopen-tab/`: `mod.json` with `"place": "none"`, a window overlay entry, and the two palette entries; `main.js` with one view class.
- **Two roles of one view**:
  - A copy opened by `mod.open` (no `role` prop) opens the host window and closes its own overlay.
  - The host: `openOverlay({mod: "reopen-tab", kind: "window", key: "reopen-tab", keep: true, frame: "none", width: 2, height: 2, at: {x: 0, y: 0}, props: {role: "host"}})`. `keep: true` makes Herdr open it again on the next app start.
- **herdr**: `props`, `checking`, `openOverlay`, `closeOverlay`, `nextCommand`, `exec`, `hc`, `home`, `spaces`, `panes`, `terminals`, `machines`, `readTextFile`, `shared` / `setShared` (key `reopen-tab.stack`), `notify`. `cx.timer.every` for the 1 s diff and the 3 s read.
- **Programs**: `herdr-app do tab.new` / `space.new` (prints `{space, tab, terminal}`), `hc read`, `hc send`, `/bin/sh` (one call that lists missing folders), `/bin/test -d`, `/bin/sleep`.
- **Resume source**: `~/.local/state/herdr-core/default/terminals.json`, `.terminals[].resume.words.<pid>.record` = `{argv, reported_cwd, gone_since}`, keyed to the pane by `.address`.
- **Claude Code side**: a SessionStart hook writes the record. It finds the `claude` process, builds argv `[<path to claude>, (--dangerously-skip-permissions,) --resume, <session_id>]` and the folder, and prints OSC 7577 to the terminal's tty, signed with `sha256(body:$OSC7577_TOKEN)`. Herdr Core sets `OSC7577_TOKEN` in the terminals it runs. See [`extras/claude-code/hc-resume-report.sh`](../../extras/claude-code/hc-resume-report.sh).

## Watch out

- There is no close event in the mod API. A mod must keep snapshots while tabs are open and diff them.
- A move to another space (`terminal.park`, then `terminal.keep`) also takes the tab away. Hold a gone tab while its terminal is in `terminals()`; record it only when the terminal ends or a short wait runs out, and take it off the stack again if the terminal shows up in a tab later.
- A mod runs only while a copy is mounted. With no layout block, the host is a kept window. A badge or block in a layout would mean editing a shipped layout.
- `render()` stops while the Herdr window is hidden. The diff needs a timer as well.
- `hc get` and `hc ls` do not return `resume`, and the mod API does not expose it. The core drops it when the terminal ends. Read `terminals.json` while the terminal is alive, and keep the previous read as a fallback.
- Mod local storage is keyed by props, and a window's id is in its props. Keep the stack in `shared`, or it is lost on restart.
- The bootstrap copy must check `props().role` before it opens the host. A wrong check makes the host open itself in a loop (hundreds of open and close cycles in seconds).
- Wrap the whole `nextCommand()` loop body in try/catch. One rejected `exec` otherwise ends the loop, and the key does nothing until the mod reloads.
- Only type a command that is `claude ... --resume <id>` with plain string words and no control characters. The state file is data from terminals, not trusted input.
- `<mod>.<command>` reaches shown copies only. The host window must be running before the key works.
- Editing `keys.json` stops new default shortcuts from arriving with Herdr upgrades.
- Limits: one terminal per tab (splits and mod panes are not rebuilt); the tab's position is not restored; only this computer's spaces; tabs closed while the host is not running, or under a layout where the host does not run, are not recorded; a running Claude turn and its background agents are lost.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/reopen-tab` passes.
- After "Reopen closed tab: start tracker", `herdr-app status` lists `reopen-tab` under `overlays` and `errors` is empty.
- Close a tab named `reopen-test` in folder `/tmp/reopen-test`. `herdr-app do reopen-tab.reopen` makes a tab named `reopen-test` in the same space, in that folder.
- The same with a terminal that has a live resume record: the new tab's screen shows `claude --resume <id>` typed.
- Two closed tabs come back in reverse order of closing.
- A closed tab whose folder was deleted is skipped; with nothing else on the stack the toast says "Nothing to reopen".
- `jq '."reopen-tab.stack" | length' ~/.config/herdr-app/shared.json` grows by one on each close and shrinks on each reopen. A tab moved to another space with `move-tab` does not change it.
