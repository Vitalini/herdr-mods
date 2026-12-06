import { View, div } from "gpui-kit";
import {
  props, checking, openOverlay, closeOverlay, nextCommand, exec, hc, home,
  spaces, panes, terminals, machines, readTextFile, shared, setShared, notify,
} from "herdr";

const STACK = "reopen-tab.stack";
const CAP = 20;
const MOVE_WAIT_MS = 1500;
// A tab recorded while its terminal still ran leaves the stack again if that terminal shows up in a tab this soon (a slow move).
const LATE_MS = 600000;
// The longest a reopen waits for held and late tabs to be decided.
const SETTLE_MS = 5000;
const HOST = { mod: "reopen-tab", kind: "window", key: "reopen-tab", keep: true, frame: "none", width: 2, height: 2, at: { x: 0, y: 0 }, props: { role: "host" } };

const stack = () => (Array.isArray(shared(STACK)) ? shared(STACK) : []);
// Tab ids and sessions in sleep-tab's list: it writes an entry in the same turn as it closes the tab.
const asleep = () => {
  const entries = shared("sleep-tab.tabs")?.entries;
  const list = Array.isArray(entries) ? entries : [];
  return { tabs: new Set(list.map((e) => e?.tab_id)), sessions: new Set(list.map((e) => e?.session).filter(Boolean)) };
};
const sessionOf = (argv) => {
  const i = Array.isArray(argv) ? argv.indexOf("--resume") : -1;
  return i < 0 ? null : argv[i + 1] ?? null;
};
// Only a `claude ... --resume <id>` argv of plain strings is ever typed into a shell.
const sendable = (argv) =>
  Array.isArray(argv) && argv.every((w) => typeof w === "string" && !/[\x00-\x1f\x7f]/.test(w)) &&
  /(^|\/)claude$/.test(argv[0]) && /^[\w-]+$/.test(sessionOf(argv) ?? "");
