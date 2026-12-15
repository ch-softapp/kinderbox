#!/bin/sh
# Ton-Brücke: Alle Programme (Hörspiele, Spiele, Ansagen) mischen in die Loopback-Karte.
# Hier wird der fertige Mix an das gewählte Ziel gereicht: Display (HDMI), Klinke, USB oder Bluetooth-Kopfhörer.
# Das Ziel schreibt die Kinderbox nach /var/lib/kinderbox/audio-target.conf (Eltern-Seite → System → Ton).
# Ändert es sich (z. B. Kopfhörer verbunden), startet die Brücke mit dem neuen Ziel neu.
# Wartung (läuft als root, kommt mit jedem Update): im Hintergrund, damit der Ton nicht wartet
[ "$(id -u)" = 0 ] && [ -f "$(dirname "$0")/wartung.sh" ] && sh "$(dirname "$0")/wartung.sh" &
DATA="${KB_DATA:-/var/lib/kinderbox}"
TARGET="$DATA/audio-target.conf"
[ -d /proc/asound/Loopback ] || modprobe snd-aloop index=7 pcm_substreams=1 2>/dev/null || true

fallback() { # ohne Zieldatei: wie früher direkt aufs HDMI-Display
  for d in /proc/asound/card[0-9]*; do id="$(cat "$d/id" 2>/dev/null)"; case "$id" in vc4hdmi|vc4hdmi0) echo "hdmi:CARD=$id,DEV=0"; return;; esac; done
  echo "hw:0,0"
}
sum() { [ -f "$TARGET" ] && md5sum "$TARGET" | cut -d' ' -f1 || echo none; }

while true; do
  S="$(sum)"
  if [ -f "$TARGET" ]; then
    ALSA_CONFIG_PATH="/usr/share/alsa/alsa.conf:$TARGET" /usr/bin/alsaloop -C hw:CARD=Loopback,DEV=1,SUBDEV=0 -P kbtarget -f S16_LE -r 48000 -c 2 -t 80000 &
  else
    /usr/bin/alsaloop -C hw:CARD=Loopback,DEV=1,SUBDEV=0 -P "$(fallback)" -f S16_LE -r 48000 -c 2 -t 80000 &
  fi
  PID=$!
  while kill -0 "$PID" 2>/dev/null; do
    sleep 2
    if [ "$(sum)" != "$S" ]; then kill "$PID" 2>/dev/null; break; fi
  done
  wait "$PID" 2>/dev/null
  sleep 1
done
