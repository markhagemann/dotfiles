import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, focused, props, run, terminals, theme } from "herdr";
import { checking, hasCommand, supportsTerminalSelection, terminalRows } from "./compat.js";

const MODIFIER_KEYS = new Set([
  "shift", "control", "alt", "platform", "super", "meta", "capslock", "fn",
  "left_shift", "right_shift", "left_control", "right_control",
  "left_alt", "right_alt", "left_platform", "right_platform",
]);

function rowCellsToCols(cells) {
  const cols = [];
  for (const cell of cells ?? []) {
    cols.push(cell.text || " ");
    if (cell.wide) cols.push("");
  }
  return cols;
}

function isWordChar(ch) {
  return Boolean(ch && /[\p{L}\p{N}_]/u.test(ch));
}

function isSpace(ch) {
  return !ch || /\s/.test(ch);
}

function charClass(ch) {
  if (isSpace(ch)) return 0;
  if (isWordChar(ch)) return 1;
  return 2;
}

function lastNonBlankCol(cols) {
  for (let i = cols.length - 1; i >= 0; i--) {
    if (!isSpace(cols[i])) return i;
  }
  return 0;
}

function firstNonBlankCol(cols) {
  for (let i = 0; i < cols.length; i++) {
    if (!isSpace(cols[i])) return i;
  }
  return 0;
}

export default class CopyMode extends View {
  init(_props, cx) {
    this.terminal = focused()?.terminal ?? null;
    this.mode = "normal"; // "normal" | "visual" | "line"
    this.cursor = null;
    this.anchor = null;
    this.totalRows = null;
    this.pendingG = false;
    this.supported = supportsTerminalSelection();
    this.handle = cx.focus_handle();
    this.handle.focus();

    if (checking() || !this.terminal || !this.supported) return;
    run("terminal.select", { terminal: this.terminal, at: "cursor" });
  }

  readSelection() {
    if (!this.terminal) return null;
    const term = terminals().find((t) => t.address === this.terminal);
    return term?.selection ?? focused()?.selection ?? null;
  }

  getRowInfo(row) {
    if (!this.terminal) return { total: 1, cols: [] };
    const safeRow = Math.max(0, row);
    const data = terminalRows(this.terminal, safeRow, 1);
    if (!data) return { total: this.totalRows ?? 1, cols: [] };
    this.totalRows = Math.max(1, data.total);
    const cols = data.rows?.[0] ? rowCellsToCols(data.rows[0].cells) : [];
    return { total: this.totalRows, cols };
  }

  getTotalRows() {
    if (!this.terminal) return 1;
    const data = terminalRows(this.terminal, 0, 1);
    if (data) this.totalRows = Math.max(1, data.total);
    return this.totalRows ?? 1;
  }

  ensureCursor() {
    if (this.cursor) return this.cursor;
    const sel = this.readSelection();
    if (sel?.end) {
      this.cursor = { row: sel.end.row, col: sel.end.col };
      return this.cursor;
    }
    const total = this.getTotalRows();
    this.cursor = { row: Math.max(0, total - 1), col: 0 };
    return this.cursor;
  }

  applySelection() {
    if (!this.terminal || !this.cursor || !this.supported) return;
    if (this.mode === "normal") {
      run("terminal.select", {
        terminal: this.terminal,
        at: this.cursor,
        to: this.cursor,
        mode: "cell",
      });
    } else if (this.mode === "visual") {
      run("terminal.select", {
        terminal: this.terminal,
        at: this.anchor ?? this.cursor,
        to: this.cursor,
        mode: "cell",
      });
    } else if (this.mode === "line") {
      run("terminal.select", {
        terminal: this.terminal,
        at: this.anchor ?? this.cursor,
        to: this.cursor,
        mode: "line",
      });
    }
  }

  moveTo(row, col) {
    const total = this.getTotalRows();
    const clampedRow = Math.max(0, Math.min(total - 1, row));
    const { cols } = this.getRowInfo(clampedRow);
    const maxCol = Math.max(0, cols.length - 1);
    const clampedCol = Math.max(0, Math.min(maxCol, col));
    this.cursor = { row: clampedRow, col: clampedCol };
    this.applySelection();
  }

