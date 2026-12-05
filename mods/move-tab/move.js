// Moves a tab's terminal to another space and keeps its program running.
// Herdr has no tab.move into another space, so a move is three app commands:
//   terminal.park  (the pane goes, the terminal keeps running in herdr-core)
//   space.select   (show the target space)
//   terminal.keep  (give the terminal a pane again: a new last tab in the shown space)
// and then the old tab and pane names.
//
// The steps run in RUNNER, a shell script that runs as its own process, not in a view. A
// popup or a menu can close at any moment, and Herdr can drop a mod's pending host call
// (an `exec` started from a promise chain that another view's render drained belongs to
// that view, and is cancelled with it). Either one stopped the old in-view engine between
// park and keep, and left the terminal without a pane. The runner does not depend on any
// view: once started it shows the terminal again, in the target space, else back in the
// source space, else in the space that is shown.

// What can be moved from tab `tabId`, from the mod API's spaces() and panes(): { error }, or
// { source, targets, choices } where `choices` is `targets` with the source space in its place.
export function inspect(spaces, panes, tabId) {
  const space = spaces.find((s) => s.tabs.some((t) => t.id === tabId));
  if (!space) return { error: "No tab to move." };
  const tab = space.tabs.find((t) => t.id === tabId);
  const own = panes.filter((p) => p.tab === tabId);
  if (own.length !== 1 || !own[0].terminal) {
    return { error: "Only a tab with one terminal pane can move. Close its other panes first." };
  }
  return {
    source: {
      space: space.id, space_name: space.name, last: space.tabs.length === 1,
      tab: tab.id, tab_name: tab.name, tab_named: tab.named,
      terminal: own[0].terminal, pane_name: own[0].name ?? null,
    },
    targets: targetsOf(spaces, space),
    choices: sameMachine(spaces, space),
  };
}

// terminal.keep places a terminal only on its own machine.
const sameMachine = (spaces, space) => spaces.filter((s) => (s.machine ?? null) === (space.machine ?? null));
const targetsOf = (spaces, space) => sameMachine(spaces, space).filter((s) => s !== space);

// Rows { label, args: { tab, to? }, current? } of the "Move to space" list for tab `tabId`, []
// with no other space: every space of its machine in order, its own marked `current`, and past
// `max` a last "More…" row (the picker) that never hides the own space.
export function menuEntries(spaces, tabId, max = 8) {
  const space = spaces.find((s) => s.tabs.some((t) => t.id === tabId));
  if (!space) return [];
  const all = sameMachine(spaces, space);
  if (all.length < 2) return [];
  const shown = all.length > max ? all.slice(0, max - 1) : all;
  if (!shown.includes(space)) shown[shown.length - 1] = space;
  const rows = shown.map((s) => ({ label: s.name, args: { tab: tabId, to: s.id }, ...(s === space && { current: true }) }));
  if (shown.length < all.length) rows.push({ label: "More…", args: { tab: tabId } });
  return rows;
}

