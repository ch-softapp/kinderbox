#!/bin/bash
# Nimmt ein fertiges Abbild und bringt es ohne Neubau auf den aktuellen Stand:
# kein Benutzer-Assistent, Bildschirm 1024x600, Auflösungs-Helfer, aktuelles Programm.
# Aufruf: sofort.sh <abbild.img> <quellordner-mit-deploy-server-ui> <version>
set -euo pipefail
IMG="$1"; SRC="$2"; VER="$3"
read -r P1 P2 < <(python3 - "$IMG" <<'PY'
import struct,sys
d=open(sys.argv[1],'rb').read(512);o=[]
for i in range(2):
  e=d[446+16*i:462+16*i];o.append(struct.unpack('<I',e[8:12])[0]*512)
print(*o)
PY
)
R=$(mktemp -d); sudo mount -o loop,offset=$P2 "$IMG" "$R"; trap 'sudo umount "$R"' EXIT
OLD=$(readlink "$R/opt/kinderbox/app"); NEW=/opt/kinderbox/releases/installiert-$(date +%Y%m%d-%H%M%S)
sudo cp -a "$R$OLD" "$R$NEW"
sudo rm -rf "$R$NEW/deploy" "$R$NEW/ui" "$R$NEW/server/src" "$R$NEW/server/public"
sudo cp -a "$SRC/deploy" "$SRC/ui" "$R$NEW/"; sudo cp -a "$SRC/server/src" "$SRC/server/public" "$R$NEW/server/"; sudo cp "$SRC/server/package.json" "$R$NEW/server/"
echo "$VER" | sudo tee "$R$NEW/VERSION" >/dev/null
OWN=$(stat -c '%u:%g' "$R$OLD"); sudo chown -R "$OWN" "$R$NEW"; sudo chmod 755 "$R$NEW"/deploy/*.sh
sudo ln -sfn "$NEW" "$R/opt/kinderbox/app.neu"; sudo mv -T "$R/opt/kinderbox/app.neu" "$R/opt/kinderbox/app"; sudo chown -h "$OWN" "$R/opt/kinderbox/app"
sudo rm -f "$R/etc/systemd/system/multi-user.target.wants/userconfig.service"
sudo install -m 0755 -o 0 -g 0 "$SRC/deploy/kinderbox-display.sh" "$R/usr/local/sbin/kinderbox-display"
echo 'kinderbox ALL=(root) NOPASSWD: /usr/local/sbin/kinderbox-display' | sudo tee "$R/etc/sudoers.d/kinderbox-display" >/dev/null; sudo chmod 0440 "$R/etc/sudoers.d/kinderbox-display"
sudo mkdir -p "$R/etc/kinderbox"; echo 1024x600 | sudo tee "$R/etc/kinderbox/display" >/dev/null
sync; sudo umount "$R"; trap - EXIT
mtype -i "$IMG@@$P1" ::cmdline.txt | tr -d '\n' | sed -E 's/ ?video=HDMI-A-[12]:[^ ]*//g; s/$/ video=HDMI-A-1:1024x600@60 video=HDMI-A-2:1024x600@60\n/' > /tmp/cmdline.txt
mcopy -o -i "$IMG@@$P1" /tmp/cmdline.txt ::cmdline.txt
echo "Abbild aktualisiert auf $VER"
