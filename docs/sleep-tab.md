# sleep-tab

A [Herdr](https://herdr.dev) mod: right-click a Claude Code tab and choose **Sleep**. The session ends and frees its memory, the tab leaves the tab row, and a **Sleeping N** chip at the right end of that space's tab row keeps it. A click on the chip lists the sleeping tabs of the space; a click on one shows what it was doing, without starting anything. **Wake** opens it again as a normal tab at the end of its space and continues the same conversation with `claude --resume`.

![The Sleeping 5 chip at the right end of the tab row, its list open under it, and the preview of one sleeping tab beside the list](../mods/sleep-tab/preview.png)

## Contents

Paths are relative to the root of the [herdr-mods](../README.md) repo.

| Path | What it is |
|---|---|
| `mods/sleep-tab/` | The mod: `mod.json`, `main.js` (the sleep popup and the list), `sleep.js` (the rules, no host calls), `claude.js` (reads a session's facts), `store.js` (its files), `moon.svg` with `LICENSE-Lucide.txt`. Also [`RECIPE.md`](../mods/sleep-tab/RECIPE.md), a brief to build the mod from scratch, and `preview.png`. |
| `overrides/sleep-tab-menu.js`, `overrides/sleep-tab-bar.js` | The "Sleep" row of the tab menu and the "Sleeping N" chip. `overrides/apply.mjs` copies them into the generated menu and tab bar. |
| `keys.json` | `cmd-shift-s` opens the list of all sleeping tabs. |
| `test/sleep-tab.mjs`, `test/live-sleep.mjs`, `test/sleep-probe/` | Offline tests, and a test against the running app. |

## Install

1. Install [`move-tab`](move-tab.md): the right-click overrides are built on top of it.
2. Copy the mod folder:

   ```sh
   cp -R ~/herdr-mods/mods/sleep-tab ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/sleep-tab
   ```

3. Build the overrides again from a checkout of this repo. With `sleep-tab` installed, the build adds the Sleep row and the chip:

   ```sh
   node overrides/apply.mjs            # prints "written"; no layout switch if main-move-tab is already shown
   node overrides/apply.mjs --check    # OK 0.1.20
   ```

4. Optional: add the key for the list of all sleeping tabs to the `global` section of `~/.config/herdr-app/keys.json`. If `cmd-shift-s` is already bound there, pick another key.

   ```json
   "cmd-shift-s": "mod.open:sleep-tab",
   ```

The paths above use the default app folder `~/.config/herdr-app`. If you set `HERDR_APP_HOME`, use that folder instead.

The resume needs the Claude Code hook of `reopen-tab` (`extras/claude-code/hc-resume-report.sh`, see [docs/reopen-tab.md](reopen-tab.md#claude-code-resume-setup)). Without it the mod falls back to Claude Code's own `~/.claude/sessions/<pid>.json`.

## Use

**Sleep.** Right-click a tab that runs Claude Code and choose **Sleep** (above Close). A tab without Claude Code has no such row.

- An idle session in a one-pane tab sleeps at once, with no question. The tab leaves the row and the chip counts one more.
- The mod asks first, and names each reason, when Claude is working or waits for you (the running turn stops), when background shells or tasks run (they end), when the tab has more than one pane (only the Claude pane comes back), or when no saved conversation was found (then the button is **Sleep as shell tab**: wake opens a plain shell with the old name and folder). Enter confirms, Esc or Cancel changes nothing.
- The last tab of a space: the mod opens a plain shell tab in the space first, so the space and its chip stay.

**The chip.** A space with sleeping tabs shows **☾ Sleeping N** at the right end of its tab row, left of Files and Changes. It stays there when the tabs scroll. In a narrow window it shows the moon and the count. A space with none shows nothing.

**The list.** A click on the chip opens the space's sleeping tabs under it, newest first. Each row shows the tab name, how long it has slept, and the session title when it differs from the name. From 9 tabs a search field is on top and takes typing at once; it searches names, titles, folders and spaces. Up and Down select. A click outside, Esc, or the chip again closes the list.

**Preview.** A single click on a row only selects it. Beside the list the preview shows the name, the session title, the folder, the space, the time asleep and the last screen of the tab as it was, dimmed: the last answer, the prompt box with anything you had typed, the status line. Nothing starts.

**Wake.** The **Wake** button, Enter, a double-click, or **Wake** in the row's right-click menu. The tab opens at the end of its own space with its old name and folder, Herdr shows that space and selects it, and `claude --resume <id>` runs in it. After `/exit` a shell stays in the tab. When the session is already open in another tab, that tab is selected instead and the entry goes. Wake is off, with the reason, when the folder is gone, or when the conversation is gone and no copy was kept.

**Tab status.** With the [tab-status](tab-status.md) mod installed, a tab keeps its status mark while it sleeps: the row shows the square left of the name, and the woken tab gets the mark back. Without that mod no square shows.

**Remove.** **Remove…** in the preview or the row's right-click menu asks first, then deletes the entry, its stored screen and its kept copy. The conversation itself stays in Claude Code.

**All spaces.** `Cmd+Shift+S`, or **Sleeping tabs…** in the palette, opens the same list for every space, with each row's space. A tab whose space was closed is listed only there, marked "(closed)", and wakes into the space shown at that moment.

## Conversations older than 30 days

Claude Code deletes a conversation file 30 days after its last change (`cleanupPeriodDays` in `~/.claude/settings.json`, default 30). It checks at most once a day, about 5 seconds after a Claude Code start, and it does not spare the session you are resuming.

The mod protects sleeping tabs from this:

- At sleep it keeps a copy of the conversation (`<session>.jsonl` and its `tool-results/` folder) in `~/.config/herdr-app/sleep-tab/convs/<entry>/`. On macOS APFS the copy is a clone: it takes almost no room while Claude Code's own file exists.
- At wake, if Claude Code deleted the conversation, the copy goes back first. The conversation file is then marked as changed now, so the next cleanup keeps it, and the copy is deleted.
- So a tab can sleep for longer than 30 days and still wake into its conversation. Not kept: the `subagents/` folder of a session (only needed to look into a sub-agent's own steps).
- When no copy could be made, the preview of a tab asleep for more than 25 days says that Claude Code may delete its conversation soon. To keep conversations longer in general, raise `cleanupPeriodDays`; the mod never changes Claude Code's settings.

## What it reads, runs and stores

- Reads the app's spaces, panes and terminals through the mod API, herdr-core's `~/.local/state/herdr-core/default/terminals.json` (the resume report of the Claude process), `~/.claude/sessions/<pid>.json`, and checks that `~/.claude/projects/*/<session>.jsonl` exists.
- Runs `hc read` (the screen of the tab being put to sleep), `hc label <terminal> tab-status=<value>` (a kept status mark, at wake), `/bin/sh` scripts with `pgrep`, `cp`, `mv`, `rm` and `touch`, and `herdr-app` commands through the mod API (`tab.close`, `tab.new`, `space.select`, `tab.select`).
- Stores the list in Herdr's shared state, key `sleep-tab.tabs` (`~/.config/herdr-app/shared.json`), and in `~/.config/herdr-app/sleep-tab/` (folder mode 700, files 600): `screens/<entry>.txt` (the last screen, at most 16 KB), `convs/<entry>/` (the conversation copy) and `tabs-<n>.json` (the newest five copies of the list). If `shared.json` is lost, the next sleep or list open restores the list from the newest copy and says so.
- The list is never cut or emptied by the mod. Only a wake or a remove takes an entry off it. Screens can hold client text: they stay only in that folder and go with their entry. Files without an entry (a sleep that did not finish, a copy a wake could not put back) are deleted at a list open once they are a day old.
- No network.

## Limits

- Claude Code only, and only tabs on this computer.
- A tab with several panes comes back as one tab with the Claude pane.
- A running Claude turn and its background tasks end when the tab sleeps. The mod asks first.
- No sleep on a timer.
- The chip needs the `sheet-tabs` tab bar of Herdr 0.1.20. On 0.1.18 the build adds the Sleep row and prints that there is no chip; use the palette or the key for the list.
- Wake starts Claude through Herdr's launcher, your login shell. If your shell asks something at start (for example an oh-my-zsh update prompt), Claude starts after you answer it in the new tab.

## Troubleshooting

- **No Sleep row or no chip.** Run `node overrides/apply.mjs --check`. `STALE … sleep-tab installed since the build` means the build ran before the mod was copied: run `node overrides/apply.mjs`. Also check that `herdr-app status` shows `"layout": "main-move-tab"`.
- **"The list of sleeping tabs cannot be read".** The shared key holds something the mod does not know. Nothing was written over it. The copies are in `~/.config/herdr-app/sleep-tab/tabs-*.json`.
- **`sleep-tab: the conversation could not be put back in full` in a woken tab.** Claude Code had deleted the conversation and the copy could not be written back. The copy stays in the folder the message names for at least a day: copy its `conv.jsonl` to `~/.claude/projects/<folder>/<session>.jsonl` and its `tool-results/` to `~/.claude/projects/<folder>/<session>/tool-results/`, then run `claude --resume <session>`.
- **A sleep or list popup stays open.** Press Esc, or run `herdr-app do overlay.close '{}'`.
- **After a Herdr upgrade.** Run `node overrides/apply.mjs` again, and `herdr-app check ~/.config/herdr-app/mods/sleep-tab`.

## Test

- `node test/sleep-tab.mjs`: the rules, the sleep popup, the list, wake, remove and the file scripts, on a fake app with the scripts run for real in a temporary home.
- `node test/overrides.mjs`: the Sleep row, the chip, and the build with and without `sleep-tab`, in temporary Herdr homes.
- `node test/live-sleep.mjs`: against the running app, in its own `zz-sleep-test-*` spaces, with a fake `claude` that reports a made-up session and a made-up conversation file. It sleeps a tab, deletes that conversation, wakes the tab (the copy comes back), sleeps the last tab of a space and removes it, and checks the shared list, the files, the reopen-tab stack and the tabs. It copies `reopen-tab.stack` and `sleep-tab.tabs` to `mods/zz-sleep-test-probe/before.json` first and puts them back at the end, also after Ctrl-C; from the sleeping list it removes only its own entries. `SLEEP_TEST_REAL_CLAUDE=1` adds one round trip with real Claude Code (`claude --model haiku`, one short prompt). Run it with `TMPDIR` set to a scratch folder to keep its files there.

## How the preview image was made

From a second Herdr instance with its own app folder, home, core session and made-up names, so the picture holds nothing of a real window:

1. Make a folder `D` and start the demo app with its own environment (bash as its shell, so no shell setup of yours runs in it):

   ```sh
   export HERDR_APP_HOME=$D/app HOME=$D/home XDG_STATE_HOME=$D/state XDG_CONFIG_HOME=$D/config \
     HC_SESSION=zzdemo SHELL=/bin/bash HERDR_CORE_DIRS=<folder of hc> BASH_SILENCE_DEPRECATION_WARNING=1
   /Applications/Herdr.app/Contents/MacOS/Herdr &
   ```

   Use the resolved path for `HOME` (`/private/tmp/…` on macOS), so folders show as `~/…`. Every `herdr-app` and `hc` call below runs with the same environment; `hc server status` must name the demo core before anything else.
2. Copy `mods/move-tab` and `mods/sleep-tab` to `$D/app/mods/`, run `node overrides/apply.mjs`, and set `"frame.welcomed": "skipped"` in `$D/app/shared.json` while the demo app is stopped, so the welcome window stays closed.
3. Make spaces Acme, Globex and Initech with tabs named like `ACME-171 order totals`. A tab runs a bash script named `claude` that runs itself again with `exec -a "$0"` (so Herdr sees Claude Code) and prints a made-up screen.
4. Install `test/sleep-probe` as `mods/zz-demo-probe` with `DIR` set to `$D`, next to copies of `sleep.js` and `store.js`. Write made-up entries for Acme and Globex with `{"mode":"seed","list":{"v":1,"rev":1,"entries":[…]}}` in `$D/probe-in.json` and `herdr-app do mod.open '{"name":"zz-demo-probe"}'`; write their screens to `$D/app/sleep-tab/screens/<id>.txt` (mode 600) and make their folders and conversation files under `$D/home`.
5. Open the list of Acme with `{"mode":"list","space":"<Acme id>","select":"<entry id>","at":{"x":1000,"y":40}}` and `herdr-app shot`. The tab menu: `{"mode":"menu","tab":"<tab id>","space":"<Acme id>","at":{"x":330,"y":40}}`.
6. Crop the shot to 2:1, scale it to 1400 × 700 and keep only the `IHDR`, `IDAT` and `IEND` chunks of the PNG.
7. Quit the demo app with `herdr-app do app.quit '{}'` and stop its core with `hc server stop`, both with the demo environment.

## Uninstall

1. Wake or remove the tabs you still need. The sleeping entries live only in `sleep-tab.tabs`; without the mod nothing shows them. Their conversations stay in Claude Code (and in `~/.config/herdr-app/sleep-tab/convs/` until you delete that folder), so `claude --resume <id>` in their folder still works by hand: the ids are in `~/.config/herdr-app/sleep-tab/tabs-*.json`.
2. Delete `~/.config/herdr-app/mods/sleep-tab/`, then run `node overrides/apply.mjs`: the build without the mod has no Sleep row and no chip, and is byte for byte the build before it.
3. Remove the `cmd-shift-s` line from `~/.config/herdr-app/keys.json`.
4. Delete `~/.config/herdr-app/sleep-tab/` when you no longer need the kept screens and copies.

A copied `sleep-tab` folder put back later finds its list again: the shared key and the folder stay until you delete them.

## Status

Built and tested on Herdr 0.1.20 / macOS. The live test sleeps, previews, wakes and removes tabs in the running app with a fake Claude Code. Not yet verified by a person: a real right-click and the confirm card, a second click on the chip, double-click and Enter, and a window narrow enough for the compact chip.

## Credits

- [fakie-dev/herdr-suspender](https://github.com/fakie-dev/herdr-suspender) (MIT): the order in which a session's id is found and the helpers for it (`sleep.js`), and the idea of a captured last screen as the preview.
- [plopoyop/herdr-agent-sleep](https://github.com/plopoyop/herdr-agent-sleep) (MIT): the check for shell children of the Claude Code process (`claude.js`).
- [VladTemp27/herdr-mods](https://github.com/VladTemp27/herdr-mods) Hibernate's notes on Herdr's agent launcher (a fact, no code).
- The moon icon is Lucide `moon` (ISC), with its licence beside it.

The copyright lines and the MIT text are in [`NOTICE`](../NOTICE).

## License

Apache-2.0. See [`LICENSE`](../LICENSE).
