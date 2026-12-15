#!/bin/bash
# Prüft ein fertiges SD-Karten-Abbild, bevor es veröffentlicht wird.
# Alles, was beim ersten Start ohne Tastatur oder ohne Eingriff stören würde, lässt den Bau scheitern.
set -u
IMG="$1"; FEHLER=0
ok(){ echo "✅ $1"; }; nein(){ echo "❌ $1"; FEHLER=1; }
case "$IMG" in *.xz) xz -dk -T0 "$IMG"; IMG="${IMG%.xz}";; esac
LOOP=$(sudo losetup -fP --show "$IMG"); trap 'sudo umount -R /mnt/kb 2>/dev/null; sudo losetup -d "$LOOP"' EXIT
sudo mkdir -p /mnt/kb && sudo mount -o ro "${LOOP}p2" /mnt/kb && sudo mount -o ro "${LOOP}p1" /mnt/kb/boot/firmware
R=/mnt/kb; W=$R/etc/systemd/system
# 1) Kein Fragebildschirm beim ersten Start
if ls $W/*.wants/userconfig.service >/dev/null 2>&1; then nein "Benutzer-Assistent (userconfig) würde beim Start auf eine Tastatur warten"; else ok "kein Benutzer-Assistent beim Start"; fi
if grep -q 'userconf' $R/boot/firmware/cmdline.txt; then nein "cmdline.txt startet den Benutzer-Assistenten"; else ok "cmdline.txt ohne Benutzer-Assistent"; fi
# 2) Benutzer
grep -q '^eltern:' $R/etc/passwd && ok "Benutzer eltern vorhanden" || nein "Benutzer eltern fehlt"
grep -q '^kinderbox:' $R/etc/passwd && ok "Dienst-Benutzer kinderbox vorhanden" || nein "Dienst-Benutzer kinderbox fehlt"
sudo grep -q '^eltern:[$]' $R/etc/shadow && ok "eltern hat ein Passwort" || nein "eltern hat kein Passwort (SSH-Login unmöglich)"
# 3) Dienste starten von selbst
for s in kinderbox kinderbox-kiosk kinderbox-hdmiton ssh; do ls $W/*.wants/$s.service >/dev/null 2>&1 && ok "$s startet automatisch" || nein "$s ist nicht aktiviert"; done
# 4) Programm und Einrichtung
APP="$R$(readlink $R/opt/kinderbox/app)"; [ -L $R/opt/kinderbox/app ] && [ -f "$APP/server/src/app.js" ] && [ -d "$APP/server/node_modules/ws" ] && ok "Kinderbox-Programm installiert ($(cut -c1-7 "$APP/VERSION" 2>/dev/null))" || nein "Kinderbox-Programm fehlt"
[ -x $R/usr/bin/cage ] && [ -x $R/usr/bin/chromium ] && ok "Bildschirm-Programme (cage, chromium) da" || nein "cage oder chromium fehlt"
grep -q 'video=HDMI-A-1:1024x600' $R/boot/firmware/cmdline.txt && ok "Bildschirm fest auf 1024x600" || nein "Auflösung nicht festgelegt"
[ -x $R/usr/local/sbin/kinderbox-display ] && sudo test -f $R/etc/sudoers.d/kinderbox-display && ok "Auflösung im Elternbereich änderbar" || nein "Helfer für die Auflösung fehlt"
sudo test -f $R/etc/polkit-1/rules.d/50-kinderbox-power.rules && ok "Ausschalten durch die Box erlaubt" || nein "Polkit-Regel zum Ausschalten fehlt"
grep -q 'gpio-shutdown' $R/boot/firmware/config.txt && ok "Ein/Aus-Taster aktiv" || nein "Ein/Aus-Taster fehlt in config.txt"
sudo test -f $R/etc/kinderbox/config.json && ok "Grundeinstellungen vorhanden" || nein "/etc/kinderbox/config.json fehlt"
echo; [ $FEHLER = 0 ] && echo "Abbild in Ordnung." || echo "Abbild NICHT in Ordnung – wird nicht veröffentlicht."
exit $FEHLER
