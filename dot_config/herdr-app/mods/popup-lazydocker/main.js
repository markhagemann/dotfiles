import { View, div } from "gpui-kit";
import { closeOverlay, focused, hc, notify, openOverlay, props, spaces } from "herdr";
import { checking } from "./compat.js";

const CONFIG = { title: "lazydocker", argv: ["lazydocker"], width: 0.95, height: 0.95 };

export default class PopupLazydocker extends View {
  init(_props, cx) {
    if (checking()) return;
    const overlay = props()?.overlay;
    const focus = focused();
    const space = spaces().find((s) => s.id === focus?.space);
    const machine = space?.machine ?? null;
    const cwd = focus?.cwd || space?.folder || null;
    cx.spawn(async () => {
      try {
        const args = ["run", "--json", "--bg", "--rm", "--no-parent"];
        if (machine) args.push("--on", machine);
        if (cwd) args.push("--cwd", cwd);
        if (CONFIG.argv.length) args.push("--", ...CONFIG.argv);
        const res = await hc(args);
        if (res.code !== 0) {
          notify({ title: `Could not start ${CONFIG.title}`, body: (res.stderr || res.stdout || "").trim(), level: "error" });
          if (overlay) closeOverlay(overlay);
          return;
        }
        const { address } = JSON.parse(res.stdout);
        if (overlay) closeOverlay(overlay);
        openOverlay({
          kind: "dialog",
          width: CONFIG.width,
          height: CONFIG.height,
          layout: {
            type: "column",
            children: [
              { type: "block", size: { px: 28 }, content: { mod: "popup-bar", props: { title: CONFIG.title, terminal: address } } },
              { type: "block", content: { terminal: address } },
            ],
          },
        });
      } catch (error) {
        notify({ title: `Could not start ${CONFIG.title}`, body: String(error), level: "error" });
        if (overlay) closeOverlay(overlay);
      }
    });
  }

  render() {
    return div();
  }
}
