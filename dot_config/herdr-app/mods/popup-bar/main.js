import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, props, run, terminals, theme } from "herdr";

export default class PopupBar extends View {
  init() {
    this.closed = false;
  }

  killIfLive() {
    if (this.closed) return;
    this.closed = true;
    const terminal = props()?.terminal;
    if (terminal && terminals().some((t) => t.address === terminal && t.state === "live")) {
      run("terminal.kill", { terminal });
    }
  }

  async close() {
    this.killIfLive();
  }

  render() {
    const t = theme();
    const { title, overlay } = props() ?? {};
    return h_flex()
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .bg(t.surface)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .child(div().flex_1().truncate().font_semibold().text_color(t.foreground).child(title || "Popup"))
      .child(
        div()
          .id("popup-close")
          .px(8)
          .py(2)
          .rounded(5)
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => {
            this.killIfLive();
            if (overlay) closeOverlay(overlay);
          })
          .child("✕"),
      );
  }
}
