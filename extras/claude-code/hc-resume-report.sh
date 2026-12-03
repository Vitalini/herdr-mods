#!/bin/sh
# Tells Herdr Core (OSC 7577) how to resume this Claude session, so a kept
# terminal restarts `claude --resume <id>` after a reboot instead of a bare shell.
# Usage: hook mode reads the SessionStart JSON on stdin; manual mode is
#   OSC7577_TOKEN=<token> hc-resume-report.sh <claude-pid> <session-id>

[ -n "${OSC7577_TOKEN:-}" ] || exit 0

is_claude() {
  first=$(/bin/ps -o args= -p "$1" 2>/dev/null); first=${first%% *}
  case "$first" in claude|*/claude) return 0 ;; esac
  return 1
}

if [ $# -ge 2 ]; then
  pid=$1
  session=$2
else
  input=$(cat 2>/dev/null)
  case "$input" in *'"agent_id"'*) exit 0 ;; esac
  session=$(printf '%s' "$input" | sed -n 's/.*"session_id" *: *"\([0-9a-fA-F-]\{36\}\)".*/\1/p' | head -1)
  pid=$PPID
  for _ in 1 2 3 4 5 6; do
    is_claude "$pid" && break
    pid=$(/bin/ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
    [ -n "$pid" ] && [ "$pid" -gt 1 ] || exit 0
  done
fi

[ -n "$session" ] && [ -n "$pid" ] || exit 0
args=$(/bin/ps -o args= -p "$pid" 2>/dev/null)
is_claude "$pid" || exit 0
tty=$(/bin/ps -o tty= -p "$pid" 2>/dev/null | tr -d ' ')
[ -w "/dev/$tty" ] || exit 0
cwd=$(/usr/sbin/lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')

b64() { printf '%s' "$1" | base64 | tr -d '\r\n'; }

argv=$(b64 "$(command -v claude || echo claude)")
case " $args " in *' --dangerously-skip-permissions '*) argv="$argv,$(b64 --dangerously-skip-permissions)" ;; esac
argv="$argv,$(b64 --resume),$(b64 "$session")"

body="pid=$pid:time=$(date +%s):argv=$argv"
[ -d "$cwd" ] && body="$body:cwd=$(b64 "$cwd")"
mac=$(printf '%s:%s' "$body" "$OSC7577_TOKEN" | shasum -a 256)
printf '\033]7577;%s:mac=%s\033\\' "$body" "${mac%% *}" > "/dev/$tty" 2>/dev/null
exit 0