// The runner. `sh -c RUNNER move-tab <mode> ...`:
//   move <terminal> <from space> <to space> <tab name as JSON, "" = unnamed> [<pane name as JSON>]
//   sweep   finish moves whose runner died, print the failures runners left, and forget them
// Exit 0: moved. 3: this terminal is being moved already (a second request is the same one).
// Other codes: not moved as asked; the reason is on stderr and in the failure notes.
// One runner works at a time; a folder per terminal (pid and arguments) is the record a sweep
// finishes a move from when its runner was killed. A failed move opens the move-tab popup,
// whose sweep shows the failure as a toast. The records live in a folder of this user only;
// HERDR_MOVE_TAB_DIR moves them and turns that popup off (the tests use their own folder).
// Every value reaches the script as an argument and is only ever expanded inside quotes.
export const RUNNER = String.raw`
DIR=$HERDR_MOVE_TAB_DIR
if [ -z "$DIR" ]; then
  DIR=$TMPDIR
  [ -n "$DIR" ] || DIR=/tmp
  DIR=$DIR/herdr-move-tab-$(id -u)
fi
mkdir -p -m 700 "$DIR" 2>/dev/null
if [ ! -d "$DIR" ] || [ -L "$DIR" ] || [ ! -O "$DIR" ]; then
  echo "$DIR is not a folder of this user; nothing was moved." >&2
  exit 1
fi
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
# A record or lock made less than a minute ago whose pid is not written yet.
young() { [ -z "$(find "$1" -maxdepth 0 -mmin +1 2>/dev/null)" ]; }
# The pane of terminal $1, empty when it has none; status 2 when Herdr did not answer.
pane_of() {
  ls_out=$(herdr-app ls 2>/dev/null) || return 2
  printf '%s\n' "$ls_out" | grep -F -A1 -e "\"terminal\": \"$1\"," | sed -n 's/.*"pane": "\([^"]*\)".*/\1/p' | head -n 1
}
# The id with prefix $2 (sp, tb; "machine/" first on another machine) that holds pane $1.
holder_of() {
  herdr-app ls 2>/dev/null | awk -v p="\"pane\": \"$1\"" -v k="$2" '$0 ~ ("\"id\": \"([^\"/]*/)?" k) { id = $0 } index($0, p) { print id; exit }' | sed 's/.*"id": "\([^"]*\)".*/\1/'
}
wait_pane() {
  n=0
  while [ $n -lt 50 ]; do
    if p=$(pane_of "$1"); then
      [ "$2" = gone ] && [ -z "$p" ] && return 0
      [ "$2" = here ] && [ -n "$p" ] && { printf '%s' "$p"; return 0; }
    fi
    sleep 0.1
    n=$((n + 1))
  done
  return 1
}
note() { printf '%s\n' "$1" >> "$DIR/failed"; printf '%s\n' "$1" >&2; FAILED=1; }
lock() {
  n=0
  until ln -s "$$" "$DIR/run.pid" 2>/dev/null; do
    pid=$(readlink "$DIR/run.pid" 2>/dev/null)
    if ! alive "$pid"; then
      [ "$(readlink "$DIR/run.pid" 2>/dev/null)" = "$pid" ] && rm -f "$DIR/run.pid"
      continue
    fi
    n=$((n + 1))
    [ $n -gt 300 ] && return 1
    sleep 0.1
  done
}
unlock() { rm -f "$DIR/run.pid"; }
show() {
  for S in "$TO" "$FROM" ""; do
    if [ -n "$S" ]; then herdr-app do space.select "{\"id\":\"$S\"}" >/dev/null 2>&1 || continue; fi
    out=$(herdr-app do terminal.keep "{\"terminal\":\"$T\"}" 2>&1)
    case $out in *"no running terminal"*) return 2 ;; esac
    P=$(wait_pane "$T" here) && return 0
  done
  return 1
}
land() {
  TAB=$(holder_of "$P" tb)
  SP=$(holder_of "$P" sp)
  [ -n "$TAB" ] && herdr-app do tab.rename "{\"id\":\"$TAB\",\"name\":$TABNAME}" >/dev/null 2>&1
  [ -n "$PANENAME" ] && herdr-app do pane.rename "{\"pane\":\"$P\",\"name\":$PANENAME}" >/dev/null 2>&1
  [ -n "$TAB" ] && herdr-app do tab.select "{\"id\":\"$TAB\"}" >/dev/null 2>&1
  herdr-app do pane.focus "{\"pane\":\"$P\"}" >/dev/null 2>&1
  [ "$SP" = "$TO" ] && return 0
  if [ "$SP" = "$FROM" ]; then note "Terminal $T could not go to the target space; its tab is back where it was."
  else note "Terminal $T could not go to the target space; its tab is in the space that was shown."; fi
}
# Shows terminal $T from record $L. A terminal that stays without a pane is tried by three
# sweeps, then only the note with the command that shows it is left.
finish() {
  p=$(pane_of "$T") || { note "Herdr did not answer about terminal $T. Open Move tab again to finish the move."; return; }
  if [ -n "$p" ]; then rm -rf "$L"; return; fi
  show
  r=$?
  if [ $r -eq 0 ]; then land; rm -rf "$L"; return; fi
  if [ $r -eq 2 ]; then note "Terminal $T has ended."; rm -rf "$L"; return; fi
  note "Terminal $T is running but has no pane. Show it with: herdr-app do terminal.keep '{\"terminal\":\"$T\"}'"
  n=$(cat "$L/tries" 2>/dev/null)
  [ -n "$n" ] || n=0
  n=$((n + 1))
  if [ $n -ge 3 ]; then rm -rf "$L"; else echo "$n" > "$L/tries"; fi
}
sweep() {
  for L in "$DIR"/*.lock; do
    [ -d "$L" ] && [ "$L" != "$OWN" ] || continue
    pid=$(cat "$L/pid" 2>/dev/null)
    if [ -n "$pid" ]; then alive "$pid" && continue; else young "$L" && continue; fi
    { read -r T; read -r FROM; read -r TO; read -r TABNAME; read -r PANENAME; } < "$L/args" || { rm -rf "$L"; continue; }
    finish
  done
}
FAILED=0
case $1 in
move)
  T=$2 FROM=$3 TO=$4 TABNAME=$5 PANENAME=$6
  L=$DIR/$(printf '%s' "$T" | tr / _).lock
  OWN=$L
  if ! mkdir "$L" 2>/dev/null; then
    pid=$(cat "$L/pid" 2>/dev/null)
    if [ -n "$pid" ]; then alive "$pid" && exit 3; else young "$L" && exit 3; fi
    rm -rf "$L"
    mkdir "$L" || exit 3
  fi
  echo $$ > "$L/pid"
  printf '%s\n' "$T" "$FROM" "$TO" "$TABNAME" "$PANENAME" > "$L/args"
  if ! lock; then
    rm -rf "$L"
    note "Another move did not finish within 30 s; nothing was moved."
  else
    ( sweep )
    out=$(herdr-app do terminal.park "{\"terminal\":\"$T\"}" 2>&1)
    if [ $? -ne 0 ]; then
      rm -rf "$L"
      note "Nothing was moved: $(printf '%s' "$out" | tr '\n' ' ')"
    elif wait_pane "$T" gone || wait_pane "$T" gone || wait_pane "$T" gone; then
      finish
    else
      # The park may still land later: the record stays, and the next sweep shows the terminal.
      note "The tab of terminal $T did not leave within 15 s; nothing was moved. If it disappears later, open Move tab again: that shows it."
    fi
    unlock
  fi
  ;;
sweep)
  OWN=
  lock || exit 1
  sweep
  if [ -f "$DIR/failed" ]; then cat "$DIR/failed"; rm -f "$DIR/failed"; fi
  unlock
  exit 0
  ;;
*) echo "usage: move|sweep" >&2; exit 2 ;;
esac
# A failure here, or one the sweep above met, is shown by the popup's sweep (the default folder only).
if [ $FAILED -ne 0 ] || [ -s "$DIR/failed" ]; then
  [ -z "$HERDR_MOVE_TAB_DIR" ] && herdr-app do mod.open '{"name":"move-tab"}' >/dev/null 2>&1
fi
[ $FAILED -eq 0 ] || exit 1
exit 0
`;

// The arguments of `exec("/bin/sh", ...)` that run the runner.
export function runnerArgs(mode, source, to) {
  if (mode !== "move") return ["-c", RUNNER, "move-tab", mode];
  const tabName = JSON.stringify(source.tab_named ? source.tab_name : "");
  const paneName = source.pane_name ? JSON.stringify(source.pane_name) : "";
  return ["-c", RUNNER, "move-tab", "move", source.terminal, source.space, to, tabName, paneName];
}

// A move takes a few seconds, but waits on Herdr can add up: exec's maximum, not its 30 s default.
export const RUN_LIMIT = { timeout: 600000 };
