#!/bin/sh
# Einmalige System-Einstellungen, die ein Update übers Netz nicht selbst ändern kann (brauchen root).
# Aufruf: sudo sh /opt/kinderbox/app/deploy/einrichten.sh   – kann gefahrlos mehrfach laufen.
set -e
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten"; exit 1; }
DIR="$(dirname "$0")"
# 1) Ausschalten und Neustart von der Eltern-Seite aus erlauben
mkdir -p /etc/polkit-1/rules.d
cat > /etc/polkit-1/rules.d/50-kinderbox-power.rules <<'POLKIT'
// Der Dienst „kinderbox“ darf die Box ausschalten und neu starten (Knopf auf der Eltern-Seite)
polkit.addRule(function(action, subject) {
  if ((action.id.indexOf("org.freedesktop.login1.power-off") === 0 || action.id.indexOf("org.freedesktop.login1.reboot") === 0) && subject.user === "kinderbox") return polkit.Result.YES;
});
POLKIT
# 2) Ton: mehrere Töne gleichzeitig auch übers HDMI-Display (Loopback-Karte + Brücke)
printf 'snd-aloop\n' > /etc/modules-load.d/kinderbox-ton.conf
printf 'options snd-aloop index=7 pcm_substreams=1\n' > /etc/modprobe.d/kinderbox-ton.conf
modprobe snd-aloop index=7 pcm_substreams=1 2>/dev/null || echo "Hinweis: snd-aloop wird nach dem nächsten Neustart geladen"
install -m 644 "$DIR/systemd/kinderbox-hdmiton.service" /etc/systemd/system/kinderbox-hdmiton.service
install -m 755 "$DIR/kinderbox-mic.sh" /usr/local/sbin/kinderbox-mic && /usr/local/sbin/kinderbox-mic || true
# frühere Handarbeit (HDMI direkt in /etc/asound.conf) entfernen – die Auswahl läuft jetzt über die Eltern-Seite
if grep -q kbhdmi /etc/asound.conf 2>/dev/null; then
  sed -i '/kbhdmi/d' /etc/asound.conf
  [ -f /var/lib/kinderbox/audio.json ] || { printf '{"out":"hdmi"}' > /var/lib/kinderbox/audio.json; chown kinderbox: /var/lib/kinderbox/audio.json 2>/dev/null || true; }
fi
systemctl daemon-reload 2>/dev/null || true
systemctl enable kinderbox-hdmiton.service 2>/dev/null || true
# Bluetooth-Kopfhörer: BlueZ + BlueALSA (Ton läuft über die Ton-Brücke)
if ! dpkg -s bluez-alsa-utils >/dev/null 2>&1; then
  apt-get update -qq || true
  apt-get install -y -qq bluez bluez-alsa-utils libasound2-plugin-bluez >/dev/null 2>&1 || echo "Hinweis: Bluetooth-Pakete konnten nicht installiert werden (Internet?)"
fi
usermod -aG bluetooth kinderbox 2>/dev/null || true
rfkill unblock bluetooth 2>/dev/null || true
systemctl enable --now bluetooth 2>/dev/null || true
systemctl enable --now bluealsa 2>/dev/null || true
# 3) Ein-/Aus-Taster an GPIO3 (Pin 5) und GND (Pin 6): kurz drücken = sauber herunterfahren,
#    im ausgeschalteten Zustand drücken = Box startet (das kann der Pi von Haus aus)
BOOTCFG=/boot/firmware/config.txt; [ -f "$BOOTCFG" ] || BOOTCFG=/boot/config.txt
if [ -f "$BOOTCFG" ] && ! grep -q '^dtoverlay=gpio-shutdown' "$BOOTCFG"; then printf '\n# Kinderbox: Ein/Aus-Taster an Pin 5 (GPIO3) + Pin 6 (GND)\ndtoverlay=gpio-shutdown\n' >> "$BOOTCFG"; echo "Ein/Aus-Taster aktiviert (wirkt nach dem nächsten Neustart)"; fi
# 5) Bildschirm: Das 7-Zoll-Display hat 1024x600. Manche melden dem Pi 4 aber Full-HD – dann wird alles winzig.
#    Darum die Auflösung fest vorgeben. Ändern geht im Elternbereich an der Box (mit „Beibehalten?“ wie bei Windows).
install -m 0755 "$DIR/kinderbox-display.sh" /usr/local/sbin/kinderbox-display
echo 'kinderbox ALL=(root) NOPASSWD: /usr/local/sbin/kinderbox-display' > /etc/sudoers.d/kinderbox-display && chmod 0440 /etc/sudoers.d/kinderbox-display
MODE=1024x600; [ -r /etc/kinderbox/display ] && MODE="$(tr -d ' \n' < /etc/kinderbox/display)"
/usr/local/sbin/kinderbox-display "$MODE" || true
command -v wlr-randr >/dev/null 2>&1 || apt-get install -y -qq wlr-randr >/dev/null 2>&1 || true
# 6) Benutzer-Assistent von Raspberry Pi OS („Please enter new username“) abschalten.
#    Er war in den Abbildern eingeschaltet und lief versteckt hinter der Kinderbox – je nach Startreihenfolge kam er nach vorn.
systemctl disable --now userconfig.service >/dev/null 2>&1 || true
rm -f /etc/systemd/system/multi-user.target.wants/userconfig.service
sh "$DIR/wartung.sh" || true
# 4) Mauszeiger ausblenden
sh "$DIR/hide-cursor.sh" --no-restart
[ "${1:-}" = "--no-restart" ] || systemctl restart kinderbox-hdmiton kinderbox kinderbox-kiosk 2>/dev/null || true
echo "Fertig eingerichtet."
