import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { closeOverlay, exec, home, nextCommand, props, readTextFile, run, settings, shared, setShared, spaces, theme } from "herdr";
import { checking } from "./compat.js";

const CONFIG_REL = "/.config/herdr/plugins/config/sessionizer/config.toml";
const CACHE_KEY = "sessionizer.projects";
const DEFAULT_ROOTS = [
  "~/.config",
  "~/Development",
  "~/Development/caas-group",
  "~/Development/caas-group/caas",
  "~/Development/caas-group/caas/caas-worktrees",
  "~/Development/caas-group/tools",
  "~/Development/vetoxtap",
  "~/Development/threerivers",
  "~/Development/threerivers/cx",
  "~/Obsidian",
  "~/Packages",
];

function parseConfig(text) {
  if (!text) return { roots: DEFAULT_ROOTS, gitOnly: false, depth: 1 };
  const roots = [];
  const block = text.match(/roots\s*=\s*\[([\s\S]*?)\]/);
  if (block) {
    for (const m of block[1].matchAll(/"([^"]+)"|'([^']+)'/g)) {
      const val = (m[1] ?? m[2] ?? "").trim();
      if (val) roots.push(val);
    }
  }
  const gitOnly = /\bgit_only\s*=\s*true\b/.test(text);
  const depthMatch = text.match(/\bdepth\s*=\s*(\d+)/);
  const depth = depthMatch ? Math.max(1, Number(depthMatch[1])) : 1;
  return { roots: roots.length ? roots : DEFAULT_ROOTS, gitOnly, depth };
}

function expandHome(p, h) {
  if (p === "~") return h;
  if (p.startsWith("~/")) return h + p.slice(1);
  return p;
}

function shortenHome(p, h) {
  if (p === h) return "~";
  if (p.startsWith(h + "/")) return "~" + p.slice(h.length);
  return p;
}

function basename(p) {
  const clean = p.replace(/\/+$/, "");
  const i = clean.lastIndexOf("/");
  return i >= 0 ? clean.slice(i + 1) : clean;
}

function dirname(p) {
  const clean = p.replace(/\/+$/, "");
  const i = clean.lastIndexOf("/");
  return i > 0 ? clean.slice(0, i) : "";
}

function fuzzyScore(query, item) {
  if (!query) return 1;
  const q = query.toLowerCase().trim();
  if (!q) return 1;
  const name = item.name.toLowerCase();
  const display = item.display.toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);

  let score = 0;
  for (const tok of tokens) {
    const ni = name.indexOf(tok);
    if (ni === 0) {
      score += 120 - name.length * 0.1;
      continue;
    }
    if (ni > 0) {
      score += 80 - ni * 0.5;
      continue;
    }
    const di = display.indexOf(tok);
    if (di >= 0) {
      score += 40 - di * 0.1;
      continue;
    }
    // Subsequence fallback against full display path.
    let qi = 0;
    for (let i = 0; i < display.length && qi < tok.length; i++) {
      if (display[i] === tok[qi]) qi++;
    }
    if (qi < tok.length) return 0;
    score += 15;
  }
  return score;
}

async function discoverProjects() {
  const h = home();
  const cfgText = await readTextFile(h + CONFIG_REL).catch(() => null);
  const { roots, gitOnly, depth } = parseConfig(cfgText);
  const expanded = roots.map((r) => expandHome(r, h));

  const script = gitOnly
    ? `
depth="$1"
shift
for root in "$@"; do
  [ -d "$root" ] || continue
  find -L "$root" -mindepth 1 -maxdepth "$depth" -type d ! -name '.*' 2>/dev/null | while IFS= read -r dir; do
    if [ -e "$dir/.git" ]; then
      printf '%s\\n' "$dir"
    fi
  done
done
`
    : `
shift
for root in "$@"; do
  [ -d "$root" ] || continue
  for entry in "$root"/*; do
    [ -d "$entry" ] || continue
    printf '%s\\n' "$entry"
  done
done
`;

  const res = await exec("sh", ["-c", script, "sessionizer", String(depth), ...expanded], { timeout: 5000 });
  if (res.code !== 0) return [];

  const seen = new Set();
  const items = [];
  for (const raw of res.stdout.split("\n")) {
    const path = raw.trim().replace(/\/+$/, "");
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const display = shortenHome(path, h);
    items.push({
      path,
      display,
      name: basename(path),
      parent: dirname(display),
    });
  }
  items.sort((a, b) => a.name.localeCompare(b.name) || a.display.localeCompare(b.display));
  return items;
}

