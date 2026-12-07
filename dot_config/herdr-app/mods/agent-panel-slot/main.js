import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { props, spaces, shared, setShared, theme } from "herdr";

const META = {
  cursor: { label: "Cursor", cmd: "cursor-agent", icon: "icons/cursor.svg", tint: true },
  claude: { label: "Claude", cmd: "claude", icon: "icons/claude.svg", tint: false },
  opencode: { label: "OpenCode", cmd: "opencode", icon: "icons/opencode.svg", tint: false },
};

export default class AgentPanelSlot extends View {
  render() {
    const t = theme();
    const id = String(props()?.agent ?? "cursor");
    const meta = META[id] ?? META.cursor;
    const space = spaces().find((s) => s.active);
    const key = space ? `${space.id}:${id}` : null;
    const busy = key && shared("agentPanel.busy") === key;

    const pic = meta.tint
      ? svg(meta.icon).size(22).text_color(t.foreground)
      : image(meta.icon).size(22);

    return v_flex()
      .id(`agent-slot-${id}`)
      .size_full()
      .bg(t.background)
      .items_center()
      .justify_center()
      .gap(12)
      .p(20)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(pic)
          .child(div().text_size(14).font_medium().text_color(t.foreground).child(meta.label))
      )
      .when(busy, (el) =>
        el.child(
          h_flex()
            .items_center()
            .gap(6)
            .text_size(12.5)
            .text_color(t.muted)
            .child(svg("mods/workspace-chrome/spinner.svg").size(13).text_color(t.working).spin(900))
            .child(`Starting ${meta.cmd}…`)
        )
      )
      .when(!busy, (el) =>
        el.child(
          h_flex()
            .id(`agent-slot-start-${id}`)
            .h(30)
            .px(12)
            .rounded(7)
            .items_center()
            .bg(t.raised)
            .border_1()
            .border_color(t.border)
            .text_size(12.5)
            .text_color(t.foreground)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click(() => {
              if (!space) return;
              setShared("agentPanel.action", { type: "start", agent: id, space: space.id, at: Date.now() });
            })
            .child(`Start ${meta.label}`)
        )
      );
  }
}
