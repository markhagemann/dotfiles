// Herdr compatibility layer.
// Works with the 0.1.20 mod API and with older releases that lack
// `checking`, `layoutOptions`, `terminalRows` and a few commands.
import * as herdr from "herdr";

let commandNames = null;

/** True for a command this Herdr knows about. */
export function hasCommand(name) {
  if (!commandNames) {
    try {
      commandNames = new Set(herdr.commands().map((c) => c.name));
    } catch (_) {
      commandNames = new Set();
    }
  }
  return commandNames.has(name);
}

function versionAtLeast(min) {
  try {
    const cur = String(herdr.updates().app.version).split(".").map(Number);
    const want = min.split(".").map(Number);
    for (let i = 0; i < want.length; i++) {
      const a = cur[i] ?? 0;
      const b = want[i] ?? 0;
      if (a !== b) return a > b;
    }
    return true;
  } catch (_) {
    return false;
  }
}

/** True while `herdr-app check` loads this mod. 0.1.20 exports this;
 *  older releases have no window during a check, which is the same signal. */
export function checking() {
  if (typeof herdr.checking === "function") return herdr.checking();
  try {
    return herdr.window() == null;
  } catch (_) {
    return false;
  }
}

/** The active layout's option values. 0.1.20 applies them itself; older
 *  releases fall back to the layout's declared defaults plus settings.json. */
export function layoutOptions() {
  if (typeof herdr.layoutOptions === "function") return herdr.layoutOptions();
  const values = {
    sidebar_button: "rail",
    space_marks: "color",
    helpers: "show",
  };
  try {
    const declared = herdr.layout()?.options;
    for (const [key, spec] of Object.entries(declared ?? {})) {
      if (spec && typeof spec === "object" && spec.default !== undefined) values[key] = spec.default;
    }
  } catch (_) {}
  try {
    const name = herdr.shared("layout");
    const stored = herdr.settings()?.layouts?.[name];
    if (stored && typeof stored === "object") Object.assign(values, stored);
  } catch (_) {}
  return values;
}

/** Rows from an attached terminal view (0.1.20), or null when unsupported. */
export function terminalRows(terminal, from, count) {
  if (typeof herdr.terminalRows === "function") return herdr.terminalRows(terminal, from, count);
  return null;
}

/** Whether terminal selection commands and row reads exist (copy-mode). */
export function supportsTerminalSelection() {
  return hasCommand("terminal.select") && hasCommand("terminal.clear_selection") && typeof herdr.terminalRows === "function";
}

/** The window's `visible` flag; older releases don't report it, so assume visible. */
export function windowVisible() {
  try {
    return herdr.window()?.visible ?? true;
  } catch (_) {
    return true;
  }
}

/** Send keys to a terminal. Uses `terminal.send_key` (0.1.20) or `hc keys`. */
export function sendKey(keys, terminal) {
  if (hasCommand("terminal.send_key")) {
    herdr.run("terminal.send_key", { keys, ...(terminal ? { terminal } : {}) });
    return true;
  }
  if (!terminal) return false;
  herdr.hc(["keys", terminal, keys]).catch((error) => {
    herdr.notify({ title: "Could not send key", body: String(error), level: "error" });
  });
  return true;
}

/** Open machine management. 0.1.20 has Settings → Machines; older
 *  releases open the Add a machine dialog instead. */
export function openMachines() {
  if (versionAtLeast("0.1.20")) herdr.run("app.settings", { section: "machines" });
  else herdr.run("mod.open", { name: "machine-add" });
}

export function notifyUnsupported(what) {
  try {
    herdr.notify({
      title: `${what} needs Herdr 0.1.20`,
      body: `This window runs Herdr ${herdr.updates().app.version}.`,
      level: "warning",
    });
  } catch (_) {}
}
