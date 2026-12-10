#!/bin/sh
# Claude Code UserPromptSubmit hook for the tab-status mod: a new prompt in a
# Herdr tab clears that terminal's tab-status label, so the tab shows no mark
# while the session works. Silent (a hook's output would reach the prompt),
# always exits 0, and never waits for hc.

cat >/dev/null 2>&1
[ -n "${HC_TERMINAL_ID:-}" ] || exit 0
command -v hc >/dev/null 2>&1 || exit 0
hc label "$HC_TERMINAL_ID" tab-status= </dev/null >/dev/null 2>&1 &
exit 0
