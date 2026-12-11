#!/bin/sh
# Sucht das erste Gerät mit Aufnahme (USB-Mikrofon) und macht es zum Mikrofon der Box.
# Läuft beim Start und jedes Mal, wenn ein USB-Gerät mit Ton eingesteckt oder abgezogen wird (udev).
OUT=${KB_MIC_OUT:-/etc/alsa/kinderbox-mic.conf}; P=${KB_ASOUND:-/proc/asound}
CARD=""
for d in "$P"/card[0-9]*; do
  [ -d "$d" ] || continue
  [ "$(cat "$d/id" 2>/dev/null)" = Loopback ] && continue
  if ls "$d" 2>/dev/null | grep -q 'c$'; then CARD="$(cat "$d/id")"; [ -e "$d/usbid" ] && break; fi
done
mkdir -p "$(dirname "$OUT")"
if [ -n "$CARD" ]; then
  NEW="pcm.kbmic { type plug; slave.pcm \"hw:CARD=$CARD,DEV=0\" }"
else
  NEW='pcm.kbmic { type plug; slave.pcm "null" }'
fi
[ "$(cat "$OUT" 2>/dev/null)" = "$NEW" ] || { echo "$NEW" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"; logger -t kinderbox "Mikrofon: ${CARD:-keins}" 2>/dev/null || true; }
