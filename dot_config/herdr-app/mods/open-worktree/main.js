import { View, div } from "gpui-kit";
import { closeOverlay, focused, openOverlay, props } from "herdr";
import { checking } from "./compat.js";

export default class OpenWorktree extends View {
  init(_props, cx) {
    if (checking()) return;
    const overlay = props()?.overlay;
    const space = focused()?.space;
    cx.spawn(async () => {
      if (overlay) closeOverlay(overlay);
      openOverlay({
        mod: "worktree",
        kind: "dialog",
        width: 560,
        height: 480,
        props: { space, action: "open" },
      });
    });
  }

  render() {
    return div();
  }
}
