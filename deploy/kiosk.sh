#!/bin/sh
# Startet die Kinder-Oberfläche im Vollbild. Liegt im App-Ordner und kommt mit jedem Update mit.
FLAGS="--kiosk --noerrdialogs --disable-infobars --no-first-run --ozone-platform=wayland --lang=de --accept-lang=de-DE,de \
 --autoplay-policy=no-user-gesture-required --use-fake-ui-for-media-stream --check-for-update-interval=31536000 \
 --disable-features=Translate,TranslateUI,TouchpadOverscrollHistoryNavigation --overscroll-history-navigation=0 --disable-pinch \
 --enable-low-end-device-mode --disable-background-networking --disable-component-update --disable-sync \
 --disk-cache-size=33554432 --process-per-site"
MODEL="$(tr -d '\0' < /proc/device-tree/model 2>/dev/null)"
case "$MODEL" in
  # Pi 3 / Zero 2: die Grafik kann kein OpenGL ES 3 – Chromium bleibt sonst weiß. Darum ohne Grafikbeschleunigung.
  *"Raspberry Pi 3"*|*"Zero 2"*) FLAGS="$FLAGS --disable-gpu --disable-gpu-compositing --num-raster-threads=2" ;;
esac
# Wer selbst etwas ändern muss: zusätzliche Schalter in /etc/kinderbox/chromium-flags (eine Zeile)
[ -r /etc/kinderbox/chromium-flags ] && FLAGS="$FLAGS $(cat /etc/kinderbox/chromium-flags)"
# Vergrößerung, damit die Oberfläche auf jedem Display (auch 1280x800 oder Full-HD) bildschirmfüllend ist – ermittelt die Box selbst
SC="$(cat /var/lib/kinderbox/display-scale 2>/dev/null | tr -cd '0-9.')"
[ -n "$SC" ] && [ "$SC" != "1" ] && [ "$SC" != "1.00" ] && FLAGS="$FLAGS --force-device-scale-factor=$SC"
# Bildschirm sofort auf die richtige Größe stellen (falls der Pi eine zu große Auflösung gewählt hat)
MODE=1024x600; [ -r /etc/kinderbox/display ] && MODE="$(tr -d ' \n' < /etc/kinderbox/display)"
if [ "$MODE" != "auto" ] && command -v wlr-randr >/dev/null 2>&1; then
  for O in $(wlr-randr 2>/dev/null | awk '/^[A-Z]/{print $1}'); do wlr-randr --output "$O" --mode "$MODE" 2>/dev/null || wlr-randr --output "$O" --custom-mode "$MODE" 2>/dev/null || true; done
fi
# Chromium soll nie „Übersetzen?“ anbieten
P="$HOME/.config/chromium/Default"; mkdir -p "$P"
[ -f "$P/Preferences" ] || echo '{"translate":{"enabled":false},"intl":{"accept_languages":"de-DE,de"}}' > "$P/Preferences"
exec /usr/bin/chromium $FLAGS http://localhost/
