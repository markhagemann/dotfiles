import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, focused, panes, props, run, theme } from "herdr";
import { checking } from "./compat.js";

export default class ConfirmClosePane extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    const focus = focused();
    if (focus?.pane) {
      const p = panes().find((item) => item.pane === focus.pane);
      const label = p?.name || p?.program?.name || p?.title || "focused pane";
      this.target = { kind: "pane", pane: focus.pane, label };
    } else if (focus?.terminal) {
      this.target = { kind: "terminal", terminal: focus.terminal, label: "popup terminal" };
    } else {
      this.target = null;
      if (!checking() && props()?.overlay) {
        cx.spawn(async () => closeOverlay(props().overlay));
      }
    }
  }

  confirm() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
    if (!this.target) return;
    if (this.target.kind === "pane") run("pane.close", { pane: this.target.pane });
    else run("terminal.kill", { terminal: this.target.terminal });
  }

  cancel() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  render() {
    const t = theme();
    const button = (id, label, bg, fg, onClick) =>
      h_flex()
        .id(id)
        .h(32)
        .px(14)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(id === "no" ? t.input : bg)
        .bg(bg)
        .text_color(fg)
        .cursor_pointer()
        .hover((s) => s.opacity(0.88))
        .on_click(onClick)
        .child(label);

    return v_flex()
      .id("confirm-close-pane")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "y" || e.key === "enter") this.confirm();
        else if (e.key === "n" || e.key === "escape") this.cancel();
        else return;
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Close pane?"))
          .child(div().text_size(11).text_color(t.dim).child("y / n")),
      )
      .child(
        div()
          .flex_1()
          .truncate()
          .text_color(t.muted)
          .child(this.target ? `Close ${this.target.label} and end its process.` : ""),
      )
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .text_size(12)
          .child(button("no", "Cancel (n)", t.raised, t.foreground, () => this.cancel()))
          .child(button("yes", "Close (y)", t.solid, t.solid_foreground, () => this.confirm())),
      );
  }
}
