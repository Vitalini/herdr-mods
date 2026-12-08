# jira-pane-links

A [Herdr](https://herdr.dev) mod: Cmd-click `/fin`, `/sms` or `/smsc` in the [jira-pane](https://github.com/Vitalini/jira-pane) status line segment of a Claude Code session, and the command is typed into that session's prompt. It does not press Enter: edit the command or send it yourself.

The command goes to the terminal you clicked in, not to the focused one.

## Contents

Paths are relative to the root of the [herdr-mods](../README.md) repo.

| Path | What it is |
|---|---|
| `mods/jira-pane-links/` | The mod: `mod.json` (the link rule) and `link.js` (the handler). |
| `test/jira-pane-links.mjs` | Offline tests of the handler against a fake app. |

## What jira-pane draws

jira-pane 1.9.0 or newer, running in a Herdr tab (`HC_TERMINAL_ID` is set) with this mod installed, draws the three commands as OSC 8 links:

| Label | Link |
|---|---|
| `/fin` | `jira-pane://fill?t=%2Ffin` |
| `/sms` | `jira-pane://fill?t=%2Fsms` |
| `/smsc` | `jira-pane://fill?t=%2Fsmsc` |

The labels, colors and width are the same as plain text. Without this mod, or outside Herdr, jira-pane draws plain text.

## Install

1. Copy the mod folder:

   ```sh
   git clone https://github.com/Vitalini/herdr-mods.git ~/herdr-mods
   cp -R ~/herdr-mods/mods/jira-pane-links ~/.config/herdr-app/mods/
   ```

2. Check the mod:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/jira-pane-links
   ```

3. The first time Herdr loads the mod on a personal layout, it adds `"jira-pane-links"` to that layout's `link_handlers`. No key is needed. Herdr does this only once, so on the generated `main-move-tab` layout `node overrides/apply.mjs` adds every installed mod with link rules again at each build.

4. Reload the Claude Code session, so jira-pane sees the mod and draws the links.

The paths above use the default app folder `~/.config/herdr-app`. If you set `HERDR_APP_HOME`, use that folder instead.

## Use

Cmd-click (Ctrl-click on Linux) a command in the segment. A plain click does what Herdr does with any link; only Cmd-click goes to the mod.

## What it accepts

The mod takes every `jira-pane:` link (any letter case), so the system opener never gets one. It types only when the link is `jira-pane://fill?t=<value>` with exactly one `t` parameter, and `<value>` decodes to exactly `/fin`, `/sms` or `/smsc`. `%2F` and a plain `/` both work. Anything else, such as another parameter, a repeated `t`, `+`, a space, a control character, double encoding or uppercase letters, types nothing and shows a warning toast. If `hc` fails, an error toast shows its message.

Other links, `https:` included, are passed on to the next handler.

The keys are typed at the cursor with `hc keys`. A draft in the prompt gets the command inserted into it. Keys typed while Claude is busy land in the prompt box, as your own typing would.

## Limits

- Herdr may not hand a `jira-pane://` link to mods. If a Cmd-click does nothing, a possible fallback is an `https://jira-pane.invalid/fill?t=…` link, which needs a change in both jira-pane and this mod. Neither supports it today. Without the mod, such a link would open a browser tab to a dead host.
- A keyboard layout that types `/` from another key is not covered.

## Test

```sh
node test/jira-pane-links.mjs
```

It checks the allowlist and the handler offline, against a fake `herdr` module. It needs Node.js 22.15 or newer (`module.registerHooks`).

## Uninstall

1. Delete `~/.config/herdr-app/mods/jira-pane-links/`.
2. Remove `"jira-pane-links"` from the `link_handlers` of your layout in `~/.config/herdr-app/layouts/`. On the generated `main-move-tab` layout, run `node overrides/apply.mjs` instead: it drops the name of a mod that is gone.

jira-pane then draws plain text again after its next reload.

## Status

Tested offline and with `herdr-app check` on Herdr 0.1.20 / macOS. Not yet verified: a real Cmd-click.

## License

Apache-2.0. See [`LICENSE`](../LICENSE).
