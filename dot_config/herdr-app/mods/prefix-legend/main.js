import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, focused, nextCommand, props, run, setShared, theme } from "herdr";
import { checking, hasCommand, notifyUnsupported, sendKey } from "./compat.js";

const MODIFIER_KEYS = new Set([
  "shift", "control", "alt", "platform", "super", "meta", "capslock", "fn",
  "left_shift", "right_shift", "left_control", "right_control",
  "left_alt", "right_alt", "left_platform", "right_platform",
]);

const ROW_PANES = [
  { key: "|", label: "split R", cmd: "pane.split", args: { direction: "right" } },
  { key: "-", label: "split D", cmd: "pane.split", args: { direction: "down" } },
  { key: "h/j/k/l", label: "focus" },
  { key: "H/J/K/L", label: "resize" },
  { key: "W", label: "resize mode", cmd: "mod.open", args: { name: "resize-mode" } },
  { key: "z", label: "zoom", zoom: true },
  { key: "P", label: "rename pane", cmd: "pane.rename" },
  { key: "x", label: "close", cmd: "mod.open", args: { name: "confirm-close-pane" } },
  { key: "[/]", label: "copy", cmd: "mod.open", args: { name: "copy-mode" } },
];

const ROW_NAV = [
  { key: "c", label: "new tab", cmd: "tab.new" },
  { key: "n/p", label: "tab" },
  { key: "1-9", label: "tab#" },
  { key: "w/s", label: "picker", cmd: "mod.open", args: { name: "picker" } },
  { key: "r", label: "rename space", cmd: "space.rename" },
  { key: "T", label: "rename tab", cmd: "tab.rename" },
  { key: "B", label: "sidebar", cmd: "layout.toggle", args: { id: "sidebar" } },
  { key: "f", label: "sessionizer", cmd: "mod.open", args: { name: "sessionizer" } },
  { key: "g/G", label: "worktree", cmd: "mod.open", args: { name: "open-worktree" } },
  { key: ",", label: "cursor", panelToggle: "cursor" },
  { key: ".", label: "claude", panelToggle: "claude" },
  { key: "/", label: "opencode", panelToggle: "opencode" },
  { key: "b", label: "btop", cmd: "mod.open", args: { name: "popup-btop" } },
  { key: "d", label: "docker", cmd: "mod.open", args: { name: "popup-lazydocker" } },
  { key: "`", label: "shell", cmd: "mod.open", args: { name: "popup-shell" } },
  { key: "S", label: "settings", cmd: "app.settings" },
  { key: "D", label: "detach", cmd: "window.close" },
  { key: "?", label: "help", cmd: "app.help" },
  { key: ":", label: "palette", cmd: "app.palette" },
];

function resolveBinding(e) {
  const key = e.key ?? "";
  const shift = Boolean(e.modifiers?.shift);
  const ctrl = Boolean(e.modifiers?.control);
  const alt = Boolean(e.modifiers?.alt);
  const cmd = Boolean(e.modifiers?.platform);

  if (ctrl && !alt && !cmd && key.toLowerCase() === "a") {
    return { sendPrefix: true };
  }
  if (ctrl || alt || cmd) return null;

  if (key === "|" || (key === "\\" && shift)) return { cmd: "pane.split", args: { direction: "right" } };
  if (key === "-" && !shift) return { cmd: "pane.split", args: { direction: "down" } };
  if (key === "?" || (key === "/" && shift)) return { cmd: "app.help" };
  if (key === "/" && !shift) return { panelToggle: "opencode" };
  if (key === ":" || (key === ";" && shift)) return { cmd: "app.palette" };
  if (key === "`" && !shift) return { cmd: "mod.open", args: { name: "popup-shell" } };
  if (key === "," && !shift) return { panelToggle: "cursor" };
  if (key === "." && !shift) return { panelToggle: "claude" };
  if ((key === "[" || key === "]") && !shift) return { cmd: "mod.open", args: { name: "copy-mode" } };
  if (!shift && /^[1-9]$/.test(key)) return { cmd: "tab.select", args: { index: Number(key) } };

  const lower = key.toLowerCase();
  const upper = shift || (key.length === 1 && key >= "A" && key <= "Z");

  if (upper) {
    switch (lower) {
      case "d": return { cmd: "window.close" };
      case "b": return { cmd: "layout.toggle", args: { id: "sidebar" } };
      case "s": return { cmd: "app.settings" };
      case "t": return { cmd: "tab.rename" };
      case "p": return { cmd: "pane.rename" };
      case "w": return { cmd: "mod.open", args: { name: "resize-mode" } };
      case "g": return { cmd: "mod.open", args: { name: "new-worktree" } };
      case "h": return { cmd: "pane.resize", args: { direction: "left" } };
      case "j": return { cmd: "pane.resize", args: { direction: "down" } };
      case "k": return { cmd: "pane.resize", args: { direction: "up" } };
      case "l": return { cmd: "pane.resize", args: { direction: "right" } };
      default: return null;
    }
  }

  switch (lower) {
    case "h": return { nav: "left" };
    case "j": return { nav: "down" };
    case "k": return { nav: "up" };
    case "l": return { nav: "right" };
    case "w": return { cmd: "mod.open", args: { name: "picker" } };
    case "s": return { cmd: "mod.open", args: { name: "picker" } };
    case "r": return { cmd: "space.rename" };
    case "f": return { cmd: "mod.open", args: { name: "sessionizer" } };
    case "g": return { cmd: "mod.open", args: { name: "open-worktree" } };
    case "b": return { cmd: "mod.open", args: { name: "popup-btop" } };
    case "d": return { cmd: "mod.open", args: { name: "popup-lazydocker" } };
    case "x": return { cmd: "mod.open", args: { name: "confirm-close-pane" } };
    case "z": return { zoom: true };
    case "c": return { cmd: "tab.new" };
    case "n": return { cmd: "tab.next" };
    case "p": return { cmd: "tab.prev" };
    default: return null;
  }
}

