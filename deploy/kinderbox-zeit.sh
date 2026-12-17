#!/bin/sh
# Uhr der Kinderbox stellen. Der Pi hat keine Batterie-Uhr: Nach dem Einschalten steht die Zeit vom
# letzten Ausschalten, bis die Zeitsynchronisation (NTP) greift. Klappt die nicht (z. B. weil das Netz
# NTP sperrt), nehmen wir die Uhrzeit aus der Antwort eines Webservers – das geht überall, wo Internet geht.
[ "$(id -u)" = 0 ] || exit 0
[ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = yes ] && exit 0
timedatectl set-ntp true >/dev/null 2>&1
command -v curl >/dev/null 2>&1 || exit 0
for u in https://www.cloudflare.com https://www.google.com https://api.open-meteo.com; do
  d=$(curl -skI -m 8 "$u" 2>/dev/null | tr -d '\r' | sed -n 's/^[Dd][Aa][Tt][Ee]: //p' | head -n 1)
  [ -n "$d" ] || continue
  t=$(date -d "$d" +%s 2>/dev/null) || continue
  n=$(date +%s); diff=$((t - n)); [ "${diff#-}" -lt 90 ] && exit 0
  date -s "@$t" >/dev/null 2>&1 && echo "Kinderbox-Zeit: Uhr nach $u gestellt (lag $diff s daneben)"
  command -v fake-hwclock >/dev/null 2>&1 && fake-hwclock save >/dev/null 2>&1
  exit 0
done
exit 0
