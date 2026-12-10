// One popup: the tabs of all spaces that wait for you, then those ready to merge, sleeping ones too; Enter or a click opens or wakes one.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, checking, closeOverlay, openOverlay, notify, run, shared, setShared, spaces, panes, terminals, theme } from "herdr";
import * as S from "./status.js";

const LIST_W = 460, ROW_H = 44, MAX_ROWS = 10;
const GROUPS = S.VALUES.filter((v) => v.value === "wait" || v.value === "ready");

const stop = (_e, cx) => cx.stop_propagation();

export default class TabStatus extends View {
  init(_p, cx) {
    this.handle = cx.focus_handle();
    this.selected = null;
    // A check renders made-up rows once, so every element is reached and nothing runs.
    if (checking()) this.demo();
    this.handle.focus();
  }

  // Herdr also calls this when it closes the popup itself (a press outside, Esc).
  close() {
    setShared(S.CLOSED_KEY, Date.now());
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  rows() {
    return this.sample?.rows ?? S.marked(spaces(), panes(), terminals(), shared(S.SLEEP_KEY));
  }

  // The selected row's tab id: the one picked, while it is still listed, else the first.
  current(rows) {
    return rows.find((r) => r.tab.id === this.selected)?.tab.id ?? rows[0]?.tab.id ?? null;
  }

  // The agent's title of the tab: the first pane title that is not the tab's own name.
  title({ tab, sleeping }) {
    if (this.sample) return this.sample.titles[tab.id] ?? null;
    if (sleeping) return sleeping.title && sleeping.title !== tab.name ? sleeping.title : null;
    return panes().find((p) => p.tab === tab.id && p.terminal && p.title && p.title !== tab.name)?.title ?? null;
  }

  // Opens the tab as it is now (L6): it may have moved to another space or closed while the list was open; a sleeping one wakes through sleep-tab.
  open(tabId, cx) {
    const sleeping = this.rows().find((r) => r.tab.id === tabId)?.sleeping;
    if (sleeping) {
      this.close();
      return openOverlay(S.wakeSpec(sleeping.id));
    }
    const space = spaces().find((s) => s.tabs.some((t) => t.id === tabId));
    if (!space) {
      notify({ title: "Tab status", body: "That tab is closed.", level: "info" });
      this.selected = null;
      return cx.notify();
    }
    run("space.select", { id: space.id });
    run("tab.select", { id: tabId });
    this.close();
  }

  key(e, cx) {
    if (e.key === "escape") return this.close();
    const rows = this.rows();
    const at = this.current(rows);
    if (e.key === "enter") return at && this.open(at, cx);
    if ((e.key !== "up" && e.key !== "down") || !rows.length) return;
    const i = rows.findIndex((r) => r.tab.id === at);
    this.selected = rows[(i + (e.key === "down" ? 1 : rows.length - 1)) % rows.length].tab.id;
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const rows = this.rows();
    const at = this.current(rows);
    const groups = GROUPS.map((g) => ({ g, rows: rows.filter((r) => r.status === g.value) })).filter((x) => x.rows.length);
    const panel = v_flex().id("ts-list").w(LIST_W).flex_none().p(6).gap(4).bg(t.popover).border_1().border_color(t.border).rounded(10).shadow_lg()
      .on_mouse_down("left", stop)
      .child(rows.length
        ? v_flex().id("ts-rows").max_h(MAX_ROWS * (ROW_H + 2) + groups.length * 28).overflow_y_scroll().gap(2)
          .children(groups.flatMap(({ g, rows }) => [this.head(g, rows.length, t), ...rows.map((r) => this.row(r, r.tab.id === at, t))]))
        : div().px(8).py(6).text_color(t.dim).child("No tab waits for you"));
    return h_flex().id("tab-status").track_focus(this.handle).size_full().items_start().justify_center().text_size(13)
      .on_key_down((e, cx) => this.key(e, cx))
      // A press on the empty part of the popup closes it, as a press outside does.
      .on_mouse_down("left", () => this.close())
      .child(panel);
  }

  head(g, n, t) {
    return h_flex().px(8).h(28).items_center().gap(8)
      .child(S.markEl(g.value, t))
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(g.label))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(n)));
  }

  row(r, selected, t) {
    const sub = this.title(r);
    return v_flex().id(`ts-${r.tab.id}`).h(ROW_H).px(8).justify_center().rounded(7).cursor_pointer()
      .when(selected, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_ev, cx) => this.open(r.tab.id, cx))
      .child(h_flex().gap(8).items_center()
        .child(S.markEl(r.status, t, `ts-mark-${r.tab.id}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(`${r.space.name} / ${r.tab.name}`))
        .when(!!r.sleeping, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("sleeping"))))
      .when(!!sub, (el) => el.child(div().pl(16).truncate().text_size(11).text_color(t.dim).child(sub)));
  }

  // Made-up rows for `herdr-app check`: one of each group, one with an agent title, one sleeping, the first selected.
  demo() {
    const space = { id: "demo", index: 1, name: "Acme", tabs: [] };
    const tab = (id, index, name) => ({ id, index, name, named: true });
    const rows = [
      { space, tab: tab("demo1", 1, "ACME-140 checkout"), status: "wait" },
      { space, tab: tab("demo2", 2, "ACME-141 coupons"), status: "ready" },
      { space, tab: tab("sleep-demo3", 3, "ACME-139 emails"), status: "ready", sleeping: { id: "demo3" } },
    ];
    this.sample = { rows, titles: { demo1: "Checkout coupon fix" } };
  }
}