export default class PrefixLegend extends View {
  init(_props, cx) {
    const f = focused();
    this.terminal = f?.terminal ?? null;
    this.pane = f?.pane ?? null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "send_prefix") {
          this.sendPrefix();
          return;
        }
      }
    });
  }

  close() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  sendPrefix() {
    this.close();
    if (!sendKey("ctrl-a", this.terminal)) notifyUnsupported("Sending the prefix key");
  }

  dispatch(binding) {
    this.close();
    if (!binding) return;
    if (binding.sendPrefix) {
      if (!sendKey("ctrl-a", this.terminal)) notifyUnsupported("Sending the prefix key");
      return;
    }
    if (binding.nav) {
      setShared("agentPanel.nav", { direction: binding.nav, at: Date.now() });
      return;
    }
    if (binding.panelToggle) {
      setShared("agentPanel.action", { type: "toggle", agent: binding.panelToggle, at: Date.now() });
      return;
    }
    if (binding.zoom) {
      setShared("agentPanel.action", {
        type: "zoom",
        pane: this.pane,
        terminal: this.terminal,
        at: Date.now(),
      });
      return;
    }
    if (!hasCommand(binding.cmd)) {
      notifyUnsupported(binding.cmd === "pane.rename" ? "Renaming a pane" : "Resizing a pane");
      return;
    }
    run(binding.cmd, binding.args ?? {});
  }

  chip(t, item, idx) {
    const el = h_flex()
      .id(`pl-${idx}-${item.key}`)
      .gap(4)
      .items_center()
      .px(5)
      .py(2)
      .rounded(4)
      .child(div().font_semibold().text_color(t.accent).child(item.key))
      .child(div().text_color(t.muted).child(item.label));
    if (!item.cmd && !item.panelToggle && !item.zoom) return el;
    return el
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() =>
        this.dispatch(
          item.zoom
            ? { zoom: true }
            : item.panelToggle
              ? { panelToggle: item.panelToggle }
              : { cmd: item.cmd, args: item.args }
        )
      );
  }

  render() {
    const t = theme();
    return v_flex()
      .id("prefix-legend")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (MODIFIER_KEYS.has((e.key ?? "").toLowerCase())) return;
        if (e.key === "escape") {
          this.close();
          cx.stop_propagation();
          return;
        }
        const binding = resolveBinding(e);
        this.dispatch(binding);
        cx.stop_propagation();
      })
      .size_full()
      .px(14)
      .py(8)
      .gap(5)
      .justify_center()
      .bg(t.popover)
      .text_size(11.5)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(
                div()
                  .px(6)
                  .py(1)
                  .rounded(4)
                  .bg(t.accent)
                  .text_color(t.accent_foreground)
                  .font_semibold()
                  .text_size(11)
                  .child("PREFIX ^A"),
              )
              .children(ROW_PANES.map((item, i) => this.chip(t, item, i))),
          )
          .child(div().text_size(11).text_color(t.dim).child("^A literal · Esc cancel")),
      )
      .child(
        h_flex()
          .gap(4)
          .items_center()
          .children(ROW_NAV.map((item, i) => this.chip(t, item, i + 100))),
      );
  }
}
