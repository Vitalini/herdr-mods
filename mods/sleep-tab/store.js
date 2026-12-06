// The sleeping tabs' files in `<app home>/sleep-tab/` (folders 700, files 600): screens/<id>.txt, convs/<id>/ (the conversation copy) and the newest five tabs-<rev>.json lists.
import { exec, appHome, readTextFile } from "herdr";
import { isEntryId } from "./sleep.js";

export const dir = () => `${appHome()}/sleep-tab`;

// Every value reaches the script as a quoted argument, and copies are APFS clones (`cp -c`) that take no room while Claude Code's own files exist.
export const SCRIPT = String.raw`mode=$1 D=$2
shift 2
umask 077
mkdir -p "$D/screens" "$D/convs" 2>/dev/null
chmod 700 "$D" "$D/screens" "$D/convs" 2>/dev/null
if [ ! -d "$D" ] || [ -L "$D" ] || [ ! -O "$D" ]; then
  echo "$D is not a folder of this user" >&2
  exit 1
fi
clone() { rm -rf "$2"; cp -cR "$1" "$2" 2>/dev/null && return; rm -rf "$2"; cp -R "$1" "$2"; }
lists() { ls "$D" | sed -n 's/^tabs-\([0-9][0-9]*\)\.json$/\1/p' | sort -rn; }
case $mode in
keep)
  id=$1 t=$3
  printf '%s\n' "$2" > "$D/screens/$id.txt.tmp" && mv "$D/screens/$id.txt.tmp" "$D/screens/$id.txt" || exit 1
  if [ -n "$t" ] && [ -f "$t" ]; then
    c=$D/convs/$id
    r=$(dirname "$t")/$(basename "$t" .jsonl)/tool-results
    rm -rf "$c.tmp" && mkdir "$c.tmp" && clone "$t" "$c.tmp/conv.jsonl" &&
      { [ ! -d "$r" ] || clone "$r" "$c.tmp/tool-results"; } &&
      chmod -R go= "$c.tmp" && rm -rf "$c" && mv "$c.tmp" "$c" && echo kept
  fi
  ;;
unscreen) rm -f "$D/screens/$1.txt" ;;
remove) rm -rf "$D/screens/$1.txt" "$D/convs/$1" ;;
snapshot)
  printf '%s\n' "$2" > "$D/tabs-$1.json.tmp" && mv "$D/tabs-$1.json.tmp" "$D/tabs-$1.json" || exit 1
  lists | tail -n +6 | while read -r n; do rm -f "$D/tabs-$n.json"; done
  ;;
newest)
  n=$(lists | head -n 1)
  [ -z "$n" ] || cat "$D/tabs-$n.json"
  ;;
sweep)
  for f in "$D"/screens/* "$D"/convs/*; do
    [ -e "$f" ] || continue
    n=$(basename "$f" .txt)
    for id; do [ "$n" = "$id" ] && continue 2; done
    [ -z "$(find "$f" -prune -mtime -1)" ] || continue
    rm -rf "$f"
  done
  ;;
check)
  [ -n "$1" ] && [ -d "$1" ] && echo folder
  [ -n "$2" ] && [ -f "$2" ] && echo conv
  [ -f "$D/convs/$3/conv.jsonl" ] && echo copy
  exit 0
  ;;
esac`;

const sh = (mode, ...args) => exec("/bin/sh", ["-c", SCRIPT, "sleep-tab", mode, dir(), ...args]);
const quiet = (p) => p.catch(() => null);

// Writes the screen and, for a `transcript`, a copy of the conversation; true when the copy was made.
export async function keep(id, screen, transcript) {
  if (!isEntryId(id)) return false;
  const r = await quiet(sh("keep", id, screen, transcript ?? ""));
  return r?.code === 0 && r.stdout.includes("kept");
}

// These start a process and return at once: it finishes even when the popup closes.
export const remove = (id, screenOnly = false) => isEntryId(id) && quiet(sh(screenOnly ? "unscreen" : "remove", id));
export const snapshot = (list) => quiet(sh("snapshot", String(list.rev), JSON.stringify(list)));
// Files of entries not in `ids` go once they are a day old: a sleep still waiting for its commit, or a copy a wake could not put back, has none yet.
export const sweep = (ids) => quiet(sh("sweep", ...ids.filter(isEntryId)));

export async function newest() {
  const r = await quiet(sh("newest"));
  return r?.code === 0 && r.stdout.trim() ? r.stdout : null;
}

// { folder, conv, copy }: which of them exist now.
export async function check(entry) {
  const r = await quiet(sh("check", entry.folder ?? "", entry.transcript ?? "", isEntryId(entry.id) ? entry.id : "-"));
  const has = (w) => new RegExp(`^${w}$`, "m").test(r?.stdout ?? "");
  return { folder: has("folder"), conv: has("conv"), copy: has("copy") };
}

export const screen = (id) => (isEntryId(id) ? readTextFile(`${dir()}/screens/${id}.txt`).catch(() => null) : Promise.resolve(null));
