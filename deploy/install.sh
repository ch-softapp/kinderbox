#!/usr/bin/env bash
# Kinderbox-Installation für Raspberry Pi OS (Trixie, 64 bit). Als root ausführen:
#   sudo ./deploy/install.sh            # auf einem laufenden Pi
#   ./deploy/install.sh --image         # im pi-gen-Chroot (startet keine Dienste)
# Optional: --amp=max98357a | --amp=hifiberry-dac   (I2S-Verstärker in config.txt eintragen)
#           --no-piper                               (nur espeak-ng als Stimme)
set -euo pipefail

IMAGE=0; AMP=""; PIPER=1
for a in "$@"; do case "$a" in --image) IMAGE=1;; --amp=*) AMP="${a#--amp=}";; --no-piper) PIPER=0;; *) echo "Unbekannte Option $a"; exit 1;; esac; done
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo ausführen."; exit 1; }

SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/kinderbox/app          # Verweis auf die aktive Version (für Updates übers Netz)
REL=/opt/kinderbox/releases/installiert-$(date +%Y%m%d-%H%M%S)
ARCH="$(dpkg --print-architecture)"   # arm64 erwartet
log(){ echo -e "\n\033[1;35m▶ $*\033[0m"; }

gh_asset(){ # gh_asset owner/repo regex  -> Download-URL des neuesten Releases
  curl -fsSL "https://api.github.com/repos/$1/releases/latest" | grep -o '"browser_download_url": *"[^"]*"' | cut -d'"' -f4 | grep -E "$2" | head -n1
}

log "Pakete installieren"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  nodejs npm mpv ffmpeg espeak-ng alsa-utils gpiod avahi-daemon curl ca-certificates unzip \
  cage chromium fonts-noto-color-emoji python3-venv seatd cifs-utils libheif-examples

log "WLAN: NetworkManager, die Box darf WLANs selbst verwalten"
apt-get install -y --no-install-recommends network-manager || true
mkdir -p /etc/polkit-1/rules.d
cat > /etc/polkit-1/rules.d/50-kinderbox-wlan.rules <<'POLKIT'
// Der Dienst „kinderbox“ darf WLANs speichern, löschen und den Notfall-Hotspot schalten
polkit.addRule(function(action, subject) {
  if (action.id.indexOf("org.freedesktop.NetworkManager.") === 0 && subject.user === "kinderbox") return polkit.Result.YES;
});
POLKIT

log "Arbeitsspeicher: komprimierter Auslagerungsspeicher im RAM (zram) statt Auslagerung auf die SD-Karte"
if ! dpkg -s rpi-swap >/dev/null 2>&1; then
  apt-get install -y --no-install-recommends systemd-zram-generator || echo "WARNUNG: zram nicht verfügbar"
  printf '[zram0]\nzram-size = ram\ncompression-algorithm = zstd\nswap-priority = 100\n' > /etc/systemd/zram-generator.conf
  systemctl disable --now dphys-swapfile 2>/dev/null || true
fi
printf 'vm.swappiness=100\nvm.page-cluster=0\n' > /etc/sysctl.d/90-kinderbox-zram.conf

log "Benutzer kinderbox anlegen"
id kinderbox >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/kinderbox-home --shell /usr/sbin/nologin kinderbox
for g in audio video input render gpio seat; do getent group "$g" >/dev/null && usermod -aG "$g" kinderbox; done
install -d -o kinderbox -g kinderbox /var/lib/kinderbox /run/kinderbox
install -d /etc/kinderbox /opt/kinderbox

log "Programm kopieren"
mkdir -p "$REL"
cp -r "$SRC/ui" "$SRC/server" "$SRC/deploy" "$REL/"
[ -f "$SRC/VERSION" ] && cp "$SRC/VERSION" "$REL/VERSION" || echo dev > "$REL/VERSION"
rm -rf "$REL/server/node_modules" "$REL/server/test"
(cd "$REL/server" && npm install --omit=dev --no-audit --no-fund)
if [ -L "$APP" ]; then readlink "$APP" > /opt/kinderbox/previous; fi
rm -rf "$APP"; ln -sfn "$REL" "$APP"
chown -R kinderbox:kinderbox /opt/kinderbox

log "yt-dlp und Deno (für YouTube)"
case "$ARCH" in arm64) YT_RE='yt-dlp_linux_aarch64$'; DENO_RE='deno-aarch64-unknown-linux-gnu.zip$'; GL_RE='linux_(arm64|aarch64)';;
                amd64) YT_RE='yt-dlp_linux$'; DENO_RE='deno-x86_64-unknown-linux-gnu.zip$'; GL_RE='linux_(x86_64|amd64)';;
                *) YT_RE='/yt-dlp$'; DENO_RE=''; GL_RE='linux_armv6';; esac
