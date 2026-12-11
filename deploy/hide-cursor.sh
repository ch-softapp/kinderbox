#!/bin/sh
# Blendet den Mauszeiger auf dem Display aus.
# Das Touch-Display bewegt den Zeiger nie, darum bleibt der Startzeiger des Bildschirm-Programms (cage)
# sonst mitten im Bild stehen. Lösung: ein unsichtbares Zeiger-Design für cage.
set -e
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten"; exit 1; }
D=/usr/share/icons/kinderbox-leer/cursors
mkdir -p "$D"
python3 - "$D/left_ptr" <<'PY'
import struct, sys
# Xcursor-Datei: 1×1 Pixel, komplett durchsichtig
img = struct.pack('<9I', 36, 0xfffd0002, 24, 1, 1, 1, 0, 0, 0) + b'\0\0\0\0'
hdr = b'Xcur' + struct.pack('<3I', 16, 0x10000, 1) + struct.pack('<3I', 0xfffd0002, 24, 28)
open(sys.argv[1], 'wb').write(hdr + img)
PY
for n in default arrow top_left_arrow pointer hand1 hand2 text xterm crosshair grab grabbing wait watch progress not-allowed; do
  ln -sf left_ptr "$D/$n"
done
printf '[Icon Theme]\nName=kinderbox-leer\n' > /usr/share/icons/kinderbox-leer/index.theme
mkdir -p /etc/systemd/system/kinderbox-kiosk.service.d
# manche cage-Versionen beachten XCURSOR_THEME nicht und laden immer das Design „default“ –
# darum zusätzlich einen eigenen Suchpfad, in dem „default“ unser leeres Design ist
mkdir -p /usr/share/kinderbox-cursor && ln -sfn /usr/share/icons/kinderbox-leer /usr/share/kinderbox-cursor/default
printf '[Service]\nEnvironment=XCURSOR_PATH=/usr/share/kinderbox-cursor\nEnvironment=XCURSOR_THEME=default\nEnvironment=XCURSOR_SIZE=24\n' > /etc/systemd/system/kinderbox-kiosk.service.d/zeiger.conf
systemctl daemon-reload 2>/dev/null || true
if [ "${1:-}" != "--no-restart" ]; then systemctl restart kinderbox-kiosk; fi
echo "Mauszeiger ausgeblendet."
