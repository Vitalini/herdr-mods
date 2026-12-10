// The status of a tab: the label KEY=wait|ready|done on its terminals, the rules that read it, the call that writes it and the mark that shows it, for the list popup, the tab menu and the tab bar alike.

import { div } from "gpui-kit";
import { hc, panes } from "herdr";

export const KEY = "tab-status";
// The shared key where the list popup notes when it closed, so the chip's press that closed it does not reopen it.
export const CLOSED_KEY = "tab-status.closed-at";

// Most urgent first. `color` is a theme token for a filled mark; null draws an outline in `muted`.
export const VALUES = [
  { value: "wait", label: "Waits for you", short: "Waits", tip: "Waits for you", color: "ansi3" },
  { value: "ready", label: "Ready to merge", short: "Ready", tip: "Ready to merge", color: "ansi2" },
  { value: "done", label: "Done", short: "Done", tip: "Done, can close", color: null },
];
const RANK = new Map(VALUES.map((v, i) => [v.value, i]));

// The state a label value names, or null for none and for any other value.
export const parse = (label) => (RANK.has(label) ? label : null);

const urgent = (a, b) => (a === null || (b !== null && RANK.get(b) < RANK.get(a)) ? b : a);

// The status of every tab that has a terminal, by tab id.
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

// The tabs that wait for the person, then those ready to merge, each in space and tab order; done tabs are left out.
export const marked = (spaces, panes, terminals) =>
  tabsWith(spaces, panes, terminals)
    .filter((r) => r.status === "wait" || r.status === "ready")
    .sort((a, b) => RANK.get(a.status) - RANK.get(b.status) || a.space.index - b.space.index || a.tab.index - b.tab.index);

// How many open tabs of all spaces have each state.
export function counts(spaces, panes, terminals) {
  const out = { wait: 0, ready: 0, done: 0 };
  for (const r of tabsWith(spaces, panes, terminals)) if (r.status) out[r.status]++;
  return out;
}

// The `hc` arguments that set a state on one terminal; null or "" clears it.
export function labelArgs(address, value) {
  if (value != null && value !== "" && !RANK.has(value)) throw new Error(`tab-status: no state "${value}"`);
  return ["label", address, `${KEY}=${value ?? ""}`];
}

// Sets (or with null clears) the state on every terminal of the tab, read at the call; resolves with the addresses whose call failed.
export async function setTabStatus(tabId, value) {
  const addresses = [...new Set(panes().filter((p) => p.tab === tabId && p.terminal).map((p) => p.terminal))];
  const calls = addresses.map((a) => labelArgs(a, value));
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
