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

// What can be moved from tab `tabId`. `spaces` and `panes` have the shapes of the mod API's
// spaces() and panes(). Returns { error } or { source, targets }.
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
  };
}

// terminal.keep places a terminal only on its own machine.
function targetsOf(spaces, space) {
  const machine = space.machine ?? null;
  return spaces.filter((s) => s.id !== space.id && (s.machine ?? null) === machine);
}

const LABEL_MAX = 24;

// The space list that the tab menu's "Move to space ▸" row opens for tab `tabId`:
// [{ label, args: { tab, to? } }], one row per other space, at most `max`; past that a last
// "More…" row opens the picker. No other space gives []. Split tabs get rows too; choosing
// one tells why it cannot move.
export function menuEntries(spaces, tabId, max = 8) {
  const space = spaces.find((s) => s.tabs.some((t) => t.id === tabId));
  if (!space) return [];
  const targets = targetsOf(spaces, space);
  const shown = targets.length > max ? targets.slice(0, max - 1) : targets;
  const rows = shown.map((s) => ({
    label: s.name.length > LABEL_MAX ? s.name.slice(0, LABEL_MAX - 1) + "…" : s.name,
    args: { tab: tabId, to: s.id },
  }));
  if (shown.length < targets.length) rows.push({ label: "More…", args: { tab: tabId } });
  return rows;
}

// The runner. `sh -c RUNNER move-tab <mode> ...`:
//   move <terminal> <from space> <to space> <tab name as JSON, "" = unnamed> [<pane name as JSON>]
//   sweep   finish moves whose runner died, print the failures runners left, and forget them
// Exit 0: moved. 3: this terminal is being moved already (a second request is the same one).
// Other codes: not moved as asked; the reason is on stderr and is left for the popup to show.
// One runner works at a time; a folder per terminal (pid and arguments) is the record a sweep
// finishes a move from when its runner was killed. A failed move opens the move-tab popup,
// whose sweep shows the failure as a toast. HERDR_MOVE_TAB_DIR moves the records and turns
// that popup off (the live test uses its own folder).
export const RUNNER = String.raw`
DIR=$HERDR_MOVE_TAB_DIR
[ -n "$DIR" ] || DIR=/tmp/herdr-move-tab
mkdir -p "$DIR" || exit 1
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
pane_of() {
  herdr-app ls 2>/dev/null | grep -A1 "\"terminal\": \"$1\"," | sed -n 's/.*"pane": "\([^"]*\)".*/\1/p' | head -n 1
}
holder_of() {
  herdr-app ls 2>/dev/null | awk -v p="\"pane\": \"$1\"" -v k="\"id\": \"$2" 'index($0, k) { id = $0 } index($0, p) { print id; exit }' | sed 's/.*"id": "\([^"]*\)".*/\1/'
}
wait_pane() {
  n=0
  while [ $n -lt 50 ]; do
    p=$(pane_of "$1")
    [ "$2" = gone ] && [ -z "$p" ] && return 0
    [ "$2" = here ] && [ -n "$p" ] && { printf '%s' "$p"; return 0; }
    sleep 0.1
    n=$((n + 1))
  done
  return 1
}
note() { printf '%s\n' "$1" >> "$DIR/failed"; printf '%s\n' "$1" >&2; FAILED=1; }
lock() {
  n=0
  until mkdir "$DIR/run.lock" 2>/dev/null; do
    pid=$(cat "$DIR/run.lock/pid" 2>/dev/null)
    if [ -n "$pid" ] && ! alive "$pid"; then rm -rf "$DIR/run.lock"; continue; fi
    n=$((n + 1))
    [ $n -gt 300 ] && return 1
    sleep 0.1
  done
  echo $$ > "$DIR/run.lock/pid"
}
unlock() { rm -rf "$DIR/run.lock"; }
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
finish() {
  if [ -n "$(pane_of "$T")" ]; then rm -rf "$DIR/$T.lock"; return; fi
  show
  r=$?
  if [ $r -eq 0 ]; then land; rm -rf "$DIR/$T.lock"; return; fi
  if [ $r -eq 2 ]; then note "Terminal $T has ended."; rm -rf "$DIR/$T.lock"; return; fi
  note "Terminal $T is running but has no pane. Show it with: herdr-app do terminal.keep '{\"terminal\":\"$T\"}'"
}
sweep() {
  for d in "$DIR"/*.lock; do
    [ -d "$d" ] && [ "$d" != "$DIR/run.lock" ] || continue
    pid=$(cat "$d/pid" 2>/dev/null)
    alive "$pid" && continue
    [ "$d" = "$DIR/$OWN.lock" ] && continue
    { read -r T; read -r FROM; read -r TO; read -r TABNAME; read -r PANENAME; } < "$d/args" || { rm -rf "$d"; continue; }
    finish
  done
}
FAILED=0
case $1 in
move)
  T=$2 FROM=$3 TO=$4 TABNAME=$5 PANENAME=$6 OWN=$2
  if ! mkdir "$DIR/$T.lock" 2>/dev/null; then
    pid=$(cat "$DIR/$T.lock/pid" 2>/dev/null)
    { [ -z "$pid" ] || alive "$pid"; } && exit 3
    rm -rf "$DIR/$T.lock"
    mkdir "$DIR/$T.lock" || exit 3
  fi
  echo $$ > "$DIR/$T.lock/pid"
  printf '%s\n' "$T" "$FROM" "$TO" "$TABNAME" "$PANENAME" > "$DIR/$T.lock/args"
  lock || { rm -rf "$DIR/$T.lock"; echo "Another move did not finish within 30 s; nothing was moved." >&2; exit 1; }
  ( T= FROM= TO= TABNAME= PANENAME=; sweep )
  out=$(herdr-app do terminal.park "{\"terminal\":\"$T\"}" 2>&1)
  if [ $? -ne 0 ]; then
    rm -rf "$DIR/$T.lock"
    unlock
    echo "Nothing was moved: $out" >&2
    exit 1
  fi
  if wait_pane "$T" gone || wait_pane "$T" gone || wait_pane "$T" gone; then
    finish
  else
    # The park may still land later: the record stays, and the next sweep shows the terminal.
    note "The tab of terminal $T did not leave within 15 s; nothing was moved. If it disappears later, open Move tab again: that shows it."
  fi
  unlock
  ;;
sweep)
  OWN=
  lock || exit 1
  sweep
  unlock
  if [ -f "$DIR/failed" ]; then cat "$DIR/failed"; rm -f "$DIR/failed"; fi
  exit 0
  ;;
*) echo "usage: move|sweep" >&2; exit 2 ;;
esac
if [ $FAILED -ne 0 ]; then
  # The popup's sweep reads the default folder only.
  [ -z "$HERDR_MOVE_TAB_DIR" ] && herdr-app do mod.open '{"name":"move-tab"}' >/dev/null 2>&1
  exit 1
fi
exit 0
`;

// The arguments of `exec("/bin/sh", ...)` that run the runner.
export function runnerArgs(mode, source, to) {
  if (mode !== "move") return ["-c", RUNNER, "move-tab", mode];
  const tabName = JSON.stringify(source.tab_named ? source.tab_name : "");
  const paneName = source.pane_name ? JSON.stringify(source.pane_name) : "";
  return ["-c", RUNNER, "move-tab", "move", source.terminal, source.space, to, tabName, paneName];
}

// The runner needs a few seconds at most; exec stops a program after 30 s unless told more.
export const RUN_LIMIT = { timeout: 120000 };
