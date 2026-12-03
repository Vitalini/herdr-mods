// Moves a tab's terminal to another space and keeps its program running.
// Herdr has no tab.move into another space, so this chains three app commands:
//   terminal.park  (the pane goes, the terminal keeps running in herdr-core)
//   space.select   (show the target space)
//   terminal.keep  (give the terminal a pane again: a new last tab in the shown space)
// then puts the tab and pane names back. A pending record, saved before the park and
// cleared at the end, lets recover() finish a move that was cut short.
//
// No `herdr` import: every effect comes in through `deps`, so the same code runs in the
// mod and in the live test.
//   run(name, args)  -> reply object; throws on error
//   where(terminal)  -> { pane, tab } while the terminal has a pane, else null
//   hasSpace(id)     -> whether that space exists
//   alive(terminal)  -> whether the terminal is still running
//   sleep(ms), load() -> record or null, save(record or null)

const WAIT_MS = 5000;
const POLL_MS = 100;
// A record touched this recently belongs to a move that is still running (in another popup
// copy): leave it alone. The longest gap between two touches is one WAIT_MS poll.
const BUSY_MS = 15000;

const keepCommand = (terminal) => `herdr-app do terminal.keep '${JSON.stringify({ terminal })}'`;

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
// "More…" row opens the picker. No other space gives []. Split tabs get rows too; the popup
// tells why it cannot move them.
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

async function until(deps, test) {
  for (let waited = 0; waited <= WAIT_MS; waited += POLL_MS) {
    const v = await test();
    if (v) return v;
    await deps.sleep(POLL_MS);
  }
  return null;
}

async function show(deps, rec) {
  const { terminal } = rec;
  let error = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    await touch(deps, rec);
    for (const id of [rec.to_space, rec.from_space]) {
      if (!id || !(await deps.hasSpace(id))) continue;
      try {
        await deps.run("space.select", { id });
        break;
      } catch {}
    }
    try {
      await deps.run("terminal.keep", { terminal });
    } catch (err) {
      error = err;
      continue;
    }
    const at = await until(deps, () => deps.where(terminal));
    if (at) return at;
  }
  const why = error ? ` (${error.message ?? error})` : "";
  throw new Error(`Terminal ${terminal} is running but has no pane${why}. Show it with: ${keepCommand(terminal)}`);
}

const touch = (deps, rec) => deps.save({ ...rec, at: Date.now() });
const busy = (rec) => Date.now() - (rec.at ?? 0) < BUSY_MS;

// terminal.keep names the new tab after the terminal; give it its old name back
// ("" makes an unnamed tab go by its number again).
async function restoreNames(deps, rec, at) {
  await deps.run("tab.rename", { id: at.tab, name: rec.tab_named ? rec.tab_name : "" });
  if (rec.pane_name) await deps.run("pane.rename", { pane: at.pane, name: rec.pane_name });
}

async function land(deps, rec, at) {
  await restoreNames(deps, rec, at);
  await deps.run("tab.select", { id: at.tab });
  await deps.run("pane.focus", { pane: at.pane });
}

// Moves `source` (from inspect) to space `target`. A last tab closes its space, so it
// moves only with closeSource. Returns { moved: true } or { moved: false, reason }:
// "last-tab", "busy" (a record of another move is there; recover() first), "not-parked".
export async function moveTab(deps, source, target, { closeSource = false } = {}) {
  if (source.last && !closeSource) return { moved: false, reason: "last-tab" };
  if ((await deps.load())?.terminal) return { moved: false, reason: "busy" };
  const { terminal } = source;
  const rec = {
    terminal, from_space: source.space, to_space: target,
    tab_name: source.tab_name, tab_named: source.tab_named, pane_name: source.pane_name, at: Date.now(),
  };
  await deps.save(rec);
  return settle(deps, rec, async () => {
    await deps.run("terminal.park", { terminal });
    if (!(await until(deps, async () => !(await deps.where(terminal))))) {
      return { moved: false, reason: "not-parked" };
    }
    await land(deps, rec, await show(deps, rec));
    await deps.save(null);
    return { moved: true };
  });
}

// Runs the steps of a move. When they stop short, the record stays for recover() and is
// marked as no longer running, so the next open repairs it at once.
async function settle(deps, rec, steps) {
  try {
    const r = await steps();
    if (r.moved === false) await deps.save({ ...rec, at: 0 });
    return r;
  } catch (err) {
    try { await deps.save({ ...rec, at: 0 }); } catch {}
    throw err;
  }
}

// Finishes a move that a closed popup or a failed step left behind. A record that a running
// move touched in the last BUSY_MS is left alone.
// Returns null (nothing pending), { status: "busy" | "shown" | "gone" | "recovered", terminal }.
export async function recover(deps) {
  const rec = await deps.load();
  if (!rec?.terminal) return null;
  const { terminal } = rec;
  if (busy(rec)) return { status: "busy", terminal };
  return settle(deps, rec, async () => {
    let status = "recovered";
    const at = await deps.where(terminal);
    if (at) {
      // The move may have landed without its names (a popup closed between keep and rename).
      // On a tab that never moved this renames it to the name it already has.
      status = "shown";
      await restoreNames(deps, rec, at);
    } else if (!(await deps.alive(terminal))) status = "gone";
    else await land(deps, rec, await show(deps, rec));
    await deps.save(null);
    return { status, terminal };
  });
}
