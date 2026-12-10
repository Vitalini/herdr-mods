// The sleep-tab list `{ v: 1, rev, entries }` in the shared key KEY and its rules, free of host calls so the tab menu and the tab bar can use them too.

export const KEY = "sleep-tab.tabs";
// When the list popup last closed: the press that closes it also reaches the chip under it.
export const CLOSED_KEY = "sleep-tab.closed-at";
export const MOD = "sleep-tab";
export const ICON = "mods/sleep-tab/moon.svg";
export const SCREEN_MAX = 16 * 1024;
// A waking entry stays hidden this long, unless a live terminal shows its session.
export const WAKING_MS = 15000;
// Without a kept copy, Claude Code deletes a conversation 30 days after its last change.
export const OLD_MS = 25 * 86400000;
// From this many entries the list shows a search field.
export const SEARCH_FROM = 9;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isClaudePane = (p) => !!p?.terminal && (p.program?.key === "claude" || p.app === "claude-code");
export const isEntryId = (id) => typeof id === "string" && /^[a-z0-9]{8,32}$/.test(id);
export const newId = (now, random = Math.random) => `${now.toString(36)}${random().toString(36).slice(2, 10)}`.replace(/[^a-z0-9]/g, "").slice(0, 32);

// The tab-status mod's label, kept at sleep and put back at wake; its rules are repeated here so neither mod needs the other.
export const STATUS_KEY = "tab-status";
export const STATUS_MARKS = [
  { value: "wait", tip: "Waits for you", color: "ansi3" },
  { value: "ready", tip: "Ready to merge", color: "ansi2" },
  { value: "done", tip: "Done, can close", color: null },
];
export const statusMark = (value) => STATUS_MARKS.find((m) => m.value === value) ?? null;
// The most urgent tab-status value among these terminals, or null.
export function statusOf(addresses, terminals) {
  const values = new Set(terminals.filter((t) => addresses.includes(t.address)).map((t) => t.labels?.[STATUS_KEY]));
  return STATUS_MARKS.find((m) => values.has(m.value))?.value ?? null;
}

// The popups other mods open: the sleep of one tab, and the list of one space (`select` with `wake` wakes that entry).
export const sleepSpec = (tab) => ({ mod: MOD, kind: "popup", at: "top", offset: 40, frame: "none", width: 520, height: 0.5, props: { sleep: tab } });
export const listSpec = (space) => ({ mod: MOD, kind: "popup", frame: "none", width: 880, height: 480, props: { space } });

// { list } from a shared value: an empty list when there is none, null when it cannot be read.
export function readList(value) {
  if (value == null) return { list: { v: 1, rev: 0, entries: [] } };
  const ok = value.v === 1 && Number.isInteger(value.rev) && Array.isArray(value.entries);
  return { list: ok ? value : null };
}

export const parseJson = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

// The list to write to: the shared one, else the backup when the shared one is missing (an empty backup too, so new revs stay above the kept ones) or unreadable with entries in the backup, else null so nothing writes over an unreadable list.
export function recover(value, snapshotText) {
  const shared = readList(value).list;
  if (shared && value != null) return { list: shared, restored: 0 };
  const parsed = parseJson(snapshotText);
  const snap = parsed ? readList(parsed).list : null;
  if (snap && (snap.entries.length || value == null)) return { list: snap, restored: snap.entries.length };
  return { list: value == null ? shared : null, restored: 0 };
}

const next = (list, entries) => ({ v: 1, rev: list.rev + 1, entries });
export const withEntry = (list, entry) => next(list, [...list.entries.filter((e) => e.id !== entry.id), entry]);
export const without = (list, ids) => next(list, list.entries.filter((e) => !ids.includes(e.id)));
export const patch = (list, id, fields) => next(list, list.entries.map((e) => (e.id === id ? { ...e, ...fields } : e)));

export const sessionOf = (argv) => {
  const i = Array.isArray(argv) ? argv.indexOf("--resume") : -1;
  return i < 0 ? null : argv[i + 1] ?? null;
};
const isClaude = (argv) => Array.isArray(argv) && typeof argv[0] === "string" && /(^|\/)claude$/.test(argv[0]);
// Only a `claude ... --resume <uuid>` argv of plain strings is ever started.
export const sendable = (argv) =>
  isClaude(argv) && argv.every((w) => typeof w === "string" && !/[\x00-\x1f\x7f]/.test(w)) && UUID.test(sessionOf(argv) ?? "");

