// One popup: `{ sleep: tab }` puts a Claude Code tab to sleep, and `{ space }` or no props lists sleeping tabs (`select` preselects one).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  props, checking, closeOverlay, notify, run, spaces, panes, terminals, focused, shared, setShared, theme, settings, hc, home, appHome, readTextFile,
} from "herdr";
import * as S from "./sleep.js";
import { readCore, coreTerminal, pidFile, sessionFacts } from "./claude.js";
import * as store from "./store.js";

const LIST_W = 300, PREVIEW_W = 560, PREVIEW_H = 420, GAP = 8, ROW_H = 44, MAX_ROWS = 8;
// How long a wake waits for its new tab to show up.
const WAKE_LIMIT_MS = 3000;

const REASONS = {
  working: "Claude is working or waiting for you: the running turn stops.",
  background: "Background work is running: those shells and tasks end.",
  panes: "This tab has more than one pane: only the Claude pane comes back.",
  unverified: "No saved conversation was found for this session: it wakes as a plain shell tab with the same name and folder.",
};

const stop = (_e, cx) => cx.stop_propagation();

// The tab now, with its space, panes, Claude pane and terminal, or null when it is gone, remote or holds no Claude Code.
function locate(tabId) {
  const space = spaces().find((s) => s.tabs.some((t) => t.id === tabId));
  if (!space || space.machine != null) return null;
  const own = panes().filter((p) => p.tab === tabId);
  const pane = own.find(S.isClaudePane);
  if (!pane) return null;
  return { space, tab: space.tabs.find((t) => t.id === tabId), panes: own, pane, term: terminals().find((t) => t.address === pane.terminal) ?? null };
}

// The newest backup, read only when the shared list is missing or unreadable.
async function backupFor(value) {
  return S.readList(value).list && value != null ? null : store.newest();
}

export default class SleepTab extends View {
  init(_p, cx) {
    this.handle = cx.focus_handle();
    this.mode = null;
    // A check renders made-up entries once, so every element is reached and nothing runs.
    if (checking()) return this.demo();
    const p = props() ?? {};
    if (p.sleep) this.startSleep(p.sleep, cx);
    else this.startList(p, cx);
  }

