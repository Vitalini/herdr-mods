# Sleep tab

Right-click a Claude Code tab and choose "Sleep": the session ends and frees its memory, the tab leaves the tab row, and a "Sleeping N" chip at the right end of that space's tab row keeps it. A click on the chip lists the space's sleeping tabs with a preview of each; "Wake" opens one again as a normal tab at the end of its space and runs `claude --resume <id>`. `Cmd+Shift+S` lists the sleeping tabs of all spaces.

![Sleep tab](preview.png)

## What you see

- **Menu row.** "Sleep" with a moon icon above "Close" in the tab's right-click menu, only for a tab on this computer with a Claude Code pane (`program.key === "claude"` or `app === "claude-code"`).
- **Sleep.** An idle session in a one-pane tab with a known conversation sleeps at once: no dialog, the tab goes, the chip counts one more. Otherwise a card names each reason and what is lost: "Claude is working or waiting for you: the running turn stops.", "Background work is running: those shells and tasks end.", "This tab has more than one pane: only the Claude pane comes back.", and, with no known conversation, "…it wakes as a plain shell tab…" with the button "Sleep as shell tab". Buttons "Cancel" and "Sleep now"; Enter confirms, Esc cancels.
- **Chip.** "☾ Sleeping N" pinned after the tab row's spacer, left of Files and Changes, out of the scrolling tabs; the look of the panel buttons (28 px high, 9 px padding, 7 px corners, muted text, hover). Compact row: the moon and the count. None asleep: nothing.
- **List.** A frameless popup at the pointer: a 300 px list panel under the chip and, once a row is selected, a 560 × 420 px preview to its left. Header "Sleeping in «Space»" and the count. Rows 44 px: the tab name, the age ("now", "12 min", "5 h", "3 d"), and the session title under it when it differs; newest first; 8 rows show, the rest scroll. From 9 entries a search field on top takes the keys at once.
- **Preview.** The name, the title, Folder (`~/…` under the home folder), Space, Asleep, a note or a reason when there is one, the stored last screen in the terminal font at 11 px, dimmed and bottom-aligned, then "Remove…" and "Wake".
- **Keys and clicks.** A click selects and previews only. Wake: the button, Enter, a double-click, or "Wake" in the row's right-click menu (drawn inside the same popup, with "Remove…"). Remove asks in the row: "Remove «name»? Its conversation stays in Claude Code." Up/Down select, Delete asks to remove, Esc closes the row menu first, then the popup. A press outside closes it.
- **Global list.** The palette entry "Sleeping tabs…" (`mod.open sleep-tab`) opens it at the top for all spaces, each row with its space; an entry whose space is gone is listed only there, "(closed)".

## How it behaves

- **Session id.** From herdr-core's state file: the terminal's newest live `resume.words[].record` whose `owner.pid` is the foreground pid, else `~/.claude/sessions/<pid>.json` of that pid, else a `--resume` id in the foreground argv. Test `argv[0]`'s base name, never the process name (Claude Code's is its version). Verified when `~/.claude/projects/<folder with every non-alphanumeric as ->/<id>.jsonl` exists, else the same file in any project folder.
- **Guards.** Working or blocked status; a status message naming running shells, tasks, agents, jobs or loops, a pid file status "busy" while idle, or a `sh`/`bash`/`zsh`/`fish`/`dash` child of the Claude process (`pgrep -l -P`; MCP servers do not count); more than one pane; no verified id.
- **Sleep.** The menu row closes the menu and opens the popup with `{sleep: tab}`; it draws nothing while it prepares. Preparation (after `await cx.sleep(0)`) can be undone: read the facts, `hc read` the screen (cut to the last rows within 16 KB), write it and a clone of the conversation (`cp -c`) into the store. The commit is one synchronous turn: read the tab again and refuse if it changed; write the entry to `shared("sleep-tab.tabs")`; for the space's last tab `run("tab.new", {space, folder, focus: false})` first; `run("tab.close", {id, confirmed: true})`; start the backup; close.
- **Wake.** In the click: write `waking_at`, `run("tab.new", {space, folder, name, argv, focus: false})` (`focus: false` adds it last). The tab shows up in `spaces()` about 300 ms later: wait with `cx.sleep(100)` up to 3 s, then `space.select`, `tab.select`, drop the entry. No tab: clear `waking_at`, toast. A waking entry is hidden for 15 s and dropped when a live terminal names its session. The argv is `/bin/sh -c WAKE sleep-tab-wake <copy> <conversation> <resume argv>`: put a deleted conversation back from the copy, `touch` it, delete the copy only when all of it is back (else say where it stays), `exec` Claude. Herdr wraps it in its launcher (`zsh -lic '"$@"; exec "$0" -li'`), so a shell stays after `/exit`.
- **Storage.** `{v: 1, rev, entries}` in the shared key; every write is a read-modify-write by entry id in one turn; never capped. After each write a detached `/bin/sh` (umask 077) writes `tabs-<rev>.json` and keeps the newest five. A missing key is restored from the newest copy, and goes on from its rev even when that copy is empty; an unreadable one is never written over. Each list open deletes files of entries that are gone once they are a day old.
- **reopen-tab.** It does not record a gone tab whose id is an entry's `tab_id`, or whose session runs in another live terminal, and its `Cmd+Shift+T` skips a session that is asleep.