  moveWordForward(toEnd = false) {
    const cur = this.ensureCursor();
    const total = this.getTotalRows();
    let row = cur.row;
    let col = cur.col;

    for (let hop = 0; hop < 64 && row < total; hop++) {
      const { cols } = this.getRowInfo(row);
      const len = cols.length;
      if (toEnd) {
        let i = col + 1;
        while (i < len && isSpace(cols[i])) i++;
        if (i < len) {
          const cls = charClass(cols[i]);
          while (i + 1 < len && charClass(cols[i + 1]) === cls) i++;
          this.moveTo(row, i);
          return;
        }
      } else {
        let i = col;
        if (hop === 0 && i < len) {
          const cls = charClass(cols[i]);
          if (cls !== 0) {
            while (i < len && charClass(cols[i]) === cls) i++;
          }
        }
        while (i < len && isSpace(cols[i])) i++;
        if (i < len) {
          this.moveTo(row, i);
          return;
        }
      }
      row++;
      col = 0;
    }
    this.moveTo(total - 1, 0);
  }

  moveWordBackward() {
    const cur = this.ensureCursor();
    let row = cur.row;
    let col = cur.col;

    for (let hop = 0; hop < 64 && row >= 0; hop++) {
      const { cols } = this.getRowInfo(row);
      let i = hop === 0 ? col - 1 : cols.length - 1;
      while (i >= 0 && isSpace(cols[i])) i--;
      if (i >= 0) {
        const cls = charClass(cols[i]);
        while (i > 0 && charClass(cols[i - 1]) === cls) i--;
        this.moveTo(row, i);
        return;
      }
      row--;
    }
    this.moveTo(0, 0);
  }