export default class Sessionizer extends View {
  init(_props, cx) {
    this.filter = "";
    this.at = 0;
    this.scroll = 0;
    const cached = shared(CACHE_KEY);
    this.projects = Array.isArray(cached) ? cached : [];
    this.loading = this.projects.length === 0;
    this.handle = cx.focus_handle();

    this.input = InputState.new({ placeholder: "Open project workspace…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value();
      this.at = 0;
      this.scroll = 0;
      cx.notify();
    });
    this.input.on("submit", () => this.openSelected());
    this.input.focus();

    if (checking()) return;
    cx.timer.after(100, () => this.input.focus());
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        const len = this.filtered().length;
        if (len === 0) continue;
        if (command === "down") {
          this.at = (this.at + 1) % len;
          cx.notify();
        } else if (command === "up") {
          this.at = (this.at - 1 + len) % len;
          cx.notify();
        }
      }
    });
    cx.spawn(async (cx) => {
      try {
        const list = await discoverProjects();
        this.projects = list;
        setShared(CACHE_KEY, list);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  close() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  openSpacesByFolder() {
    const map = new Map();
    for (const s of spaces()) {
      if (s.machine) continue;
      const folder = (s.folder ?? "").replace(/\/+$/, "");
      if (folder && !map.has(folder)) map.set(folder, s);
    }
    return map;
  }

  filtered() {
    const openMap = this.openSpacesByFolder();
    const q = this.filter.trim();
    const scored = [];
    for (const item of this.projects) {
      const score = fuzzyScore(q, item);
      if (score <= 0) continue;
      const openSpace = openMap.get(item.path) ?? null;
      scored.push({ ...item, openSpace, score: score + (openSpace && !q ? 10 : 0) });
    }
    if (q) {
      scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    } else {
      scored.sort((a, b) => Number(Boolean(b.openSpace)) - Number(Boolean(a.openSpace)) || a.name.localeCompare(b.name) || a.display.localeCompare(b.display));
    }
    return scored;
  }

  openSelected(item) {
    const list = this.filtered();
    const target = item ?? list[this.at];
    if (!target) return;
    this.close();
    if (target.openSpace) {
      run("space.select", { id: target.openSpace.id });
    } else {
      run("space.new", { folder: target.path });
    }
  }

  render() {
    const t = theme();
    const list = this.filtered();
    if (list.length === 0) this.at = 0;
    else this.at = Math.max(0, Math.min(this.at, list.length - 1));

    const ROW_H = 38;
    const total = list.length * ROW_H;
    const height = Math.min(342, this.listHeight ?? 342);
    const fixed = total > height;
    const maxScroll = Math.max(0, total - height);
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));

    const selTop = this.at * ROW_H;
    if (list.length > 0) {
      if (selTop < this.scroll) this.scroll = selTop;
      if (selTop + ROW_H > this.scroll + height) this.scroll = selTop + ROW_H - height;
    }

    const row = (item, idx) => {
      const on = idx === this.at;
      const top = idx * ROW_H;
      const el = h_flex()
        .id(`sz-${idx}`)
        .h(ROW_H)
        .px(10)
        .gap(10)
        .rounded(7)
        .items_center()
        .cursor_pointer()
        .when(on, (d) => d.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_click(() => this.openSelected(item))
        .child(svg("mods/files/folder.svg").size(14).flex_none().text_color(item.openSpace ? t.accent : t.muted))
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().truncate().text_size(13).text_color(t.foreground).when(on, (d) => d.font_medium()).child(item.name))
            .child(div().truncate().text_size(11).text_color(t.dim).child(item.parent || item.display)),
        )
        .when(Boolean(item.openSpace), (d) =>
          d.child(
            div()
              .px(6)
              .py(1)
              .rounded(4)
              .bg(t.raised)
              .text_size(10.5)
              .text_color(t.accent)
              .child(item.openSpace.active ? "active" : "open"),
          ),
        );
      return fixed
        ? el.absolute().left(0).right(0).top(top - this.scroll).bottom(height - (top + ROW_H - this.scroll))
        : el;
    };

    const visibleRows = [];
    for (let i = 0; i < list.length; i++) {
      const top = i * ROW_H;
      if (!fixed || (top + ROW_H > this.scroll && top < this.scroll + height)) {
        visibleRows.push(row(list[i], i));
      }
    }

    return v_flex()
      .id("sessionizer")
      .track_focus(this.handle)
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        const ctrl = Boolean(e.modifiers?.control);
        if (k === "escape") {
          this.close();
          cx.stop_propagation();
          return;
        }
        if (list.length === 0) return;
        if (k === "down" || (ctrl && (k === "n" || k === "j"))) {
          this.at = (this.at + 1) % list.length;
        } else if (k === "up" || (ctrl && (k === "p" || k === "k"))) {
          this.at = (this.at - 1 + list.length) % list.length;
        } else {
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(14.5).font_semibold().text_color(t.foreground).child("Sessionizer"))
          .child(div().text_size(11).text_color(t.dim).child(`${list.length} project${list.length === 1 ? "" : "s"}`)),
      )
      .child(
        h_flex()
          .h(36)
          .flex_none()
          .px(10)
          .gap(8)
          .items_center()
          .rounded(9)
          .border_1()
          .border_color(t.accent)
          .bg(t.background)
          .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
          .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)),
      )
      .child(
        v_flex()
          .id("sz-list")
          .flex_1()
          .min_h(0)
          .on_size_change((size, cx) => {
            const h = size.height / settings().zoom;
            if (Math.abs(h - (this.listHeight ?? 0)) > 1) {
              this.listHeight = h;
              cx.notify();
            }
          })
          .when(fixed, (el) =>
            el.overflow_hidden().on_scroll_wheel((e, cx) => {
              this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, maxScroll));
              while (this.at < list.length - 1 && this.at * ROW_H < this.scroll) this.at++;
              while (this.at > 0 && (this.at + 1) * ROW_H > this.scroll + height) this.at--;
              cx.notify();
            }),
          )
          .when(list.length === 0, (el) =>
            el.items_center().justify_center().text_color(t.dim).child(this.loading ? "Scanning project roots…" : "No matching projects"),
          )
          .children(visibleRows),
      );
  }
}