  // Herdr also calls this when it closes the popup itself (a press outside, Esc).
  close() {
    if (this.mode === "list") setShared(S.CLOSED_KEY, Date.now());
    // A sleep closed at its card (a press outside) deletes the screen and copy it prepared, as Cancel does.
    if (this.prep) store.remove(this.prep.entry.id);
    this.prep = null;
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  // ---- sleep ----

  startSleep(tabId, cx) {
    this.mode = "sleep";
    this.prep = null;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const prep = await this.prepare(tabId).catch((err) => ({ error: String(err?.message ?? err) }));
      await cx.sleep(0);
      if (prep.error) {
        notify({ title: "Sleep", body: prep.error, level: "info" });
        return this.close();
      }
      this.prep = prep;
      if (!prep.reasons.length) return this.commit();
      this.handle.focus();
      cx.notify();
    });
  }

  // Reads and writes only what can be undone: the screen file and the copy of the conversation.
  async prepare(tabId) {
    const at = locate(tabId);
    if (!at) return { error: "This tab has no Claude Code session on this computer." };
    const fg = at.term?.foreground ?? null;
    const [coreText, pid] = await Promise.all([readCore(), fg ? pidFile(fg.pid) : null]);
    const pick = S.pickResume(coreTerminal(coreText, at.pane.terminal), fg, pid);
    const folder = pick?.cwd ?? at.pane.cwd ?? fg?.cwd ?? null;
    const facts = await sessionFacts(fg?.pid, pick && folder ? S.transcriptPath(home(), folder, pick.session) : "", pick?.session);
    const verified = !!(pick && facts.transcript);
    const screen = S.capScreen((await hc(["read", at.pane.terminal]).catch(() => null))?.stdout ?? "");
    const snapshotText = await backupFor(shared(S.KEY));
    const id = S.newId(Date.now());
    const kept = await store.keep(id, screen, verified ? facts.transcript : "");
    const entry = {
      id, slept_at: Date.now(), space_id: at.space.id, space_name: at.space.name, space_named: at.space.named,
      tab_id: at.tab.id, tab_name: at.tab.name, tab_named: at.tab.named, title: at.pane.title ?? null, folder,
      resume_argv: verified ? pick.argv : null, session: verified ? pick.session : null,
      transcript: verified ? facts.transcript : null, source: verified ? pick.source : null, kept: verified && kept,
      panes_total: at.panes.length,
    };
    const known = { pidStatus: pid?.pid === fg?.pid ? pid?.status ?? null : null, shells: facts.shells, verified };
    const reasons = S.guardReasons({ ...known, status: at.term?.status, msg: at.term?.report?.msg, panes: at.panes.length });
    return { entry, terminal: at.pane.terminal, known, reasons, snapshotText };
  }

  // One turn: the tab is read again, then the entry is written before the tab closes.
  commit() {
    const prep = this.prep;
    if (!prep) return;
    this.prep = null;
    const { entry, terminal, known, reasons, snapshotText } = prep;
    const at = locate(entry.tab_id);
    const now = at && S.guardReasons({ ...known, status: at.term?.status, msg: at.term?.report?.msg, panes: at.panes.length });
    if (!at || at.pane.terminal !== terminal || at.panes.length !== entry.panes_total || now.some((r) => !reasons.includes(r))) {
      return this.abandon(entry, `«${entry.tab_name}» changed while it was being put to sleep. Nothing was changed.`);
    }
    const { list, restored } = S.recover(shared(S.KEY), snapshotText);
    if (!list) return this.abandon(entry, `The list of sleeping tabs (shared key ${S.KEY}) cannot be read, so nothing was written over it.`);
    const tabStatus = S.statusOf(at.panes.map((p) => p.terminal), terminals());
    const next = S.withEntry(list, tabStatus ? { ...entry, tab_status: tabStatus } : entry);
    setShared(S.KEY, next);
    if (restored) notify({ title: "Sleeping tabs restored", body: `${restored} sleeping tabs came back from the backup.`, level: "info" });
    // A plain shell tab keeps the space, and its sleeping group, alive when its last tab sleeps.
    if (at.space.tabs.length === 1) {
      const folder = at.space.folder || entry.folder;
      run("tab.new", { space: at.space.id, ...(folder && { folder }), focus: false });
    }
    run("tab.close", { id: entry.tab_id, confirmed: true });
    store.snapshot(next);
    this.close();
  }

  abandon(entry, body) {
    if (body) notify({ title: "Sleep", body, level: "info" });
    this.prep = null;
    store.remove(entry.id);
    this.close();
  }

  // ---- list ----

  startList(p, cx) {
    this.mode = "list";
    this.scope = p.space ?? null;
    this.selected = null;
    this.filter = "";
    this.menu = null;
    this.removing = null;
    this.waking = null;
    this.pendingWake = null;
    this.broken = false;
    this.marks = false;
    this.checks = new Map();
    this.screens = new Map();
    this.input = InputState.new({ placeholder: "Search sleeping tabs…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value();
      this.menu = this.removing = null;
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.enter(cx));
    if (this.all().length >= S.SEARCH_FROM) this.input.focus();
    else this.handle.focus();
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      // Kept tab-status marks show only while that mod is installed.
      this.marks = !!(await readTextFile(`${appHome()}/mods/tab-status/mod.json`).catch(() => null));
      await this.tidy(cx);
      // The live test's probe adds `wake` or `remove` to act on the preselected row as a click would.
      if (p.select && p.remove) this.remove(p.select, cx);
      else if (p.select) {
        if (p.wake) this.pendingWake = p.select;
        this.select(p.select, cx);
      }
      cx.notify();
    });
  }

  list() {
    return this.sample ?? S.readList(shared(S.KEY)).list;
  }

  entry(id) {
    return this.list()?.entries.find((e) => e.id === id) ?? null;
  }

  all() {
    return S.visibleEntries(this.list(), { spaces: spaces(), now: Date.now(), space: this.scope });
  }

  rows() {
    return S.filterBy(this.all(), this.filter, (e) => this.spaceLabel(e));
  }

  spaceLabel(e) {
    return S.homeSpace(e, spaces())?.name ?? `${e.space_name} (closed)`;
  }

  // Restores a lost list from its backup, settles waking entries and deletes files of entries that are gone.
  async tidy(cx) {
    const snapshotText = await backupFor(shared(S.KEY));
    await cx.sleep(0);
    const { list, restored } = S.recover(shared(S.KEY), snapshotText);
    if (!list) {
      this.broken = true;
      return;
    }
    const { drop, clear } = S.settleWaking(list, terminals(), Date.now());
    let next = S.without(list, drop);
    for (const id of clear) next = S.patch(next, id, { waking_at: null });
    if (restored || drop.length || clear.length) {
      setShared(S.KEY, next);
      store.snapshot(next);
    }
    if (restored) notify({ title: "Sleeping tabs restored", body: `${restored} sleeping tabs came back from the backup.`, level: "info" });
    if (shared(S.KEY) != null) store.sweep(next.entries.map((e) => e.id));
  }

  // Shows an entry's preview; its checks and stored screen load once.
  select(id, cx) {
    this.selected = id;
    if (this.menu !== id) this.menu = null;
    cx.notify();
    if (this.checks.has(id)) return;
    this.checks.set(id, null);
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const e = this.entry(id);
      if (!e) return;
      const [check, screen, coreText] = await Promise.all([store.check(e), store.screen(e.id), e.session ? readCore() : null]);
      await cx.sleep(0);
      check.openIn = S.recordOf(coreText, e.session, new Set(terminals().map((t) => t.address)));
      this.checks.set(id, check);
      this.screens.set(id, screen);
      cx.notify();
      if (this.pendingWake === id) {
        this.pendingWake = null;
        this.wake(id, cx);
      }
    });
  }

  enter(cx) {
    if (this.removing) return this.remove(this.removing, cx);
    if (this.selected) this.wake(this.selected, cx);
  }

  // Wakes an entry into the tab that runs its session, else into a new last tab of its space, and drops it once that tab exists.
  wake(id, cx) {
    if (this.waking) return;
    const e = this.entry(id);
    if (!e) return;
    const check = this.checks.get(id);
    if (!check) {
      this.pendingWake = id;
      return this.select(id, cx);
    }
    const state = S.wakeState(e, check, Date.now());
    if (!state.ok) return notify({ title: "Wake", body: state.reason, level: "info" });
    const live = new Set(terminals().map((t) => t.address));
    const there = S.terminalOf(terminals(), e.session, ["foreground"]) ?? (live.has(check.openIn) ? check.openIn : null);
    const pane = there && panes().find((p) => p.terminal === there);
    if (pane) {
      const space = spaces().find((s) => s.tabs.some((t) => t.id === pane.tab));
      if (space) run("space.select", { id: space.id });
      // The session was resumed by hand and ran on since the sleep, so its kept mark is stale.
      run("tab.select", { id: pane.tab });
      this.forget(e, false);
      return this.close();
    }
    const shown = focused()?.space;
    const space = S.homeSpace(e, spaces()) ?? (this.scope === null ? spaces().find((s) => s.id === shown && s.machine == null) : null);
    const list = this.list();
    if (!space || !list) return notify({ title: "Wake", body: "There is no space to wake it into.", level: "info" });
    const before = new Set(space.tabs.map((t) => t.id));
    const argv = S.wakeArgv(e, store.dir());
    setShared(S.KEY, S.patch(list, e.id, { waking_at: Date.now() }));
    run("tab.new", { space: space.id, ...(e.folder && { folder: e.folder }), ...(e.tab_named && { name: e.tab_name }), ...(argv && { argv }), focus: false });
    this.waking = { id: e.id, until: Date.now() + WAKE_LIMIT_MS };
    cx.notify();
    // The new tab shows up in spaces() a moment later, not in this turn.
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(100);
        const tab = spaces().find((s) => s.id === space.id)?.tabs.find((t) => !before.has(t.id) && (!e.tab_named || t.name === e.tab_name));
        const terminal = tab && panes().find((p) => p.tab === tab.id && p.terminal)?.terminal;
        // A kept mark waits for the new tab's terminal too, but never past the limit: the tab is there, only its mark is lost.
        if (tab && (terminal || !S.statusMark(e.tab_status) || Date.now() > this.waking.until)) {
          run("space.select", { id: space.id });
          run("tab.select", { id: tab.id });
          if (terminal) this.restoreStatus(e, terminal);
          this.forget(e, !!argv);
          return this.close();
        }
        if (Date.now() > this.waking.until) {
          const now = this.list();
          if (now) setShared(S.KEY, S.patch(now, e.id, { waking_at: null }));
          notify({ title: "Wake failed", body: `No new tab showed up in «${space.name}»; «${e.tab_name}» is still asleep.`, level: "error" });
          this.waking = null;
          return cx.notify();
        }
      }
    });
  }

  // Puts the kept mark on the session's terminal, where its prompt hook clears it.
  restoreStatus(e, terminal) {
    if (!S.statusMark(e.tab_status)) return;
    try {
      hc(["label", terminal, `${S.STATUS_KEY}=${e.tab_status}`]).catch(() => null);
    } catch {}
  }

  // Drops an entry and its files; `copyStays`: the woken tab's own command still needs the copy.
  forget(e, copyStays) {
    const list = this.list();
    if (!list) return;
    const next = S.without(list, [e.id]);
    setShared(S.KEY, next);
    store.snapshot(next);
    store.remove(e.id, copyStays);
  }

  remove(id, cx) {
    const e = this.entry(id);
    if (e) this.forget(e, false);
    this.removing = null;
    if (this.selected === id) this.selected = null;
    cx.notify();
  }

  key(e, cx) {
    if (this.mode === "sleep") {
      if (!this.prep) return;
      if (e.key === "enter") this.commit();
      else if (e.key === "escape") this.abandon(this.prep.entry);
      return;
    }
    if (this.mode !== "list") return;
    if (e.key === "escape") {
      if (!this.menu && !this.removing) return this.close();
      this.menu = this.removing = null;
      cx.stop_propagation();
      return cx.notify();
    }
    if (e.key === "enter") return this.enter(cx);
    if (e.key === "delete" && this.selected) {
      this.removing = this.selected;
      return cx.notify();
    }
    if (e.key !== "up" && e.key !== "down") return;
    const rows = this.rows();
    if (!rows.length) return;
    const i = rows.findIndex((r) => r.id === this.selected);
    const j = i < 0 ? 0 : (i + (e.key === "down" ? 1 : rows.length - 1)) % rows.length;
    this.menu = this.removing = null;
    cx.stop_propagation();
    this.select(rows[j].id, cx);
  }

  // ---- drawing ----

  render(cx) {
    const t = theme();
    const root = h_flex().id("sleep-tab").track_focus(this.handle).size_full().items_start().gap(GAP).text_size(13)
      .on_key_down((e, cx) => this.key(e, cx))
      // A press on the empty part of the popup closes it, as a press outside does.
      .on_mouse_down("left", () => (this.prep ? this.abandon(this.prep.entry) : this.close()));
    if (this.mode === "sleep") return this.prep ? root.justify_center().child(this.card(t)) : root;
    if (this.mode !== "list") return root;
    const panels = [this.listPanel(t, cx), this.selected && this.entry(this.selected) && this.preview(t, cx)].filter(Boolean);
    if (this.sample) panels.push(this.card(t));
    // The chip is pinned at the right end of the tab row, so its popup slides left against the window's edge: the list goes right, under the chip.
    const right = this.scope !== null;
    return root.when(right, (el) => el.justify_end()).children(right ? panels.reverse() : panels);
  }

  card(t) {
    const { entry, reasons } = this.prep;
    const shell = reasons.includes("unverified");
    return v_flex().id("sleep-card").w(480).flex_none().p(18).gap(10).bg(t.popover).border_1().border_color(t.border).rounded(10).shadow_lg()
      .on_mouse_down("left", stop)
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child(`Sleep «${entry.tab_name}»?`))
      .children(reasons.map((r) => div().text_color(r === "unverified" ? t.muted : t.blocked).child(REASONS[r])))
      .child(h_flex().gap(8).justify_end()
        .child(button(t, "sleep-cancel", "Cancel", false, false, () => this.abandon(entry)))
        .child(button(t, "sleep-yes", shell ? "Sleep as shell tab" : "Sleep now", true, false, () => this.commit())));
  }

  listPanel(t, cx) {
    const all = this.all();
    const rows = this.rows();
    const scope = this.scope && spaces().find((s) => s.id === this.scope);
    const head = this.scope ? `Sleeping in «${scope?.name ?? "this space"}»` : "Sleeping tabs";
    const empty = this.broken
      ? `The list of sleeping tabs (shared key ${S.KEY}) cannot be read; nothing was changed. Backups: ${store.dir()}/tabs-*.json.`
      : all.length ? "Nothing matches." : this.scope ? "No sleeping tabs here." : "No sleeping tabs. Right-click a Claude Code tab and choose Sleep.";
    return v_flex().id("sl-list").w(LIST_W).flex_none().p(6).gap(4).bg(t.popover).border_1().border_color(t.border).rounded(10).shadow_lg()
      .on_mouse_down("left", stop)
      .child(h_flex().px(8).h(28).items_center().gap(8)
        .child(svg(S.ICON).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(head))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(String(all.length))))
      .when(all.length >= S.SEARCH_FROM, (el) => el.child(h_flex().h(32).px(8).items_center().rounded(7).border_1().border_color(t.accent).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground))))
      .child(rows.length && !this.broken
        ? v_flex().id("sl-rows").max_h(MAX_ROWS * (ROW_H + 2)).overflow_y_scroll().gap(2).children(rows.map((e) => this.row(e, t, cx)))
        : div().px(8).py(6).text_color(t.dim).child(empty));
  }

  row(e, t, cx) {
    if (this.removing === e.id) {
      return v_flex().id(`sl-rm-${e.id}`).px(8).py(6).gap(6).rounded(7).bg(t.selected)
        .child(div().text_color(t.foreground).child(this.removeText(e)))
        .child(h_flex().gap(6).justify_end()
          .child(button(t, `sl-rm-no-${e.id}`, "Cancel", false, false, (cx) => { this.removing = null; cx.notify(); }))
          .child(button(t, `sl-rm-yes-${e.id}`, "Remove", true, false, (cx) => this.remove(e.id, cx))));
    }
    const sub = [this.scope === null && this.spaceLabel(e), e.title && e.title !== e.tab_name && e.title].filter(Boolean).join(" · ");
    const el = v_flex().id(`sl-${e.id}`).h(ROW_H).px(8).justify_center().rounded(7).cursor_pointer()
      .when(this.selected === e.id, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((ev, cx) => (ev?.click_count >= 2 ? this.wake(e.id, cx) : this.select(e.id, cx)))
      .on_mouse_down("right", (_ev, cx) => {
        this.menu = e.id;
        this.select(e.id, cx);
      })
      .child(h_flex().gap(8).items_center()
        .children(this.statusEl(e, t))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(e.tab_name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(S.age(Date.now() - e.slept_at))))
      .when(!!sub, (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(sub)));
    if (this.menu !== e.id) return el;
    const item = (id, text, fn) => h_flex().id(id).h(28).px(8).items_center().rounded(6).cursor_pointer().text_color(t.foreground)
      .hover((s) => s.bg(t.hover)).on_click((_ev, cx) => fn(cx)).child(text);
    return v_flex().child(el).child(v_flex().mx(8).my(2).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .child(item(`sl-m-wake-${e.id}`, "Wake", (cx) => this.wake(e.id, cx)))
      .child(item(`sl-m-rm-${e.id}`, "Remove…", (cx) => {
        this.removing = e.id;
        this.menu = null;
        cx.notify();
      })));
  }

  statusEl(e, t) {
    const m = this.marks && S.statusMark(e.tab_status);
    if (!m) return [];
    const el = div().id(`sl-mark-${e.id}`).size(8).flex_none().rounded(2).tooltip(m.tip);
    return [m.color ? el.bg(t[m.color]) : el.border_1().border_color(t.muted)];
  }

  removeText(e) {
    const check = this.checks.get(e.id);
    return check && !check.conv && check.copy
      ? `Remove «${e.tab_name}»? Claude Code already deleted its conversation, so it is gone for good.`
      : `Remove «${e.tab_name}»? Its conversation stays in Claude Code.`;
  }

  preview(t, cx) {
    const e = this.entry(this.selected);
    const state = this.waking?.id === e.id ? { ok: false, reason: "Waking…" } : S.wakeState(e, this.checks.get(e.id), Date.now());
    const own = S.homeSpace(e, spaces());
    const screen = this.screens.get(e.id);
    const meta = (k, v) => h_flex().gap(8).child(div().w(56).flex_none().text_color(t.dim).child(k))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(v));
    const lines = (screen ?? (this.checks.get(e.id) ? "No screen was saved." : "")).split("\n").slice(-24);
    const say = state.reason ?? state.note;
    return v_flex().id("sl-preview").w(PREVIEW_W).h(PREVIEW_H).flex_none().p(14).gap(6).bg(t.popover).border_1().border_color(t.border).rounded(10).shadow_lg()
      .on_mouse_down("left", stop)
      .child(div().text_size(15).font_semibold().truncate().text_color(t.foreground).child(e.tab_name))
      .when(!!e.title && e.title !== e.tab_name, (el) => el.child(div().truncate().text_color(t.muted).child(e.title)))
      .child(meta("Folder", S.tilde(e.folder, home()) ?? "unknown"))
      .child(meta("Space", own ? own.name : `${e.space_name} (closed)`))
      .child(meta("Asleep", S.age(Date.now() - e.slept_at)))
      .when(!!say, (el) => el.child(div().text_color(state.ok ? t.muted : t.blocked).child(say)))
      .child(v_flex().id("sl-screen").flex_1().min_h(0).overflow_hidden().justify_end().p(8).rounded(7).bg(t.background).opacity(0.7)
        .font_family(settings().font_family ?? "Geist Mono").text_size(11).text_color(t.muted)
        .children(lines.map((l) => div().whitespace_nowrap().child(l || " "))))
      .child(h_flex().gap(8).justify_end()
        .child(button(t, "sl-remove", "Remove…", false, false, (cx) => { this.removing = e.id; cx.notify(); }))
        .child(button(t, "sl-wake", "Wake", true, !state.ok, (cx) => this.wake(e.id, cx))));
  }

  // Made-up entries for `herdr-app check`: enough for the search field, one row with its menu, one asking to remove.
  demo() {
    const entries = Array.from({ length: S.SEARCH_FROM }, (_, i) => ({
      id: `demo000${i}`, slept_at: Date.now() - (i + 1) * 3600000, space_id: "demo", space_name: "Acme", space_named: true, tab_id: "demo",
      tab_name: `ACME-${140 + i} checkout`, tab_named: true, title: "Checkout coupon fix", folder: "/work/acme", resume_argv: null,
      session: null, transcript: null, source: null, kept: false, panes_total: 1, tab_status: S.STATUS_MARKS[i % 4]?.value,
    }));
    const [first, second] = entries;
    Object.assign(this, {
      mode: "list", scope: null, sample: { v: 1, rev: 1, entries }, selected: first.id, filter: "", menu: first.id, removing: second.id,
      waking: null, broken: false, marks: true, checks: new Map([[first.id, { folder: true, conv: true, copy: true }]]),
      screens: new Map([[first.id, "❯ done\n"]]), input: InputState.new({ placeholder: "Search sleeping tabs…" }),
      prep: { entry: first, reasons: ["working", "unverified"] },
    });
  }
}

function button(t, id, text, primary, disabled, fn) {
  return h_flex().id(id).h(30).px(12).items_center().rounded(7).cursor_pointer()
    .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .when(disabled, (el) => el.opacity(0.45))
    .when(!disabled, (el) => el.hover((s) => s.opacity(0.85)).on_click((_e, cx) => fn(cx)))
    .child(text);
}
