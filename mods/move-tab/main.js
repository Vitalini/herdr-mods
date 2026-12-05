import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { checking, props, closeOverlay, notify, exec, focused, spaces, panes, theme } from "herdr";
import { inspect, runnerArgs, RUN_LIMIT } from "./move.js";

// Starts the runner and returns at once: the move goes on without this view.
const startMove = (source, to) => exec("/bin/sh", runnerArgs("move", source, to), RUN_LIMIT).catch(() => {});

export default class MoveTab extends View {
  init(_p, cx) {
    // props: { tab?, to? } from the tab menu; without them, the focused tab and the picker.
    const p = props() ?? {};
    this.to = p.to ?? null;
    this.handle = cx.focus_handle();
    this.ready = false;
    if (checking()) return;
    this.filter = "";
    this.at = 0;
    this.confirm = null;
    this.handle.focus();
    this.input = InputState.new({ placeholder: "Move to space…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value();
      this.at = 0;
      this.confirm = null;
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.enter(cx));
    const found = inspect(spaces(), panes(), p.tab ?? focused()?.tab);
    this.error = found.error ?? (found.targets.length ? null : "No other space on this machine.");
    this.src = found.source;
    this.all = found.choices ?? [];
    this.at = Math.max(0, this.all.findIndex((s) => s.id === this.src?.space));
    this.ready = true;
    if (this.to) this.direct(cx);
    else if (!this.error) this.input.focus();
    // Finish a move whose runner was killed, and show what a runner could not do. A runner
    // that fails opens this popup for that. The host timer first: what follows then runs as
    // this view's work, not as the work of whichever view rendered next.
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const r = await exec("/bin/sh", runnerArgs("sweep"), RUN_LIMIT).catch(() => null);
      const failures = (r?.stdout ?? "").split("\n").filter(Boolean);
      for (const body of failures) notify({ title: "Move tab", body, level: "error" });
      if (failures.length && !this.to && !this.filter) this.close();
    });
  }

  // Opened with a target (the tab menu): only a space's last tab gets here, to ask first.
  direct(cx) {
    const target = this.all.find((s) => s.id === this.to);
    if (this.error || !target) {
      notify({ title: "Move tab", body: this.error ?? "That space is gone.", level: "info" });
      return this.close();
    }
    if (target.id === this.src.space) return this.close();
    if (this.src.last) this.confirm = target;
    else this.go(target, cx);
  }

  close() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  targets() {
    const f = this.filter.toLowerCase();
    return this.all.filter((s) => !f || s.name.toLowerCase().includes(f));
  }

  // `click`: a click on a space row. It never confirms closing a space, so a double click
  // cannot; the confirm has its own row.
  enter(cx, click = false) {
    if (!this.ready) return;
    if (this.error) {
      notify({ title: "Move tab", body: this.error, level: "info" });
      return this.close();
    }
    const target = this.targets()[this.at];
    if (!target) return;
    if (target.id === this.src.space) return this.close();
    // The last tab closes its space: ask first, move on the second Enter.
    if (this.src.last && (click || this.confirm?.id !== target.id)) {
      this.confirm = target;
      return cx.notify();
    }
    this.go(target, cx, this.confirm?.id === target.id);
  }

  // `confirmed`: the user agreed to close the source space. The tab and spaces are read again
  // here: a tab that became its space's last one since the popup opened asks first too.
  go(target, cx, confirmed = false) {
    const now = inspect(spaces(), panes(), this.src.tab);
    const to = now.targets?.find((s) => s.id === target.id);
    if (now.error || !to) {
      notify({ title: "Move tab", body: now.error ?? `«${target.name}» is gone.`, level: "info" });
      return this.close();
    }
    this.src = now.source;
    if (this.src.last && !confirmed) {
      this.confirm = to;
      return cx.notify();
    }
    startMove(this.src, to.id);
    this.close();
  }

  key(e, cx) {
    if (!this.ready) return;
    if (e.key === "escape") return this.close();
    if (this.to) {
      if (e.key === "enter" && this.confirm) this.go(this.confirm, cx, true);
      return;
    }
    if (e.key === "enter") {
      if (this.error) this.enter(cx);
      return;
    }
    this.confirm = null;
    const n = this.targets().length;
    if (e.key === "down" && n) this.at = (this.at + 1) % n;
    else if (e.key === "up" && n) this.at = (this.at + n - 1) % n;
    else return cx.notify();
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const t = theme();
    const root = v_flex().id("move-tab").track_focus(this.handle).w_full().min_h(0).p(18).gap(10).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => this.key(e, cx));
    if (!this.ready) return root;
    const title = (text) => div().text_size(15).font_semibold().text_color(t.foreground).child(text);
    const line = (text, color = t.dim) => div().px(10).text_color(color).child(text);
    if (this.error) return root.child(title("Move tab to space")).child(line(this.error)).child(line("Enter or Esc to close."));
    const row = (id, text, selected, click, icon = null) =>
      h_flex().id(id).mx(4).px(10).h(32).items_center().rounded(7).gap(10).cursor_pointer()
        .when(selected, (el) => el.bg(t.hover))
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => click(cx))
        .when(!!icon, (el) => el.child(icon))
        .child(div().flex_1().truncate().text_color(t.foreground).child(text));
    if (this.to) {
      if (!this.confirm) return root;
      return root
        .child(title(`Move «${this.src.tab_name}» to «${this.confirm.name}»`))
        .child(line(`«${this.src.space_name}» has no other tab and will close.`, t.blocked))
        .child(v_flex().id("mt-confirm").gap(2)
          .child(row("mt-yes", `Move and close «${this.src.space_name}»`, true, (cx) => this.go(this.confirm, cx, true)))
          .child(row("mt-no", "Cancel", false, () => this.close())));
    }

    const list = this.targets();
    if (this.at >= list.length) this.at = Math.max(0, list.length - 1);
    const space = (s, i) => {
      const here = s.id === this.src.space;
      const icon = svg(`mods/workspace-chrome/${here ? "check" : "folder"}.svg`).size(14).flex_none().text_color(here ? t.accent : t.muted);
      return row("mt-" + s.id, s.name, i === this.at, (cx) => { this.at = i; this.enter(cx, true); }, icon)
        .child(div().text_size(11).text_color(t.dim).child(`${s.tabs.length} ${s.tabs.length === 1 ? "tab" : "tabs"}`));
    };
    return root
      .child(title(`Move «${this.src.tab_name}» from «${this.src.space_name}» to…`))
      .child(h_flex().h(36).flex_none().px(10).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(list.length ? v_flex().id("mt-list").gap(2).children(list.map(space)) : line("No space matches."))
      .when(!!this.confirm, (el) => el.child(line(
        `«${this.src.space_name}» has no other tab and will close. Press Enter again to move the tab and close the space.`,
        t.blocked,
      )).child(row("mt-yes", `Move and close «${this.src.space_name}»`, false, (cx) => this.go(this.confirm, cx, true))));
  }
}
