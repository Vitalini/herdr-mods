// Reads what a sleep needs to know about a Claude Code session.
import { exec, readTextFile, home } from "herdr";
import { parseJson as parse } from "./sleep.js";

export const readCore = () => readTextFile(`${home()}/.local/state/herdr-core/default/terminals.json`).catch(() => null);

// One terminal of the core's state file, by address.
export const coreTerminal = (text, address) => Object.values(parse(text)?.terminals ?? {}).find((t) => t?.address === address) ?? null;

export const pidFile = async (pid) => parse(await readTextFile(`${home()}/.claude/sessions/${pid}.json`).catch(() => null));

// Prints the transcript found (the expected path, else the session's file in any project folder), then the Claude process's children and pgrep's exit code.
export const FACTS = String.raw`pid=$1 t=$2 sid=$3 h=$4
f=
if [ -n "$sid" ]; then
  for x in "$t" "$h"/.claude/projects/*/"$sid".jsonl; do
    if [ -n "$x" ] && [ -f "$x" ]; then f=$x; break; fi
  done
fi
printf '%s\n' "$f"
if [ -n "$pid" ]; then pgrep -l -P "$pid"; echo "pgrep $?"; fi`;

// Adapted from plopoyop/herdr-agent-sleep mods/agent-sleep/adapters.js claudeBackgroundWork (056075e, MIT, Copyright (c) 2026 Clément Hubert).
// { transcript: path or null, shells: the shell children of `pid`, null when they cannot be read }.
export async function sessionFacts(pid, expected, session) {
  const r = await exec("/bin/sh", ["-c", FACTS, "sleep-tab", String(pid ?? ""), expected ?? "", session ?? "", home()]).catch(() => null);
  if (!r || r.code !== 0) return { transcript: null, shells: null };
  const lines = r.stdout.split("\n");
  const code = /^pgrep (\d+)$/m.exec(r.stdout)?.[1];
  const names = lines.slice(1).filter((l) => /^\d+\s/.test(l)).map((l) => l.trim().split(/\s+/)[1]);
  const shells = code === "0" || code === "1" ? names.filter((n) => /^-?(bash|sh|zsh|fish|dash)$/.test(n)) : pid ? null : [];
  return { transcript: lines[0] || null, shells };
}