## Built from

- **Mod** `mods/sleep-tab/`: `mod.json` with `"place": "none"`, a frameless popup overlay at the top (`offset: 40`, `width: 880`, `height: 0.6`) and the palette entry. `main.js`: one view, roles by props (`{sleep}`, `{space}`, none; `select` preselects a row). `sleep.js`: the rules, no `herdr` import, so the menu and the tab bar copy it. `claude.js`: the session's facts. `store.js`: one `/bin/sh` script for the files.
- **Overrides**: `overrides/sleep-tab-menu.js` (`sleepItems`, `sleepIcon`, `chooseSleep`) and `overrides/sleep-tab-bar.js` (`sleepChip`, `sleepWidth`), copied with `sleep.js` by `overrides/apply.mjs` when `mods/sleep-tab/mod.json` exists. Menu hunks after the move-tab ones: the import, `...sleepItems(tg)` after `...moveItems(tg)`, the moon in `menuIcon`, `if (chooseSleep(...)) return;` after `chooseOnce`. Tab-bar hunks (`sheet-tabs` only): the import, `- sleepWidth(space, compact)` in `tabRoom`, `.child(sleepChip(space, compact))` after `.child(div().flex_1())`. `overrides.json` records `features`; `--check` says STALE when they no longer match.
- **Key**: `"cmd-shift-s": "mod.open:sleep-tab"`.

## Watch out

- A popup's full-window layer closes it on a press and lets the press through: the press on the chip that closes the list would open it again. Herdr calls the view's `close()` when it closes the popup; the list records the time there, and the chip ignores a click within 300 ms of it.
- `spaces()` does not show a `tab.new` in the same turn. Closing a space's last tab closes the space, but commands run in order, so `tab.new` then `tab.close` in one turn keeps it.
- A view calls the host only after `await cx.sleep(0)` or from a host callback; a closing popup cancels its pending calls, so a write that must finish runs as a detached `/bin/sh`.
- Claude Code deletes conversations 30 days after their last change, also one that is being resumed: keep a copy at sleep and `touch` the file at wake.
- `herdr-app check` renders `init` for real: return early on `checking()`. The check draws made-up entries so every element is reached.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/sleep-tab` passes; `node overrides/apply.mjs --check` prints `OK <version>`.
- A right-click on an idle Claude Code tab shows "Sleep"; choosing it removes the tab, and the chip says "Sleeping 1".
- A click on the chip lists it; a click shows the preview; Wake opens it last in its space, selected, and Claude continues the conversation.
- `node test/sleep-tab.mjs` and `node test/overrides.mjs` print `PASS`; `node test/live-sleep.mjs` prints `PASS`.

## Credits

- [fakie-dev/herdr-suspender](https://github.com/fakie-dev/herdr-suspender) (MIT): session discovery order and the uuid and project-folder helpers (adapted in `sleep.js`), and the captured last screen as a preview.
- [plopoyop/herdr-agent-sleep](https://github.com/plopoyop/herdr-agent-sleep) (MIT): the shell-children check (adapted in `claude.js`).
- [VladTemp27/herdr-mods](https://github.com/VladTemp27/herdr-mods), Hibernate: its notes on Herdr's agent launcher (a fact, no code).
- Lucide `moon` (ISC), in `moon.svg` with `LICENSE-Lucide.txt`.

The copyright lines and the MIT text are in the repo's `NOTICE`.
