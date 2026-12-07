import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, layout, run, spaces, setShared, theme } from "herdr";

const META = {
  cursor: { label: "Cursor", icon: "icons/cursor.svg", tint: true },
  claude: { label: "Claude", icon: "icons/claude.svg", tint: false },
};

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export default class AgentPanelBar extends View {
  render() {
    const t = theme();
    const body = findNode(layout(), "panel-body");
    const active = body?.active === "claude" ? "claude" : "cursor";
    const meta = META[active];
    const space = spaces().find((s) => s.active);
    const activeChild = (body?.children ?? []).find((c) => c.id === active);
    const panelTerm = activeChild?.content?.terminal ?? null;
    const isFocused = Boolean(panelTerm && focused()?.terminal === panelTerm);

    const pic = meta.tint
      ? svg(meta.icon).size(14).flex_none().text_color(isFocused ? t.foreground : t.muted)
      : image(meta.icon).size(14).flex_none();

    const btn = (id, label, iconEl, onClick) =>
      h_flex()
        .id(id)
        .h(22)
        .px(6)
        .rounded(5)
        .items_center()
        .justify_center()
        .text_size(11.5)
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(label)
        .tooltip(label)
        .on_click((e, cx) => {
          cx.stop_propagation();
          onClick();
        })
        .child(iconEl);

    return h_flex()
      .id("agent-panel-bar")
      .size_full()
      .px(10)
      .gap(7)
      .items_center()
      .bg(isFocused ? t.accent + "18" : t.background)
      .border_b(isFocused ? 2 : 1)
      .border_color(isFocused ? t.accent : t.border)
      .on_click(() => {
        if (panelTerm) run("pane.focus", { terminal: panelTerm });
      })
      .child(div().flex_none().opacity(isFocused ? 1 : 0.6).child(pic))
      .child(
        div()
          .text_size(12.5)
          .font_medium()
          .text_color(isFocused ? t.foreground : t.muted)
          .child(meta.label)
      )
      .when(Boolean(space?.name), (el) =>
        el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`· ${space.name}`))
      )
      .child(div().flex_1())
      .child(
        btn("agent-panel-restart", `Restart ${meta.label}`, "Restart", () => {
          if (!space) return;
          setShared("agentPanel.action", { type: "restart", agent: active, space: space.id, at: Date.now() });
        })
      )
      .child(
        btn("agent-panel-close", "Hide panel", svg("mods/pane/close.svg").size(12), () => {
          setShared("agentPanel.action", { type: "close", agent: active, space: space?.id ?? null, at: Date.now() });
        })
      );
  }
}
