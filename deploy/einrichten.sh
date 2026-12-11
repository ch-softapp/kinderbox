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
# 2) Mauszeiger ausblenden
sh "$DIR/hide-cursor.sh" --no-restart
[ "${1:-}" = "--no-restart" ] || systemctl restart kinderbox-kiosk 2>/dev/null || true
echo "Fertig eingerichtet."