// Adapted from fakie-dev/herdr-suspender src/adapters/common.ts uuidIn (24ce751, MIT, Copyright (c) 2026 fakie-dev).
const uuidIn = (args) => {
  for (const arg of args) {
    const m = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.exec(arg);
    if (m) return m[0].toLowerCase();
  }
  return null;
};

// Adapted from fakie-dev/herdr-suspender src/adapters/claude.ts discoverSession (24ce751, MIT, Copyright (c) 2026 fakie-dev).
// The session of a Claude Code foreground process: the core's live record of that process, else its pid file, else a --resume id in its argv.
export function pickResume(core, fg, pidFile) {
  if (!fg || !isClaude(fg.argv)) return null;
  const record = Object.values(core?.resume?.words ?? {})
    .filter((w) => w?.record && w.record.gone_since === null && w.record.owner?.pid === fg.pid && sendable(w.record.argv))
    .sort((a, b) => b.time - a.time)[0]?.record;
  if (record) return { argv: record.argv, session: sessionOf(record.argv), cwd: record.reported_cwd ?? null, source: "core" };
  const own = pidFile?.pid === fg.pid && UUID.test(pidFile.sessionId ?? "") ? pidFile : null;
  const argvId = fg.argv.some((a) => a === "--resume" || a === "-r" || a === "--session-id") ? uuidIn(fg.argv) : null;
  const session = own?.sessionId ?? argvId;
  if (!session) return null;
  const skip = fg.argv.includes("--dangerously-skip-permissions") ? ["--dangerously-skip-permissions"] : [];
  return { argv: [fg.argv[0], ...skip, "--resume", session], session, cwd: own?.cwd ?? null, source: own ? "pid-file" : "argv" };
}

// Adapted from fakie-dev/herdr-suspender src/adapters/claude.ts projectName (24ce751, MIT, Copyright (c) 2026 fakie-dev).
export const transcriptPath = (home, cwd, session) => `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, "-")}/${session}.jsonl`;

// Claude's status line names work that goes on while its prompt is idle ("1 shell still running").
const BACKGROUND = /\b\d+\s+(background\s+)?(shells?|bash(es)?|tasks?|agents?|jobs?|loops?)\b.*\brunning\b/i;

// Why a sleep asks first (`shells` is null when the Claude process's children could not be read).
export function guardReasons({ status, msg = null, pidStatus = null, shells = [], panes = 1, verified }) {
  const working = status === "working" || status === "blocked";
  const background = BACKGROUND.test(msg ?? "") || pidStatus === "shell" || (pidStatus === "busy" && !working) || shells === null || shells.length > 0;
  return [working && "working", background && "background", panes > 1 && "panes", !verified && "unverified"].filter(Boolean);
}

const utf8 = (s) => {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};

// The last rows of a screen that fit in `max` bytes.
export function capScreen(text, max = SCREEN_MAX) {
  const rows = String(text ?? "").replace(/\s+$/, "").split("\n");
  const kept = [];
  let size = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    size += utf8(rows[i]) + 1;
    if (size > max) break;
    kept.unshift(rows[i]);
  }
  return kept.join("\n");
}

// The space an entry wakes into: its own, else the one named space of the same name, else null.
export function homeSpace(entry, spaces) {
  const local = spaces.filter((s) => s.machine == null);
  const own = local.find((s) => s.id === entry.space_id);
  if (own) return own;
  const named = entry.space_named ? local.filter((s) => s.named && s.name === entry.space_name) : [];
  return named.length === 1 ? named[0] : null;
}

// The live terminal whose launcher argv or foreground argv names `session` after --resume.
export const terminalOf = (terminals, session, fields = ["argv", "foreground"]) =>
  !session ? null : terminals.find((t) => fields.some((f) => sessionOf(f === "foreground" ? t.foreground?.argv : t[f]) === session))?.address ?? null;

// The terminal in the core's state file whose live resume record names `session`, if it is live.
export function recordOf(coreText, session, live) {
  const core = parseJson(coreText);
  if (!core || !session) return null;
  for (const t of Object.values(core.terminals ?? {})) {
    const words = Object.values(t?.resume?.words ?? {});
    if (live.has(t.address) && words.some((w) => w?.record?.gone_since === null && sessionOf(w.record.argv) === session)) return t.address;
  }
  return null;
}