warn(){ echo -e "\033[1;33mWARNUNG: $*\033[0m"; WARN="$WARN\n- $*"; }
WARN=""
{ curl -fsSL -o /usr/local/bin/yt-dlp "$(gh_asset yt-dlp/yt-dlp "$YT_RE")" && chmod 755 /usr/local/bin/yt-dlp; } || warn "yt-dlp konnte nicht geladen werden (YouTube geht dann nicht)"
if [ -n "$DENO_RE" ]; then
  { curl -fsSL -o /tmp/deno.zip "$(gh_asset denoland/deno "$DENO_RE")" && unzip -o -q /tmp/deno.zip -d /usr/local/bin && chmod 755 /usr/local/bin/deno && rm /tmp/deno.zip; } || warn "Deno fehlt (manche YouTube-Videos gehen dann nicht)"
fi

log "go-librespot (Spotify Connect)"
URL="$(gh_asset devgianlu/go-librespot "$GL_RE")"
{ [ -n "$URL" ] && curl -fsSL -o /tmp/gl.tgz "$URL" && mkdir -p /tmp/gl && tar -xzf /tmp/gl.tgz -C /tmp/gl && install -m 755 "$(find /tmp/gl -type f -name go-librespot | head -n1)" /usr/local/bin/go-librespot && rm -rf /tmp/gl.tgz /tmp/gl; } || warn "go-librespot konnte nicht installiert werden (Spotify geht dann nicht)"
install -d -o kinderbox -g kinderbox /var/lib/kinderbox/go-librespot
[ -f /var/lib/kinderbox/go-librespot/config.yml ] || install -o kinderbox -g kinderbox -m 644 "$APP/deploy/go-librespot.yml" /var/lib/kinderbox/go-librespot/config.yml

if [ "$PIPER" = 1 ]; then
  log "Piper-Stimmen (kann dauern)"
  { python3 -m venv /opt/kinderbox/venv && /opt/kinderbox/venv/bin/pip install --no-cache-dir -q piper-tts; } || warn "Piper konnte nicht installiert werden – die Box spricht dann mit espeak-ng"
  install -d /opt/kinderbox/voices
  HF=https://huggingface.co/rhasspy/piper-voices/resolve/main
  for v in de/de_DE/thorsten/medium/de_DE-thorsten-medium de/de_DE/thorsten/low/de_DE-thorsten-low de/de_DE/kerstin/low/de_DE-kerstin-low de/de_DE/eva_k/x_low/de_DE-eva_k-x_low de/de_DE/karlsson/low/de_DE-karlsson-low en/en_US/amy/low/en_US-amy-low; do
    n="$(basename "$v")"
    [ -f "/opt/kinderbox/voices/$n.onnx" ] || { curl -fsSL -o "/opt/kinderbox/voices/$n.onnx" "$HF/$v.onnx" && curl -fsSL -o "/opt/kinderbox/voices/$n.onnx.json" "$HF/$v.onnx.json"; } || echo "Stimme $n fehlt – espeak-ng springt ein."
  done
fi

log "Konfiguration"
if [ ! -f /etc/kinderbox/config.json ]; then
  SHARE="$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  sed "s/__SHARE_TOKEN__/$SHARE/" "$APP/deploy/config.example.json" > /etc/kinderbox/config.json
  chmod 640 /etc/kinderbox/config.json; chown root:kinderbox /etc/kinderbox/config.json
fi
# Ton und Mikrofon (eine eigene asound.conf ohne unseren Kopf bleibt unangetastet)
if [ ! -f /etc/asound.conf ] || grep -q "^# Kinderbox\|Software-Lautstärke \"Master\"" /etc/asound.conf; then install -m 644 "$APP/deploy/asound.conf" /etc/asound.conf; fi
install -m 755 "$APP/deploy/kinderbox-mic.sh" /usr/local/sbin/kinderbox-mic
install -m 644 "$APP/deploy/99-kinderbox-mic.rules" /etc/udev/rules.d/99-kinderbox-mic.rules
/usr/local/sbin/kinderbox-mic || true

log "Dienste"
install -m 644 "$APP"/deploy/systemd/*.service /etc/systemd/system/
sh "$APP/deploy/hide-cursor.sh" --no-restart || warn "Mauszeiger konnte nicht ausgeblendet werden"
systemctl enable kinderbox.service kinderbox-kiosk.service go-librespot.service seatd.service avahi-daemon.service
systemctl set-default graphical.target || true
systemctl disable getty@tty1.service 2>/dev/null || true

BOOTCFG=/boot/firmware/config.txt; [ -f "$BOOTCFG" ] || BOOTCFG=/boot/config.txt
if [ -n "$AMP" ] && [ -f "$BOOTCFG" ] && ! grep -q "dtoverlay=$AMP" "$BOOTCFG"; then
  log "I2S-Verstärker $AMP eintragen"; sed -i 's/^dtparam=audio=on/#dtparam=audio=on/' "$BOOTCFG"; echo "dtoverlay=$AMP" >> "$BOOTCFG"
fi

if [ "$IMAGE" = 0 ]; then
  systemctl daemon-reload
  systemctl restart go-librespot kinderbox kinderbox-kiosk || true
  [ -n "$WARN" ] && echo -e "\nHinweise:$WARN"
  echo -e "\nFertig. Eltern-Seite: http://$(hostname).local/eltern  (Start-PIN 0000)"
fi
