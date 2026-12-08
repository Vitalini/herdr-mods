// Rename a tab or space, starting from the name it shows: caret at the end, nothing selected. Enter saves, Esc cancels.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { checking, props, closeOverlay, notify, focused, spaces, panes, run, setShared, theme } from "herdr";
import { MAX, findTarget, prefillOf, decide, lengthOf } from "./rename.js";

export default class RenamePrefill extends View {
  init(_p, cx) {
    this.handle = cx.focus_handle();
    this.ready = false;
    if (checking()) return;
    // props: { kind, id, report? } from the tab menu or the tab bar; without them (the key), the focused tab.
    const p = props() ?? {};
    this.kind = p.kind === "space" ? "space" : "tab";
    this.id = p.id ?? focused()?.[this.kind];
    const target = findTarget(this.kind, this.id, spaces());
    if (!target) {
      notify({ title: `Rename ${this.kind}`, body: `No ${this.kind} to rename.`, level: "info" });
      return this.close();
    }
    this.prefill = prefillOf(target, panes());
    this.text = this.prefill;
    this.input = InputState.new({ value: this.text });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", () => this.submit());
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.focusInput();
    // As Herdr's prompt does: focus again once the popup is up.
    cx.timer.after(600, () => this.focusInput());
    // Live test only: what the input holds once the refocus is done.
    if (typeof p.report === "string") {
      cx.timer.after(900, () => setShared(p.report, { value: this.input.value(), range: this.input.selected_range() }));
    }
    this.ready = true;
  }

  // Focus with the caret after the last character. A selection (none expected) collapses to the end; a plain caret the person moved stays.
  focusInput() {
    this.input.focus();
    const r = this.input.selected_range();
    if (this.caretSet && r && r.start === r.end) return;
    const n = this.input.value().length;
    this.input.set_selected_range({ start: n, end: n });
    this.caretSet = true;
  }

  close() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  tooLong() {
    return lengthOf(this.text) > MAX;
  }

  submit() {
    if (!this.ready) return;
    // Read again: the tab or space may have closed while the popup was open.
    const d = decide(findTarget(this.kind, this.id, spaces()), this.prefill, this.text);
    if (d.action === "too-long") return;
    this.close();
    if (d.action === "gone") notify({ title: `Rename ${this.kind}`, body: `That ${this.kind} is gone.`, level: "info" });
    else if (d.action === "rename" || d.action === "clear") run(`${this.kind}.rename`, { id: this.id, name: d.name });
  }

  key(e, cx) {
    if (e.key === "escape") { this.close(); cx.stop_propagation(); }
  }

  render() {
    const t = theme();
    const root = v_flex().id("rename-prefill").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground);
    if (!this.ready) return root;
    const over = this.tooLong();
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
      .when(Boolean(action), (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action))
      .when(!action, (el) => el.opacity(0.45))
      .child(text);
    return root
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(`Rename ${this.kind}`))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Name"))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
      .when(over, (el) => el.child(div().pt(6).text_size(11.5).text_color(t.blocked).child(`${lengthOf(this.text)}/${MAX}`)))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("rp-cancel", "Cancel", false, () => this.close()))
        .child(button("rp-save", "Save", true, over ? null : () => this.submit())));
  }
}
