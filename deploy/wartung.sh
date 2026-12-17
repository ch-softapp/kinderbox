#!/bin/sh
# Wartung mit Admin-Rechten bei jedem Start (wird von der Ton-Brücke aufgerufen, die als root läuft).
# Damit kommen nötige Systemänderungen mit dem normalen Update auf jede Box – ohne SSH.
# Alles hier muss harmlos sein, wenn es schon erledigt ist.
[ "$(id -u)" = 0 ] || exit 0
DIR="$(cd "$(dirname "$0")" && pwd)"
log() { echo "Kinderbox-Wartung: $*"; }

# 1) Benutzer-Assistent von Raspberry Pi OS („Please enter new username“) nie mehr zeigen
if [ -e /usr/lib/systemd/system/userconfig.service ] || [ -e /lib/systemd/system/userconfig.service ]; then
  if [ "$(readlink /etc/systemd/system/userconfig.service 2>/dev/null)" != "/dev/null" ]; then
    systemctl disable userconfig.service >/dev/null 2>&1; systemctl mask userconfig.service >/dev/null 2>&1 && log "Benutzer-Assistent abgeschaltet"
  fi
  # Falls er in diesem Start schon losgelaufen ist: beenden und die Kinderbox wieder nach vorn holen
  i=0; while [ $i -lt 30 ]; do
    if systemctl is-active --quiet userconfig.service; then systemctl stop userconfig.service >/dev/null 2>&1; sleep 1; chvt 1 2>/dev/null; log "Benutzer-Assistent beendet, Kinderbox wieder vorn"; fi
    i=$((i+1)); sleep 3
  done &
fi

# 2) Helfer, damit die Bildschirm-Auflösung im Elternbereich geändert werden kann
if [ -f "$DIR/kinderbox-display.sh" ] && ! cmp -s "$DIR/kinderbox-display.sh" /usr/local/sbin/kinderbox-display; then
  install -m 0755 "$DIR/kinderbox-display.sh" /usr/local/sbin/kinderbox-display && log "Bildschirm-Helfer aktualisiert"
fi
if [ -x /usr/local/sbin/kinderbox-display ] && [ ! -f /etc/sudoers.d/kinderbox-display ]; then
  printf 'kinderbox ALL=(root) NOPASSWD: /usr/local/sbin/kinderbox-display\n' > /etc/sudoers.d/kinderbox-display.tmp && chmod 0440 /etc/sudoers.d/kinderbox-display.tmp \
   && { command -v visudo >/dev/null 2>&1 && ! visudo -cf /etc/sudoers.d/kinderbox-display.tmp >/dev/null 2>&1 && rm -f /etc/sudoers.d/kinderbox-display.tmp || mv /etc/sudoers.d/kinderbox-display.tmp /etc/sudoers.d/kinderbox-display; } && log "Bildschirm-Freigabe eingerichtet"
fi
# 3) Werkzeug zum Umstellen der Auflösung in der laufenden Bildschirm-Sitzung (fehlte auf manchen Boxen)
if ! command -v wlr-randr >/dev/null 2>&1; then
  ( for i in 1 2 3 4 5 6 7 8 9 10; do
      if apt-get install -y -qq wlr-randr >/dev/null 2>&1 || { apt-get update -qq >/dev/null 2>&1 && apt-get install -y -qq wlr-randr >/dev/null 2>&1; }; then log "wlr-randr installiert"; break; fi
      sleep 30
    done ) &
fi
# 4) Uhr stellen, auch wenn die Zeitsynchronisation im Netz nicht klappt (Pi hat keine Batterie-Uhr)
if [ -f "$DIR/kinderbox-zeit.sh" ]; then
  cmp -s "$DIR/kinderbox-zeit.sh" /usr/local/sbin/kinderbox-zeit || install -m 0755 "$DIR/kinderbox-zeit.sh" /usr/local/sbin/kinderbox-zeit
  if [ ! -f /etc/systemd/system/kinderbox-zeit.timer ]; then
    printf '[Unit]\nDescription=Kinderbox: Uhr stellen\nWants=network-online.target\nAfter=network-online.target\n[Service]\nType=oneshot\nExecStart=/usr/local/sbin/kinderbox-zeit\n' > /etc/systemd/system/kinderbox-zeit.service
    printf '[Unit]\nDescription=Kinderbox: Uhr regelmaessig pruefen\n[Timer]\nOnBootSec=40s\nOnUnitActiveSec=10min\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/kinderbox-zeit.timer
    systemctl daemon-reload && systemctl enable --now kinderbox-zeit.timer >/dev/null 2>&1 && log "Uhr-Prüfung eingerichtet"
  fi
  timedatectl set-ntp true >/dev/null 2>&1
  [ "$(timedatectl show -p Timezone --value 2>/dev/null)" = "Etc/UTC" ] && timedatectl set-timezone Europe/Berlin >/dev/null 2>&1 && log "Zeitzone auf Europe/Berlin gestellt"
  # gleich jetzt einmal (wartet kurz aufs Netz)
  ( i=0; while [ $i -lt 12 ]; do [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = yes ] && break; /usr/local/sbin/kinderbox-zeit; i=$((i+1)); sleep 10; done ) &
fi
wait