const quote = (w) => (/^[\w./=:@%+-]+$/.test(w) ? w : `'${w.replaceAll("'", `'\\''`)}'`);

// Local tabs by id with their terminal panes, or null while the local layout is not ready.
function snapshot() {
  if (machines().find((m) => m.name === null)?.layout !== "ready") return null;
  const all = spaces();
  if (!all.length) return null;
  const byTab = new Map();
  for (const p of panes()) {
    if (!p.terminal) continue;
    if (!byTab.has(p.tab)) byTab.set(p.tab, []);
    byTab.get(p.tab).push({ terminal: p.terminal, cwd: p.cwd });
  }
  const snap = new Map();
  for (const s of all) {
    if (s.machine !== null) continue;
    for (const t of s.tabs) {
      snap.set(t.id, { space_id: s.id, space_name: s.name, space_named: s.named, tab_name: t.name, tab_named: t.named, panes: byTab.get(t.id) ?? [] });
    }
  }
  return snap;
}

async function herdrDo(args) {
  const r = await exec("herdr-app", ["do", ...args]);
  const out = JSON.parse(r.stdout || "{}");
  if (r.code !== 0 || out.error) throw new Error(out.error ?? r.stderr);
  return out;
}

// Drops stack entries whose folder is gone (one process for the whole stack).
async function prune() {
  const folders = [...new Set(stack().map((e) => e.folder))];
  if (!folders.length) return;
  const r = await exec("/bin/sh", ["-c", 'for d; do [ -d "$d" ] || printf "%s\\0" "$d"; done', "sh", ...folders]);
  if (r.code !== 0) return;
  const gone = new Set(r.stdout.split("\0").filter(Boolean));
  if (gone.size) setShared(STACK, stack().filter((e) => !gone.has(e.folder)));
}

export default class ReopenTab extends View {
  init(_p, cx) {
    if (checking()) return;
    const p = props() ?? {};
    if (p.role !== "host") {
      // Opened from the palette or `mod.open`: start the kept host window, then go away.
      if (!p.overlay) return;
      openOverlay(HOST);
      closeOverlay(p.overlay);
      return;
    }
    if (!p.overlay) return; // a host role outside the kept window stays inert
    this.host = true;
    this.resume = new Map();
    this.lastResume = new Map();
    this.restored = new Map();
    this.prev = null;
    this.held = [];
    this.late = [];
    this.unsaved = [];
    cx.spawn(async () => {
      await this.readResume();
      await prune().catch(() => {});
    });
    cx.timer.every(3000, (cx) => cx.spawn(async () => this.readResume()));
    cx.timer.every(1000, (cx) => this.diff(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) !== "reopen") continue;
        try {
          await this.settle(cx);
          await this.reopen();
        } catch (err) {
          notify({ title: "Reopen failed", body: String(err?.message ?? err), level: "error" });
        }
      }
    });
  }

  // Each terminal's live Claude resume report, from the core's state file. One read at a time.
  readResume() {
    this.reading ??= this.loadResume().catch(() => {}).finally(() => { this.reading = null; });
    return this.reading;
  }

  async loadResume() {
    const text = await readTextFile(`${home()}/.local/state/herdr-core/default/terminals.json`);
    if (!text || text === this.resumeText) return;
    const next = new Map();
    for (const t of Object.values(JSON.parse(text).terminals ?? {})) {
      const live = Object.values(t.resume?.words ?? {})
        .filter((w) => w.record && w.record.gone_since === null)
        .sort((a, b) => b.time - a.time)[0];
      if (live) next.set(t.address, { argv: live.record.argv, cwd: live.record.reported_cwd });
    }
    this.resumeText = text;
    // The previous read stays as a fallback: the core drops a closed terminal's record before a slow diff sees the close.
    this.lastResume = this.resume;
    this.resume = next;
  }

  resumeOf(terminal) {
    return this.resume.get(terminal) ?? this.lastResume.get(terminal) ?? this.restored.get(terminal);
  }

  push(entries) {
    if (!entries.length) return;
    let s = stack();
    for (const e of entries) {
      const id = sessionOf(e.resume_argv);
      if (id) s = s.filter((o) => sessionOf(o.resume_argv) !== id);
      s.push(e);
    }
    setShared(STACK, s.slice(-CAP));
  }

  entry(tab) {
    const pane = tab.panes.find((p) => this.resumeOf(p.terminal)) ?? tab.panes[0];
    const r = pane && this.resumeOf(pane.terminal);
    return {
      closed_at: Date.now(), space_id: tab.space_id, space_name: tab.space_name, space_named: tab.space_named,
      tab_name: tab.tab_name, tab_named: tab.tab_named, folder: r?.cwd ?? pane?.cwd ?? null,
      resume_argv: r?.argv ?? null, panes_total: tab.panes.length,
    };
  }

  async reopen() {
    await prune().catch(() => {});
    for (;;) {
      const s = stack();
      const e = s.at(-1);
      if (!e) return notify({ title: "Nothing to reopen", level: "info" });
      setShared(STACK, s.slice(0, -1));
      const session = sessionOf(e.resume_argv);
      if (session && asleep().sessions.has(session)) continue;
      if (session) await this.readResume();
      const live = session && panes().some((p) => sessionOf(this.resume.get(p.terminal)?.argv) === session);
      if (live || !e.folder || (await exec("/bin/test", ["-d", e.folder])).code !== 0) continue;
      try {
        await this.restore(e);
      } catch (err) {
        notify({ title: "Reopen failed", body: String(err?.message ?? err), level: "error" });
      }
      return;
    }
  }

  async restore(e) {
    const name = (flag, v, named) => (named ? [flag, v] : []);
    const inSpace = spaces().some((s) => s.id === e.space_id);
    const made = inSpace
      ? await herdrDo(["tab.new", "--space", e.space_id, "--folder", e.folder, ...name("--name", e.tab_name, e.tab_named), "--focus", "true"])
      : await herdrDo(["space.new", "--folder", e.folder, ...name("--name", e.space_name, e.space_named), ...name("--tab", e.tab_name, e.tab_named)]);
    // Further tabs of a closed space go into the space just made, not into one new space each.
    if (!inSpace && made.space) setShared(STACK, stack().map((o) => (o.space_id === e.space_id ? { ...o, space_id: made.space } : o)));
    if (e.panes_total > 1) notify({ title: `Restored 1 of ${e.panes_total} panes`, level: "info" });
    if (!e.resume_argv || !made.terminal) return;
    if (!sendable(e.resume_argv)) return notify({ title: "Resume command not sent", body: "The recorded command is not a claude --resume command.", level: "warning" });
    this.restored.set(made.terminal, { argv: e.resume_argv, cwd: e.folder });
    // Wait for the shell prompt so the typed command is not lost.
    for (let i = 0; i < 20; i++) {
      if ((await hc(["read", made.terminal, "--lines", "5"])).stdout.trim()) break;
      await exec("/bin/sleep", ["0.25"]);
    }
    await hc(["send", made.terminal, e.resume_argv.map(quote).join(" ")]);
  }

  // Entries of tabs gone since the last look ({ closed, moved }); a gone tab whose terminal still runs may be moving (park, then keep), so it waits for that terminal to show up in a tab.
  decide() {
    const snap = snapshot();
    if (!snap) return { closed: [], moved: [] };
    const now = Date.now();
    const slept = asleep().tabs;
    for (const [id, t] of this.prev ?? []) {
      if (!snap.has(id) && !slept.has(id)) this.held.push({ at: now, terminals: t.panes.map((p) => p.terminal), entry: this.entry(t) });
    }
    this.prev = snap;
    if (!this.held.length && !this.late.length) return { closed: [], moved: [] };
    const shown = new Set(panes().map((p) => p.terminal));
    const all = terminals();
    const live = new Set(all.map((t) => t.address));
    const closed = [];
    const moved = [];
    this.late = this.late.filter((h) => {
      if (!h.terminals.some((a) => shown.has(a))) return now - h.at < LATE_MS && h.terminals.some((a) => live.has(a));
      moved.push(h.entry);
      return false;
    });
    // A tab put to sleep and woken again before this look: sleep-tab's wake command runs its session in another live terminal.
    const runsElsewhere = (h) => {
      const session = sessionOf(h.entry.resume_argv);
      return !!session && all.some((t) => !h.terminals.includes(t.address) && Array.isArray(t.argv) && t.argv.includes("sleep-tab-wake") && sessionOf(t.argv) === session);
    };
    this.held = this.held.filter((h) => {
      if (h.terminals.some((a) => shown.has(a))) return false;
      const running = h.terminals.some((a) => live.has(a));
      if (now - h.at < MOVE_WAIT_MS && running) return true;
      if (h.entry.folder && !runsElsewhere(h)) {
        closed.push(h.entry);
        if (running) this.late.push(h);
      }
      return false;
    });
    return { closed, moved };
  }

  record({ closed, moved }) {
    this.push(closed);
    if (!moved.length) return;
    const same = (a, b) => a.closed_at === b.closed_at && a.space_name === b.space_name && a.tab_name === b.tab_name;
    setShared(STACK, stack().filter((e) => !moved.some((m) => same(m, e))));
  }

  // Redraws stop while the window is hidden, so a timer checks too; the write waits for a task, and a reopen flushes it first.
  diff(cx) {
    const seen = this.decide();
    if (!seen.closed.length && !seen.moved.length) return;
    this.unsaved.push(seen);
    cx.spawn(async () => this.flush());
  }

  flush() {
    for (const seen of this.unsaved.splice(0)) this.record(seen);
  }

  // Decides the held tabs, and for a few seconds the late ones, so a reopen during a close or a move gets the right tab.
  async settle(cx) {
    const until = Date.now() + SETTLE_MS;
    for (;;) {
      this.flush();
      this.record(this.decide());
      const now = Date.now();
      if (now > until || (!this.held.length && !this.late.some((h) => now - h.at < SETTLE_MS))) return;
      await cx.sleep(100);
    }
  }

  render(cx) {
    if (this.host) this.diff(cx);
    return div();
  }
}
