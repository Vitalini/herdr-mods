// The status of a tab: the label KEY=wait|ready|done on its terminals, the rules that read it, the call that writes it and the mark that shows it, for the list popup, the tab menu and the tab bar alike.

import { div } from "gpui-kit";
import { hc, panes } from "herdr";

export const KEY = "tab-status";
// sleep-tab's shared list of sleeping tabs, read without its code so this mod works without it.
export const SLEEP_KEY = "sleep-tab.tabs";
// A waking entry stays hidden this long (WAKING_MS in sleep-tab).
const WAKING_MS = 15000;
// The shared key where the list popup notes when it closed, so the chip's press that closed it does not reopen it.
export const CLOSED_KEY = "tab-status.closed-at";

// Most urgent first.
export const VALUES = [
  { value: "wait", label: "Waits for you", short: "Waits", tip: "Waits for you", color: "ansi3" },
  { value: "ready", label: "Ready to merge", short: "Ready", tip: "Ready to merge", color: "ansi2" },
  { value: "done", label: "Done", short: "Done", tip: "Done, can close", color: null },
];
const RANK = new Map(VALUES.map((v, i) => [v.value, i]));

// The state a label value names, or null for none and for any other value.
export const parse = (label) => (RANK.has(label) ? label : null);

const urgent = (a, b) => (a === null || (b !== null && RANK.get(b) < RANK.get(a)) ? b : a);

function byTab(panes, terminals) {
  const label = new Map(terminals.map((t) => [t.address, parse(t.labels?.[KEY])]));
  const out = new Map();
  for (const p of panes) out.set(p.tab, urgent(out.get(p.tab) ?? null, label.get(p.terminal) ?? null));
  return out;
}

// The most urgent state among the tab's terminals, or null: the tab is in progress.
export const tabStatus = (tabId, panes, terminals) => byTab(panes, terminals).get(tabId) ?? null;

const tabsWith = (spaces, panes, terminals) => {
  const status = byTab(panes, terminals);
  return spaces.flatMap((space) => space.tabs.map((tab) => ({ space, tab, status: status.get(tab.id) ?? null })));
};

export const listed = (status) => status === "wait" || status === "ready";

// The sleeping tabs of sleep-tab's list that kept a wait or ready mark, newest first, as rows with their `sleeping` entry.
function sleepingRows(sleepList, spaces) {
  const entries = sleepList?.v === 1 && Array.isArray(sleepList.entries) ? sleepList.entries : [];
  const open = new Set(spaces.flatMap((s) => s.tabs.map((t) => t.id)));
  const now = Date.now();
  return entries
    .filter((e) => typeof e?.id === "string" && listed(e.tab_status) && !open.has(e.tab_id) && !(e.waking_at && now - e.waking_at < WAKING_MS))
    .sort((a, b) => b.slept_at - a.slept_at)
    .map((e) => ({
      space: spaces.find((s) => s.id === e.space_id) ?? { name: e.space_name }, tab: { id: `sleep-${e.id}`, name: e.tab_name }, status: e.tab_status, sleeping: e,
    }));
}

// The tabs that wait for the person, then those ready to merge, each in space and tab order and then sleeping ones; done tabs are left out.
export const marked = (spaces, panes, terminals, sleepList = null) =>
  [
    ...tabsWith(spaces, panes, terminals)
      .filter((r) => listed(r.status))
      .sort((a, b) => a.space.index - b.space.index || a.tab.index - b.tab.index),
    ...sleepingRows(sleepList, spaces),
  ].sort((a, b) => RANK.get(a.status) - RANK.get(b.status));

// How many open tabs of all spaces have each state, with the sleeping tabs that wait or are ready.
export function counts(spaces, panes, terminals, sleepList = null) {
  const out = { wait: 0, ready: 0, done: 0 };
  for (const r of [...tabsWith(spaces, panes, terminals), ...sleepingRows(sleepList, spaces)]) if (r.status) out[r.status]++;
  return out;
}

// sleep-tab's list popup that wakes one entry, as its own list does.
export const wakeSpec = (id) => ({ mod: "sleep-tab", kind: "popup", frame: "none", width: 880, height: 480, props: { select: id, wake: true } });

// The `hc` arguments that set a state on one terminal; null or "" clears it.
export function labelArgs(address, value) {
  if (value != null && value !== "" && !RANK.has(value)) throw new Error(`tab-status: no state "${value}"`);
  return ["label", address, `${KEY}=${value ?? ""}`];
}

// The terminal a set state goes on, so the session's own prompt hook clears it: the tab's Claude pane, else its focused pane, else its first.
function markTarget(tabPanes) {
  const claude = tabPanes.filter((p) => p.program?.key === "claude" || p.app === "claude-code");
  return (claude.find((p) => p.focused) ?? claude[0] ?? tabPanes.find((p) => p.focused) ?? tabPanes[0])?.terminal ?? null;
}

// Sets the state on one terminal of the tab and clears the others (with null clears them all), read at the call; resolves with the addresses whose call failed.
export async function setTabStatus(tabId, value) {
  if (value && !parse(value)) throw new Error(`tab-status: no state "${value}"`);
  const tabPanes = panes().filter((p) => p.tab === tabId && p.terminal);
  const target = value ? markTarget(tabPanes) : null;
  const addresses = [...new Set(tabPanes.map((p) => p.terminal))];
  const calls = addresses.map((a) => labelArgs(a, a === target ? value : null));
  const results = await Promise.all(calls.map((args) => hc(args).catch(() => null)));
  return addresses.filter((_a, i) => results[i]?.code !== 0);
}

// The 8 px square that shows a state, or null for none; with an `id` it carries the state's tooltip.
export function markEl(value, t, id = null) {
  const v = VALUES[RANK.get(value)];
  if (!v) return null;
  const el = div().size(8).flex_none().rounded(2);
  const drawn = v.color ? el.bg(t[v.color]) : el.border_1().border_color(t.muted);
  return id ? drawn.id(id).tooltip(v.tip) : drawn;
}