// The entries to show, newest first, of one space or of all, without waking entries and entries whose tab is still open.
export function visibleEntries(list, { spaces, now, space = null }) {
  const open = new Set(spaces.flatMap((s) => s.tabs.map((t) => t.id)));
  return (list?.entries ?? [])
    .filter((e) => isEntryId(e?.id) && !(e.waking_at && now - e.waking_at < WAKING_MS) && !open.has(e.tab_id))
    .filter((e) => space === null || homeSpace(e, spaces)?.id === space)
    .sort((a, b) => b.slept_at - a.slept_at);
}

// Waking entries to drop (their session runs in a live terminal) and to show again (WAKING_MS passed without one).
export function settleWaking(list, terminals, now) {
  const drop = [];
  const clear = [];
  for (const e of list.entries) {
    if (!e.waking_at) continue;
    if (terminalOf(terminals, e.session)) drop.push(e.id);
    else if (now - e.waking_at >= WAKING_MS) clear.push(e.id);
  }
  return { drop, clear };
}

export function filterBy(entries, text, spaceName = (e) => e.space_name) {
  const f = text.trim().toLowerCase();
  if (!f) return entries;
  return entries.filter((e) => [e.tab_name, e.title, e.folder, spaceName(e)].some((v) => String(v ?? "").toLowerCase().includes(f)));
}

// A folder under the home folder as ~/…, shorter in the preview.
export const tilde = (folder, homeDir) => (folder && homeDir && folder.startsWith(`${homeDir}/`) ? `~${folder.slice(homeDir.length)}` : folder);

export function age(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

// Whether an entry can wake, with the reason when it cannot and a note the person should see when it can.
export function wakeState(entry, check, now) {
  if (!check) return { ok: false, reason: "Checking…" };
  if (!check.folder) return { ok: false, reason: `The folder ${entry.folder} is gone.` };
  if (!entry.resume_argv) return { ok: true, note: "Wakes as a plain shell tab: no saved conversation was found when it went to sleep." };
  if (!check.conv && !check.copy) return { ok: false, reason: "The conversation is gone: Claude Code deleted it and no copy was kept." };
  if (!check.conv) return { ok: true, note: "Claude Code deleted the conversation; Wake puts the kept copy back." };
  if (!check.copy && now - entry.slept_at > OLD_MS) return { ok: true, note: "No copy of the conversation was kept: Claude Code deletes it 30 days after its last change." };
  return { ok: true, note: null };
}

// `sh -c WAKE sleep-tab-wake <copy> <transcript> <argv...>` restores a deleted conversation from the copy, marks it changed now so Claude's cleanup keeps it, drops the copy only when all of it is back, and starts the argv.
export const WAKE = String.raw`c=$1 t=$2
shift 2
back=1
if [ -n "$t" ] && [ -f "$c/conv.jsonl" ]; then
  (
    umask 077
    clone() { rm -rf "$2"; cp -cR "$1" "$2" 2>/dev/null && return; rm -rf "$2"; cp -R "$1" "$2"; }
    [ -f "$t" ] || { mkdir -p "$(dirname "$t")" && clone "$c/conv.jsonl" "$t.sleep-tab" && mv "$t.sleep-tab" "$t"; } || exit 1
    r=$(dirname "$t")/$(basename "$t" .jsonl)/tool-results
    [ ! -d "$c/tool-results" ] || [ -d "$r" ] || { mkdir -p "$(dirname "$r")" && clone "$c/tool-results" "$r" && find "$r" -exec touch {} +; }
  ) || back=
fi
if [ -n "$t" ] && [ -f "$t" ]; then touch "$t"; fi
if [ -z "$back" ]; then
  echo "sleep-tab: the conversation could not be put back in full; its copy stays in $c" >&2
elif [ -n "$t" ] && [ -f "$t" ]; then
  rm -rf "$c"
fi
exec "$@"`;

// The argv of a woken tab, or null for a plain shell tab.
export const wakeArgv = (entry, store) =>
  sendable(entry.resume_argv) ? ["/bin/sh", "-c", WAKE, "sleep-tab-wake", `${store}/convs/${entry.id}`, entry.transcript ?? "", ...entry.resume_argv] : null;
