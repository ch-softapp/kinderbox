#!/bin/sh
# Ton-Brücke fürs HDMI-Display: HDMI kann nur EIN Programm gleichzeitig abspielen.
# Alle Programme (Hörspiele, Spiele, Ansagen) mischen in die Loopback-Karte; hier wird der fertige Mix ans Display gereicht.
H=""
for d in /proc/asound/card[0-9]*; do id="$(cat "$d/id" 2>/dev/null)"; case "$id" in vc4hdmi|vc4hdmi0) H="$id";; esac; done
[ -n "$H" ] || { echo "Kein HDMI-Tonausgang gefunden"; exit 0; }
[ -d /proc/asound/Loopback ] || modprobe snd-aloop index=7 pcm_substreams=1 2>/dev/null || true
exec /usr/bin/alsaloop -C hw:CARD=Loopback,DEV=1,SUBDEV=0 -P "hdmi:CARD=$H,DEV=0" -f S16_LE -r 48000 -c 2 -t 80000
