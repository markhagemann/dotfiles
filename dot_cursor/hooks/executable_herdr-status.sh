#!/usr/bin/env bash
# Emit OSC 7501 status updates to the parent herdr-core PTY when Cursor CLI runs inside Herdr.
set -euo pipefail

# Always return valid JSON on stdout so Cursor hooks never treat this as an error.
printf '{}\n'

# No-op outside herdr-core terminals (for example, Cursor Desktop IDE or plain shells).
[ -n "${HC_TERMINAL_ID:-}" ] || exit 0

state="${1:-idle}"
case "$state" in
  idle|working|done|blocked|error) ;;
  *) state="idle" ;;
esac

tty_path=""
if [ -w /dev/tty ]; then
  tty_path="/dev/tty"
else
  pid=$$
  while [ -n "$pid" ] && [ "$pid" -gt 1 ]; do
    t=$(ps -o tty= -p "$pid" 2>/dev/null | tr -d ' ')
    if [ -n "$t" ] && [ "$t" != "??" ] && [ -w "/dev/$t" ]; then
      tty_path="/dev/$t"
      break
    fi
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
  done
fi

if [ -n "$tty_path" ]; then
  printf '\033]7501;state=%s:app=cursor\007' "$state" > "$tty_path" 2>/dev/null || true
fi

exit 0
