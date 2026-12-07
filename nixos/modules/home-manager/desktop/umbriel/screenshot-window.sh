#!/usr/bin/env bash
# Capture the focused Umbriel window with grim.
#
# Umbriel has no native window-screenshot action, but `focused-window --json`
# reports the window's layout rectangle (x, y, w, h), which grim can capture.
# Note: this grabs the screen region the window occupies, so anything drawn on
# top of it is included; it does not render the window in isolation.
set -euo pipefail

geom="$(umbriel focused-window --json 2>/dev/null \
  | jq -r 'select(.id != null and .id != "") | "\(.x),\(.y) \(.w)x\(.h)"' || true)"

if [[ -z "$geom" ]]; then
  notify-send "Screenshot" "No focused window to capture"
  exit 1
fi

dir="${XDG_PICTURES_DIR:-$HOME/Pictures}/Screenshots"
mkdir -p "$dir"
file="$dir/Screenshot_$(date +%Y-%m-%d_%H-%M-%S).png"

grim -g "$geom" "$file"
wl-copy <"$file"
notify-send -i "$file" "Screenshot saved" "$file"
