import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, terminals, focused, hc, nextCommand, notify, run, openOverlay, theme, window, shared, setShared, layout, settings, knownAgents } from "herdr";
import { checking } from "./compat.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";

// `key` is the name `knownAgents()` reports; `cmd` is the fallback program.
const PANEL_AGENTS = [
  { id: "cursor", key: "cursor", label: "Cursor", cmd: "cursor-agent", icon: "icons/cursor.svg", tint: true, width: 76 },
  { id: "claude", key: "claude", label: "Claude", cmd: "claude", icon: "icons/claude.svg", tint: false, width: 78 },
  { id: "opencode", key: "opencode", label: "OpenCode", cmd: "opencode", icon: "icons/opencode.svg", tint: false, width: 86 },
];

const quoteArg = (s) => /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, "'\\''")}'`;
const commandLine = (argv) => (argv?.length ? argv : []).map(quoteArg).join(" ");

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

function slotContent(agentId, address) {
  return address
    ? { terminal: address }
    : { mod: "agent-panel-slot", props: { agent: agentId } };
}

function panelTerminalMap(allTerminals, pending = null) {
  const byAddr = new Map(allTerminals.map(t => [t.address, t]));
  const live = new Set(allTerminals.filter(t => t.state === "live").map(t => t.address));
  const raw = shared("agentPanel.terminals");
  const map = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, addr] of Object.entries(raw)) {
      if (typeof addr === "string" && live.has(addr)) map[k] = addr;
    }
  }
  // Keep recently spawned terminals until Herdr's terminals() snapshot catches up.
  if (pending) {
    const now = Date.now();
    for (const [k, entry] of pending.entries()) {
      const seen = byAddr.get(entry.address);
      if (seen) {
        pending.delete(k);
        if (seen.state === "live") map[k] = entry.address;
      } else if (now - entry.at < 5000) {
        map[k] = entry.address;
      } else {
        pending.delete(k);
      }
    }
  }
  // Recover live panel terminals by core label across restarts.
  for (const term of allTerminals) {
    if (term.state !== "live") continue;
    const agent = term.labels?.["herdr.agent_panel"];
    const spaceId = term.labels?.["herdr.agent_panel_space"];
    if (!agent || !spaceId) continue;
    const key = `${spaceId}:${agent}`;
    if (!map[key]) map[key] = term.address;
  }
  return map;
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.spawning = new Set();
    this.pending = new Map();
    this.lastActionAt = 0;
    this.lastNavAt = 0;
    this.lastTabPane = null;
    this.lastLayoutSig = null;
    this.tabZoomHidPanel = null;

    try {
      const cached = JSON.parse(localStorage.getItem("agentInfo") ?? "null");
      this.agentInfo = cached && typeof cached === "object" && !Array.isArray(cached) ? cached : null;
    } catch {
      this.agentInfo = null;
    }

    if (!checking()) {
      cx.spawn(async cx => {
        for (;;) {
          const command = await nextCommand();
          if (command === "go_left") this.go("left", cx);
          else if (command === "go_down") this.go("down", cx);
          else if (command === "go_up") this.go("up", cx);
          else if (command === "go_right") this.go("right", cx);
          else if (command === "toggle_cursor") this.toggleAgent(spaces().find(s => s.active), "cursor", cx);
          else if (command === "toggle_claude") this.toggleAgent(spaces().find(s => s.active), "claude", cx);
          else if (command === "toggle_opencode") this.toggleAgent(spaces().find(s => s.active), "opencode", cx);
        }
      });
      this.refreshAgentInfo(cx);
      cx.timer.every(300000, cx => this.refreshAgentInfo(cx));
    }
  }

  // Which of PANEL_AGENTS this machine can actually run. Cached so the first
  // frame after a restart doesn't flash buttons that are about to disappear.
  refreshAgentInfo(cx) {
    cx.spawn(async cx => {
      try {
        const list = await knownAgents();
        const info = {};
        for (const agent of list) {
          info[agent.key] = {
            installed: Boolean(agent.installed),
            run: Array.isArray(agent.run) ? agent.run : null,
          };
        }
        const before = JSON.stringify(this.agentInfo);
        this.agentInfo = info;
        if (JSON.stringify(info) !== before) {
          try { localStorage.setItem("agentInfo", JSON.stringify(info)); } catch {}
          this.lastLayoutSig = null;
          cx.notify();
        }
      } catch {
        // An older core can't answer: keep the cached (or all) buttons.
      }
    });
  }

  availableAgents() {
    if (!this.agentInfo) return PANEL_AGENTS;
    return PANEL_AGENTS.filter(a => this.agentInfo[a.key]?.installed);
  }

  activePanelTerminal(root) {
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    if (!panel || panel.hidden || !body) return null;
    const child = (body.children ?? []).find(c => c.id === body.active);
    const addr = child?.content?.terminal ?? null;
    if (!addr) return null;
    return terminals().some(t => t.state === "live" && t.address === addr) ? addr : null;
  }

  go(direction, cx) {
    if (checking()) return;
    const focus = focused();
    const root = layout();
    const space = spaces().find(s => s.active);
    const activeTab = space?.tabs?.find(t => t.active);
    const tabPanes = activeTab ? panes().filter(p => p.tab === activeTab.id) : [];
    // Focused in the right-side agent panel (not a model pane in the active tab).
    const inTab = Boolean(focus?.pane && tabPanes.some(p => p.pane === focus.pane));
    if (!inTab) {
      if (direction === "left" && tabPanes.length > 0) {
        const main = findNode(root, "main");
        if (main?.hidden) this.unzoomPanel(root);
        const target = tabPanes.find(p => p.pane === this.lastTabPane) ?? tabPanes[tabPanes.length - 1];
        if (target?.pane) {
          if (main?.hidden) cx.timer.after(40, () => run("pane.focus", { pane: target.pane }));
          else run("pane.focus", { pane: target.pane });
        }
      }
      return;
    }

    this.lastTabPane = focus.pane;

    if (direction === "right") {
      const panelTerm = this.activePanelTerminal(root);
      if (panelTerm) {
        if (tabPanes.length <= 1) {
          run("pane.focus", { terminal: panelTerm });
          return;
        }
        const prevPane = focus.pane;
        run("pane.go", { direction: "right" });
        cx.timer.after(30, () => {
          if (focused()?.pane === prevPane) {
            run("pane.focus", { terminal: panelTerm });
          }
        });
        return;
      }
    }

    run("pane.go", { direction });
  }

  handleNavAction(cx) {
    const nav = shared("agentPanel.nav");
    if (!nav || typeof nav !== "object" || !nav.at || nav.at <= this.lastNavAt) return;
    this.lastNavAt = nav.at;
    if (nav.direction) this.go(nav.direction, cx);
  }

  savePanel(spaceId, value) {
    const panels = savedPanels();
    if (checking() || panels[spaceId] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [spaceId]: value }));
  }

  unzoomPanel(root, { hidePanel = false } = {}) {
    if (checking() || !root) return false;
    const next = JSON.parse(JSON.stringify(root));
    const main = findNode(next, "main");
    const panel = findNode(next, "panel");
    if (!main?.hidden || !panel) return false;

    const backup = shared("agentPanel.zoomBackup");
    main.hidden = false;
    panel.size = backup?.size ?? { px: 731 };
    panel.max = backup?.max ?? 1000;
    if (hidePanel) panel.hidden = true;
    setShared("agentPanel.zoomBackup", null);
    setShared("agentPanel.zoomed", null);
    this.lastLayoutSig = null;
    run("layout.set", { layout: next });
    return true;
  }

  toggleZoom(space, { pane: hintPane = null, terminal: hintTerminal = null } = {}, cx) {
    if (checking() || !space) return;
    const root = layout();
    const main = findNode(root, "main");
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const panelTerm = this.activePanelTerminal(root);

    // 1. Currently zoomed into the right-side agent panel -> restore split with main.
    if (main?.hidden) {
      this.unzoomPanel(root);
      if (panelTerm) cx.timer.after(40, () => run("pane.focus", { terminal: panelTerm }));
      return;
    }

    const activeTab = space.tabs?.find(t => t.active);
    const tabPanes = activeTab ? panes().filter(p => p.tab === activeTab.id) : [];
    const focus = focused();
    const effectivePane = hintPane ?? focus?.pane ?? null;
    const effectiveTerm = hintTerminal ?? focus?.terminal ?? null;
    const inTab = Boolean(effectivePane && tabPanes.some(p => p.pane === effectivePane));

    // 2. Focused inside the right-side agent panel -> zoom panel to full sheet width.
    if (!inTab && panel && !panel.hidden && (panelTerm === effectiveTerm || !effectivePane)) {
      const next = JSON.parse(JSON.stringify(root));
      const nextMain = findNode(next, "main");
      const nextPanel = findNode(next, "panel");
      if (!nextMain || !nextPanel) return;
      setShared("agentPanel.zoomBackup", { size: nextPanel.size ?? { px: 731 }, max: nextPanel.max ?? 1000 });
      nextMain.hidden = true;
      delete nextPanel.size;
      delete nextPanel.max;
      setShared("agentPanel.zoomed", "panel");
      this.lastLayoutSig = null;
      run("layout.set", { layout: next });
      if (panelTerm) cx.timer.after(40, () => run("pane.focus", { terminal: panelTerm }));
      return;
    }

    // 3. Focused on a tab pane inside main.
    const target = tabPanes.find(p => p.pane === effectivePane) ?? tabPanes.find(p => p.focused) ?? tabPanes[0];
    if (!target) return;

    const isPaneZoomed = Boolean(target.zoomed);
    const didHidePanel = Boolean(this.tabZoomHidPanel && this.tabZoomHidPanel.spaceId === space.id);

    if (isPaneZoomed || didHidePanel) {
      if (isPaneZoomed) run("pane.zoom", { pane: target.pane });
      if (didHidePanel) {
        const restoreAgent = this.tabZoomHidPanel.agentId;
        this.tabZoomHidPanel = null;
        this.lastLayoutSig = null;
        this.applyPanel(layout(), space.id, panelTerminalMap(terminals(), this.pending), { hidden: false, active: restoreAgent });
      }
      setShared("agentPanel.zoomed", null);
      cx.timer.after(40, () => run("pane.focus", { pane: target.pane }));
      return;
    }

    const hasPanel = Boolean(panel && !panel.hidden);
    if (tabPanes.length <= 1 && !hasPanel) return;
    if (tabPanes.length > 1) run("pane.zoom", { pane: target.pane });
    if (hasPanel) {
      this.tabZoomHidPanel = { spaceId: space.id, agentId: body?.active ?? "cursor", paneId: target.pane };
      this.lastLayoutSig = null;
      run("layout.hide", { id: "panel" });
      setShared("agentPanel.zoomed", "tab");
    }
    cx.timer.after(40, () => run("pane.focus", { pane: target.pane }));
  }

  applyPanel(root, spaceId, map, { hidden, active, restoreMain = false } = {}) {
    if (checking() || !root) return false;
    const next = JSON.parse(JSON.stringify(root));
    const main = findNode(next, "main");
    const panel = findNode(next, "panel");
    const body = findNode(next, "panel-body");
    if (!panel || !body) return false;

    let changed = false;
    if (restoreMain && main?.hidden) {
      const backup = shared("agentPanel.zoomBackup");
      main.hidden = false;
      panel.size = backup?.size ?? { px: 731 };
      panel.max = backup?.max ?? 1000;
      setShared("agentPanel.zoomBackup", null);
      setShared("agentPanel.zoomed", null);
      changed = true;
    }
    if (typeof hidden === "boolean" && Boolean(panel.hidden) !== hidden) {
      panel.hidden = hidden;
      changed = true;
    }
    if (active && body.active !== active) {
      body.active = active;
      changed = true;
    }
    // The agent panel predates OpenCode: give any newly supported agent a slot
    // even when the layout file has none.
    body.children = body.children ?? [];
    for (const agent of PANEL_AGENTS) {
      if (!body.children.some(c => c.id === agent.id)) {
        body.children.push({ id: agent.id, type: "block", content: slotContent(agent.id, null) });
        changed = true;
      }
    }
    const avail = this.availableAgents();
    if (avail.length && !avail.some(a => a.id === body.active) && !avail.some(a => a.id === active)) {
      body.active = avail.find(a => Boolean(spaceId && map[`${spaceId}:${a.id}`]))?.id ?? avail[0].id;
      changed = true;
    }
    for (const agent of PANEL_AGENTS) {
      const child = (body.children ?? []).find(c => c.id === agent.id);
      if (!child) continue;
      const addr = spaceId ? map[`${spaceId}:${agent.id}`] ?? null : null;
      const want = slotContent(agent.id, addr);
      if (JSON.stringify(child.content) !== JSON.stringify(want)) {
        child.content = want;
        changed = true;
      }
    }
    if (!changed) return false;

    const sig = JSON.stringify({
      mainHidden: Boolean(main?.hidden),
      hidden: Boolean(panel.hidden),
      active: body.active,
      slots: (body.children ?? []).map(c => [c.id, c.content]),
    });
    if (sig === this.lastLayoutSig) return false;
    this.lastLayoutSig = sig;
    run("layout.set", { layout: next });
    return true;
  }

  resolveCwd(space) {
    const focus = focused();
    if (focus?.space === space.id && focus.cwd) return focus.cwd;
    const tabIds = new Set((space.tabs ?? []).map(t => t.id));
    const pane = panes().find(p => tabIds.has(p.tab) && p.cwd);
    return pane?.cwd || space.folder || null;
  }

  focusPanelTerminal(address, agentId, cx, attempts = 30, settled = false) {
    if (checking() || !address || attempts <= 0) return;
    cx.timer.after(50, cx => {
      const term = terminals().find(t => t.address === address);
      if (term && term.state !== "live") return;
      const root = layout();
      const panel = findNode(root, "panel");
      const body = findNode(root, "panel-body");
      const child = (body?.children ?? []).find(c => c.id === agentId);
      const mounted = Boolean(
        term?.state === "live" &&
        panel && !panel.hidden &&
        body?.active === agentId &&
        child?.content?.terminal === address
      );
      if (!mounted) {
        this.focusPanelTerminal(address, agentId, cx, attempts - 1, false);
        return;
      }
      if (!settled) {
        this.focusPanelTerminal(address, agentId, cx, attempts - 1, true);
        return;
      }
      run("pane.focus", { terminal: address });
    });
  }

  openAgent(space, agentId, cx, { restart = false } = {}) {
    if (checking() || !space) return;
    const agent = PANEL_AGENTS.find(a => a.id === agentId);
    if (!agent) return;
    const info = this.agentInfo?.[agent.key];
    const key = `${space.id}:${agent.id}`;
    const map = panelTerminalMap(terminals(), this.pending);
    const existing = map[key] ?? null;
    if (this.agentInfo && info && !info.installed && !existing) {
      notify({ title: `${agent.label} is not installed`, body: `Install it, or add it to programs.json.`, level: "warning" });
      return;
    }

    this.tabZoomHidPanel = null;
    if (shared("agentPanel.zoomed") === "tab") setShared("agentPanel.zoomed", null);
    this.savePanel(space.id, agent.id);
    this.lastLayoutSig = null;

    if (existing && !restart) {
      this.applyPanel(layout(), space.id, map, { hidden: false, active: agent.id });
      this.focusPanelTerminal(existing, agent.id, cx);
      return;
    }

    if (this.spawning.has(key)) {
      this.applyPanel(layout(), space.id, map, { hidden: false, active: agent.id });
      return;
    }

    this.spawning.add(key);
    this.pending.delete(key);
    const nextMap = { ...map };
    delete nextMap[key];
    setShared("agentPanel.terminals", nextMap);
    setShared("agentPanel.busy", key);
    this.applyPanel(layout(), space.id, nextMap, { hidden: false, active: agent.id });

    const cwd = this.resolveCwd(space);
    const machine = space.machine ?? null;
    const command = commandLine(info?.run?.length ? info.run : [agent.cmd]);
    const launchCmd = agent.id === "cursor"
      ? `printf '\\033]7501;state=idle:app=cursor\\007'; exec ${command}`
      : `exec ${command}`;
    // /bin/sh exists on Linux and macOS; /bin/zsh does not on NixOS.
    const shell = ["sh", "-lc", launchCmd];

    cx.spawn(async cx => {
      try {
        if (restart && existing) {
          try { await hc(["kill", existing]); } catch {}
        }
        const args = [
          "run", "--json", "--bg", "--rm", "--no-parent",
          "--label", `herdr.agent_panel=${agent.id}`,
          "--label", `herdr.agent_panel_space=${space.id}`,
        ];
        if (machine) args.push("--on", machine);
        if (cwd) args.push("--cwd", cwd);
        args.push("--", ...shell);

        const res = await hc(args);
        if (res.code !== 0) {
          notify({
            title: `Could not start ${agent.label}`,
            body: (res.stderr || res.stdout || "").trim() || `Command "${agent.cmd}" failed`,
            level: "error",
          });
          return;
        }
        const { address } = JSON.parse(res.stdout);
        this.pending.set(key, { address, at: Date.now() });
        const latest = panelTerminalMap(terminals(), this.pending);
        latest[key] = address;
        setShared("agentPanel.terminals", latest);
        this.lastLayoutSig = null;

        const currentSpace = spaces().find(s => s.active);
        if (currentSpace?.id === space.id) {
          this.applyPanel(layout(), space.id, latest, { hidden: false, active: agent.id });
          this.focusPanelTerminal(address, agent.id, cx);
        }
      } catch (err) {
        notify({ title: `Could not start ${agent.label}`, body: String(err), level: "error" });
      } finally {
        this.spawning.delete(key);
        if (shared("agentPanel.busy") === key) setShared("agentPanel.busy", null);
        cx.notify();
      }
    });
  }

  hidePanel(space) {
    if (space) this.savePanel(space.id, null);
    this.tabZoomHidPanel = null;
    if (shared("agentPanel.zoomed") === "tab") setShared("agentPanel.zoomed", null);
    this.lastLayoutSig = null;
    const root = layout();
    const restoredMain = this.unzoomPanel(root, { hidePanel: true });
    if (!restoredMain) run("layout.hide", { id: "panel" });
    // If focus was inside the hidden panel, return focus to the active tab.
    const activeTab = space?.tabs?.find(t => t.active);
    const tabPanes = activeTab ? panes().filter(p => p.tab === activeTab.id) : [];
    const focus = focused();
    const inTab = Boolean(focus?.pane && tabPanes.some(p => p.pane === focus.pane));
    if (!inTab && tabPanes.length > 0) {
      const target = tabPanes.find(p => p.pane === this.lastTabPane) ?? tabPanes[tabPanes.length - 1];
      if (target?.pane) run("pane.focus", { pane: target.pane });
    }
  }

  toggleAgent(space, agentId, cx) {
    if (checking() || !space) return;
    const root = layout();
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const on = panel && !panel.hidden && body?.active === agentId;
    if (on) this.hidePanel(space);
    else this.openAgent(space, agentId, cx);
  }

  handlePanelAction(space, cx) {
    const action = shared("agentPanel.action");
    if (!action || typeof action !== "object" || !action.at || action.at <= this.lastActionAt) return;
    this.lastActionAt = action.at;
    const targetSpace = spaces().find(s => s.id === action.space) ?? space;
    if (action.type === "close") {
      this.hidePanel(targetSpace);
    } else if (action.type === "toggle") {
      this.toggleAgent(targetSpace, action.agent, cx);
    } else if (action.type === "focus") {
      if (targetSpace && !targetSpace.active) {
        this.savePanel(targetSpace.id, action.agent);
        run("space.select", { id: targetSpace.id });
        cx.timer.after(50, cx => {
          const fresh = spaces().find(s => s.id === targetSpace.id) ?? targetSpace;
          this.openAgent(fresh, action.agent, cx, { restart: false });
        });
      } else {
        this.openAgent(targetSpace, action.agent, cx, { restart: false });
      }
    } else if (action.type === "start") {
      this.openAgent(targetSpace, action.agent, cx, { restart: false });
    } else if (action.type === "restart") {
      this.openAgent(targetSpace, action.agent, cx, { restart: true });
    } else if (action.type === "zoom") {
      this.toggleZoom(targetSpace, action, cx);
    }
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  syncPanel(root, space, panel, body, map) {
    if (checking() || !space || !panel || !body) return;
    const now = shownPanel(panel, body);
    const validIds = this.availableAgents().map(a => a.id);

    // Detect if a displayed panel terminal exited; hide panel and clear slot.
    let activeExited = false;
    for (const agent of PANEL_AGENTS) {
      const child = (body.children ?? []).find(c => c.id === agent.id);
      const shownTerm = child?.content?.terminal;
      if (shownTerm && map[`${space.id}:${agent.id}`] !== shownTerm) {
        if (!panel.hidden && body.active === agent.id) activeExited = true;
      }
    }

    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.lastLayoutSig = null;
      this.tabZoomHidPanel = null;
      if (shared("agentPanel.zoomed") === "tab") setShared("agentPanel.zoomed", null);
      const stored = savedPanels()[space.id] ?? null;
      const want = validIds.includes(stored) && map[`${space.id}:${stored}`] ? stored : null;
      if (switching) {
        this.applyPanel(root, space.id, map, { hidden: !want, active: want ?? body.active, restoreMain: true });
        return;
      }
    }

    if (activeExited) {
      this.savePanel(space.id, null);
      this.lastLayoutSig = null;
      this.applyPanel(root, space.id, map, { hidden: true, restoreMain: true });
      return;
    }

    // Keep panel slots synced with live terminals for the active space.
    this.applyPanel(root, space.id, map);

    if (now !== null && validIds.includes(now)) {
      this.savePanel(space.id, now);
    }
  }

  render(cx) {
    const t = theme();
    const panelAgents = this.availableAgents();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const allTerminals = terminals();
    const termMap = panelTerminalMap(allTerminals, this.pending);
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();

    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }

    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28;
    // Keep room for the active tab before giving any of it to the panels.
    const panelWidths = panelAgents.reduce((sum, a) => sum + a.width, 0);
    const iconWidths = panelAgents.length * 32;
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/workspace-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9))
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };

    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    const focus = focused();
    if (focus?.pane && allPanes.some(p => p.pane === focus.pane)) this.lastTabPane = focus.pane;
    this.handlePanelAction(space, cx);
    this.handleNavAction(cx);
    this.syncPanel(root, space, panel, body, termMap);

    const panelButton = (agent) => {
      const on = panel && !panel.hidden && body?.active === agent.id;
      const live = Boolean(space && termMap[`${space.id}:${agent.id}`]);
      const iconEl = agent.tint
        ? svg(agent.icon).size(14).text_color(on ? t.foreground : t.muted)
        : image(agent.icon).size(14);
      return h_flex().id(`panel-${agent.id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(agent.label).when(!panelLabels, el => el.tooltip(agent.label))
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          if (on) this.hidePanel(space);
          else this.openAgent(space, agent.id, cx);
        })
        .child(iconEl)
        .when(panelLabels, el => el.child(agent.label))
        .when(live && !on, el => el.child(div().size(5).rounded(3).bg(t.accent)));
    };

    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .when(true, el => typeof el.on_window_mouse_move === "function"
        ? el.on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
        : el)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item)))
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center().gap(2)
        .when(panelIcons, el => el.children(panelAgents.map(panelButton)))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
