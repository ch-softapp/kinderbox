#!/bin/sh
# Bildschirm-Auflösung dauerhaft festlegen (wird von der Kinderbox über sudo aufgerufen).
# Aufruf: kinderbox-display 1024x600 | auto
set -e
MODE="$1"
echo "$MODE" | grep -Eq '^([0-9]{3,4}x[0-9]{3,4}|auto)$' || { echo "Ungültige Auflösung: $MODE" >&2; exit 2; }
mkdir -p /etc/kinderbox && echo "$MODE" > /etc/kinderbox/display
CMDLINE=/boot/firmware/cmdline.txt; [ -f "$CMDLINE" ] || CMDLINE=/boot/cmdline.txt
[ -f "$CMDLINE" ] || exit 0
OLD="$(cat "$CMDLINE")"; NEW="$(echo "$OLD" | sed -E 's/ ?video=HDMI-A-[12]:[^ ]*//g')"
[ "$MODE" = "auto" ] || NEW="$NEW video=HDMI-A-1:${MODE}@60 video=HDMI-A-2:${MODE}@60"
[ "$NEW" = "$OLD" ] || echo "$NEW" > "$CMDLINE"
echo "Bildschirm: $MODE"
