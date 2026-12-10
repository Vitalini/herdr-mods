# tab-status

A [Herdr](https://herdr.dev) mod: a tab says what it needs from you. A Claude Code session, or you from the right-click menu, marks a tab "Waits for you", "Ready to merge" or "Done". A small square shows left of the tab name, a "Ready N · Waits N" chip counts the marked tabs of all spaces, and `Cmd+Shift+R` lists them; Enter opens one. A tab without a mark is in progress.

## Contents

Paths are relative to the root of the [herdr-mods](../README.md) repo.

| Path | What it is |
|---|---|
| `mods/tab-status/` | The mod: `mod.json` (popup and palette entry), `main.js` (the list), `status.js` (the label rules, the label call and the mark). |
| `overrides/tab-status-menu.js`, `overrides/tab-status-bar.js` | The "Status" row of the generated right-click menu, and the mark and chip of the generated tab bar. |
| `extras/claude-code/tab-status-clear.sh` | The Claude Code hook that clears the mark at each new prompt. |
| `test/tab-status.mjs` | Offline tests of the rules, the list and the hook. |
| `test/live-tab-status.mjs`, `test/tab-status-probe/` | The live test and its probe. |

## Install

1. Copy the mod folder and check it:

   ```sh
   git clone https://github.com/Vitalini/herdr-mods.git ~/herdr-mods
   cp -R ~/herdr-mods/mods/tab-status ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/tab-status
   ```

2. Add the list key to `~/.config/herdr-app/keys.json`, `global` section:

   ```json
   "cmd-shift-r": "mod.open:tab-status"
   ```

3. For the "Status" row, the mark and the chip, build the patched menu and tab bar from a checkout of this repo (they need `move-tab`, see [move-tab.md](move-tab.md#right-click-menu-optional)):

   ```sh
   node overrides/apply.mjs
   node overrides/apply.mjs --check   # OK 0.1.20
   ```

   The mark and the chip need Herdr's `sheet-tabs` tab bar (0.1.20). On the older `tabs` tab bar you get the row only.

4. Optional, the hook that clears the mark when you send a new prompt. Copy it:

   ```sh
   mkdir -p ~/.claude/hooks
   cp ~/herdr-mods/extras/claude-code/tab-status-clear.sh ~/.claude/hooks/
   chmod +x ~/.claude/hooks/tab-status-clear.sh
   ```

   Add it under `hooks.UserPromptSubmit` in `~/.claude/settings.json`. If you already have a `UserPromptSubmit` list, add only the inner object to it:

   ```json
   {
     "hooks": {
       "UserPromptSubmit": [
         {
           "hooks": [
             { "type": "command", "command": "sh ~/.claude/hooks/tab-status-clear.sh", "timeout": 5 }
           ]
         }
       ]
     }
   }
   ```

   Sessions that were running before pick it up at their next start.

5. Tell your sessions when to mark their tab, for example in `~/.claude/CLAUDE.md`:

   ```
   In a Herdr tab only the main session marks its own tab, at the end of a reply; agents never do:
   `[ -z "$HC_TERMINAL_ID" ] || hc label "$HC_TERMINAL_ID" tab-status=<value>`
   `wait`: waits for my decision or answer. `ready`: only the merge is left.
   `done`: nothing is left, the tab can close. Work in progress has no mark.
   A new prompt clears the mark; clear it yourself (`tab-status=`) when work starts again without one.
   ```

The paths above use the default app folder `~/.config/herdr-app`. If you set `HERDR_APP_HOME`, use that folder instead.

## Use

| Where | What it does |
|---|---|
| `hc label "$HC_TERMINAL_ID" tab-status=wait` (`ready`, `done`) in a tab | Marks that tab. `tab-status=` clears it. Outside Herdr `HC_TERMINAL_ID` is not set, so `[ -z "$HC_TERMINAL_ID" ] \|\| ...` does nothing there. |
| Right-click a tab, "Status ▸" | Waits for you, Ready to merge, Done, and Clear while one is set. The current one has a check. |
| The square left of a tab name | Yellow: waits for you. Green: ready to merge. Outline: done. Its tooltip says which. |
| The chip "Ready N · Waits N" at the right end of the tab row | Counts the marked tabs of all spaces; a part at zero is left out, and with none the chip is hidden. A click opens the list. |
| `Cmd+Shift+R`, palette "Tab status…" | The list: "Waits for you", then "Ready to merge", each row `Space / Tab` and the agent's title. Up/Down select, Enter or a click opens the tab, Esc closes. A sleeping tab is listed after the open ones of its group and tagged "sleeping"; Enter or a click wakes it through `sleep-tab`. |

How it works:

- The mark is the core label `tab-status` on the tab's terminal, so it stays when you move the tab to another space or restart the app, and it goes with the terminal when the tab closes.
- A tab with several marked terminals shows the most urgent: wait, then ready, then done. The menu row marks one terminal of the tab, its Claude pane (else the focused pane), and clears the others, so the prompt hook of that session clears the mark; "Clear" clears every terminal.
- The hook clears the label of its own terminal, in the background: it prints nothing, always exits 0 and never waits for `hc`.
- With `sleep-tab` installed, a sleep keeps the tab's mark in its entry (`tab_status` in the shared key `sleep-tab.tabs`), and the wake puts it back on the new tab's terminal. A session that was resumed by hand and runs elsewhere gets no old mark when its entry is woken. The list and the chip count sleeping tabs that wait or are ready. Each mod works without the other: neither imports the other's code.

## Limits

- The hook cannot tell a prompt you typed from text that another program typed into the tab (for example `hc send`). Both are a new prompt, and both clear the mark.
- A subagent runs in the same terminal as its session: only the rule above keeps it from marking the tab.
- A tab that slept before this version of `sleep-tab` has no kept mark.
- With `sleep-tab` removed while entries are left in its shared key, those entries still count in the chip, and a sleeping row cannot wake.
- The hook clears only its own terminal. When Herdr does not report a tab's Claude pane as Claude, the menu marks the focused pane, and the hook does not clear that mark; use "Clear".

## Test

```sh
node test/tab-status.mjs        # offline
node test/live-tab-status.mjs   # in the running app, only in its own zz-tab-status-test-* spaces
```

The live test needs `tab-status` installed and the overrides built. It makes two spaces with plain counter tabs and labels only their terminals. It checks that the list's rows and the chip's counts see the marks, that a mark stays when the tab moves to the other space, that the menu's pick sets and clears a mark, and that no other terminal's label changed. Then it closes its spaces, puts the reopen-tab stack and the shown space, tab and pane back, and compares the counts with the start.

## Uninstall

1. Remove the `tab-status-clear.sh` entry from `hooks.UserPromptSubmit` in `~/.claude/settings.json`, and delete `~/.claude/hooks/tab-status-clear.sh`.
2. Remove `cmd-shift-r` from `keys.json`.
3. `rm -r ~/.config/herdr-app/mods/tab-status`, then `node overrides/apply.mjs` to build the menu and tab bar without it.
4. Labels that are still set stay on their terminals and do nothing. Clear one with `hc label <terminal> tab-status=`.
