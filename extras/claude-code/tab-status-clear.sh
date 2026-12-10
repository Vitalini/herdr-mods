#!/bin/sh
# Claude Code UserPromptSubmit hook: a new prompt in a Herdr tab clears that terminal's tab-status label, silently, with exit 0 and without waiting for hc.

cat >/dev/null 2>&1
[ -n "${HC_TERMINAL_ID:-}" ] || exit 0
command -v hc >/dev/null 2>&1 || exit 0
hc label "$HC_TERMINAL_ID" tab-status= </dev/null >/dev/null 2>&1 &
exit 0
