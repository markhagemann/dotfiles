import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, focused, props, run, theme } from "herdr";
import { hasCommand, notifyUnsupported } from "./compat.js";

const DIRECTIONS = {
  h: "left",
  left: "left",
  j: "down",
  down: "down",
  k: "up",
  up: "up",
  l: "right",
  right: "right",
};

export default class ResizeMode extends View {
  init(_props, cx) {
    this.pane = focused()?.pane ?? null;
    this.supported = hasCommand("pane.resize");
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!this.supported) notifyUnsupported("Resizing panes from a popup");
  }

  close() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  render() {
    const t = theme();
    return h_flex()
      .id("resize-mode")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" || e.key === "enter" || e.key === "q") {
          this.close();
          cx.stop_propagation();
          return;
        }
        const direction = DIRECTIONS[e.key];
        if (!direction) return;
        if (!this.supported) { cx.stop_propagation(); return; }
        const px = e.modifiers?.shift ? 80 : 40;
        run("pane.resize", { direction, ...(this.pane ? { pane: this.pane } : {}), px });
        cx.stop_propagation();
      })
      .size_full()
      .px(16)
      .gap(10)
      .items_center()
      .justify_between()
      .bg(t.popover)
      .text_size(12.5)
      .child(div().font_semibold().text_color(t.accent).child("Resize pane"))
      .child(div().text_color(t.muted).child(this.supported ? "h / j / k / l  ·  Esc done" : "needs Herdr 0.1.20  ·  Esc closes"));
  }
}