  yankAndClose() {
    if (this.terminal) {
      if (this.mode === "normal" && this.supported) {
        // Copying without visual mode selects the current line before copying.
        const cur = this.ensureCursor();
        run("terminal.select", { terminal: this.terminal, at: cur, to: cur, mode: "line" });
      }
      run("terminal.copy");
      if (hasCommand("terminal.clear_selection")) run("terminal.clear_selection", { terminal: this.terminal });
    }
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  cancelAndClose() {
    if (this.terminal && hasCommand("terminal.clear_selection")) {
      run("terminal.clear_selection", { terminal: this.terminal });
    }
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  handleKey(e, cx) {
    const raw = e.key ?? "";
    const lower = raw.toLowerCase();
    if (MODIFIER_KEYS.has(lower)) return;

    const shift = Boolean(e.modifiers?.shift);
    const ctrl = Boolean(e.modifiers?.control);
    const alt = Boolean(e.modifiers?.alt);
    const cmd = Boolean(e.modifiers?.platform);

    if (alt || cmd) return;

    cx.stop_propagation();

    // Older Herdr has no terminal selection API: keep only copy/close/search.
    if (!this.supported) {
      if (lower === "escape" || lower === "q") { this.cancelAndClose(); return; }
      if (lower === "enter" || (lower === "y" && !shift)) { this.yankAndClose(); return; }
      if (raw === "/") { this.cancelAndClose(); run("terminal.search"); return; }
      return;
    }

    if (lower === "escape") {
      this.pendingG = false;
      if (this.mode !== "normal") {
        this.mode = "normal";
        this.anchor = null;
        this.applySelection();
        cx.notify();
      } else {
        this.cancelAndClose();
      }
      return;
    }

    if (ctrl) {
      this.pendingG = false;
      const cur = this.ensureCursor();
      if (lower === "c") {
        this.cancelAndClose();
        return;
      }
      if (lower === "u") {
        this.moveTo(cur.row - 15, cur.col);
        cx.notify();
        return;
      }
      if (lower === "d") {
        this.moveTo(cur.row + 15, cur.col);
        cx.notify();
        return;
      }
      if (lower === "b") {
        this.moveTo(cur.row - 30, cur.col);
        cx.notify();
        return;
      }
      if (lower === "f") {
        this.moveTo(cur.row + 30, cur.col);
        cx.notify();
        return;
      }
      return;
    }

    const cur = this.ensureCursor();
    const upper = shift || (raw.length === 1 && raw >= "A" && raw <= "Z");

    if (this.pendingG) {
      this.pendingG = false;
      if (lower === "g" && !upper) {
        this.moveTo(0, 0);
        cx.notify();
        return;
      }
    }

    if (lower === "q" && !upper) {
      this.cancelAndClose();
      return;
    }

    if (lower === "enter" || (lower === "y" && !upper)) {
      this.yankAndClose();
      return;
    }

    if (raw === "/") {
      this.cancelAndClose();
      run("terminal.search");
      return;
    }

    if (lower === "v" && !upper) {
      if (this.mode === "visual") {
        this.mode = "normal";
        this.anchor = null;
      } else {
        this.mode = "visual";
        this.anchor = { ...cur };
      }
      this.applySelection();
      cx.notify();
      return;
    }

    if (lower === "v" && upper) {
      if (this.mode === "line") {
        this.mode = "normal";
        this.anchor = null;
      } else {
        this.mode = "line";
        this.anchor = { ...cur };
      }
      this.applySelection();
      cx.notify();
      return;
    }

    if (lower === "o" && !upper && this.mode !== "normal" && this.anchor) {
      const prev = this.anchor;
      this.anchor = { ...cur };
      this.cursor = { ...prev };
      this.applySelection();
      cx.notify();
      return;
    }

    if (lower === "h" || lower === "left") {
      this.moveTo(cur.row, cur.col - 1);
    } else if (lower === "l" || lower === "right") {
      this.moveTo(cur.row, cur.col + 1);
    } else if (lower === "k" || lower === "up") {
      this.moveTo(cur.row - 1, cur.col);
    } else if (lower === "j" || lower === "down") {
      this.moveTo(cur.row + 1, cur.col);
    } else if (lower === "pageup") {
      this.moveTo(cur.row - 30, cur.col);
    } else if (lower === "pagedown") {
      this.moveTo(cur.row + 30, cur.col);
    } else if (raw === "0" || lower === "home") {
      this.moveTo(cur.row, 0);
    } else if (raw === "^" || (raw === "6" && shift)) {
      const { cols } = this.getRowInfo(cur.row);
      this.moveTo(cur.row, firstNonBlankCol(cols));
    } else if (raw === "$" || (raw === "4" && shift) || lower === "end") {
      const { cols } = this.getRowInfo(cur.row);
      this.moveTo(cur.row, lastNonBlankCol(cols));
    } else if (lower === "w" && !upper) {
      this.moveWordForward(false);
    } else if (lower === "e" && !upper) {
      this.moveWordForward(true);
    } else if (lower === "b" && !upper) {
      this.moveWordBackward();
    } else if (lower === "g" && !upper) {
      this.pendingG = true;
    } else if (lower === "g" && upper) {
      const total = this.getTotalRows();
      this.moveTo(total - 1, 0);
    } else {
      return;
    }
    cx.notify();
  }

  render() {
    const t = theme();
    if (!this.cursor) {
      const sel = this.readSelection();
      if (sel?.end) this.cursor = { row: sel.end.row, col: sel.end.col };
    }

    const badgeText = !this.supported
      ? "COPY (LIMITED)"
      : this.mode === "visual" ? "VISUAL" : this.mode === "line" ? "VISUAL LINE" : "COPY MODE";
    const badgeBg = !this.supported ? t.muted : this.mode === "normal" ? t.accent : t.working;
    const posLabel = this.cursor ? `L${this.cursor.row + 1}:${this.cursor.col + 1}` : "";

    return h_flex()
      .id("copy-mode")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.handleKey(e, cx))
      .size_full()
      .px(12)
      .gap(10)
      .items_center()
      .justify_between()
      .bg(t.popover)
      .text_size(11.5)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .px(6)
              .py(1)
              .rounded(4)
              .bg(badgeBg)
              .text_color(t.accent_foreground)
              .font_semibold()
              .text_size(11)
              .child(badgeText),
          )
          .when(this.supported, (el) => el
            .child(div().text_color(t.muted).child("hjkl / wbe / 0^$ / gg G / ^u ^d"))
            .child(div().text_color(t.accent).child("v/V"))
            .child(div().text_color(t.muted).child("select"))
            .child(div().text_color(t.accent).child("y/Enter"))
            .child(div().text_color(t.muted).child("yank"))
            .child(div().text_color(t.accent).child("/"))
            .child(div().text_color(t.muted).child("search")))
          .when(!this.supported, (el) => el
            .child(div().text_color(t.muted).child("Herdr 0.1.20 adds navigation · select with mouse, y/Enter copies the selection"))
            .child(div().text_color(t.accent).child("/"))
            .child(div().text_color(t.muted).child("search"))),
      )
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .when(Boolean(posLabel), (el) => el.child(div().text_color(t.dim).child(posLabel)))
          .child(div().text_color(t.dim).child("q / Esc exit")),
      );
  }
}
