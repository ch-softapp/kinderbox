#!/bin/sh
# Spracherkennung direkt auf der Box (whisper.cpp) – funktioniert ohne Internet, die Stimme verlässt die Box nicht.
# Empfohlen ab Raspberry Pi 4. Dauert einmalig ca. 15–30 Minuten (Programm wird auf der Box gebaut).
# Aufruf: sudo sh /opt/kinderbox/app/deploy/offline-sprache.sh
set -e
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten"; exit 1; }
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin"
DEST=/opt/whisper
if grep -q "Raspberry Pi 3" /proc/device-tree/model 2>/dev/null; then
  echo "Hinweis: Auf dem Pi 3 ist die Erkennung sehr langsam (oft über 20 Sekunden pro Frage). Empfohlen ist ein Pi 4."
  printf "Trotzdem installieren? [j/N] "; read a; [ "$a" = j ] || exit 0
fi
echo "1/3 Werkzeuge installieren …"
apt-get update -qq && apt-get install -y -qq build-essential cmake git curl ca-certificates >/dev/null
echo "2/3 whisper.cpp herunterladen und bauen (das dauert) …"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$T/w" -q
cmake -S "$T/w" -B "$T/w/build" -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF >/dev/null
cmake --build "$T/w/build" -j "$(nproc)" --config Release --target whisper-cli >/dev/null
mkdir -p "$DEST"
BIN="$(find "$T/w/build" -type f -name whisper-cli | head -1)"
[ -n "$BIN" ] || { echo "Bauen fehlgeschlagen"; exit 1; }
install -m 755 "$BIN" "$DEST/whisper-cli"
echo "3/3 Sprachmodell laden (ca. 60 MB) …"
curl -fL --retry 3 -o "$DEST/ggml-base-q5_1.bin.part" "$MODEL_URL" && mv "$DEST/ggml-base-q5_1.bin.part" "$DEST/ggml-base-q5_1.bin"
chmod 644 "$DEST/ggml-base-q5_1.bin"
systemctl restart kinderbox 2>/dev/null || true
echo "Fertig! Die Box versteht Fragen jetzt auch ohne Internet. Auf der Eltern-Seite (KI) kannst du „Nur auf der Box“ wählen."
