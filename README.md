# Kinderbox

Eine selbstgebaute Hörspiel- und Spielebox für Kinder: Raspberry Pi mit Touchdisplay in einer Holzkiste.
Hörspiele kommen von **Spotify** und **YouTube** (oder als MP3), dazu Spiele, ein Box-Wesen, eine KI-Hörspielserie,
Gute-Nacht-Modus mit Aufsteh-Ampel und ein echter Zauberstab. Eltern verwalten alles bequem im Browser.

```
┌─────────────── Raspberry Pi ───────────────┐
│  Chromium (Kiosk) ── Kinder-Oberfläche      │  ui/index.html
│        │ HTTP + WebSocket                   │
│  Node.js-Server ── Eltern-Seite /eltern     │  server/
│   ├─ mpv + yt-dlp (+ Deno)  → YouTube, MP3  │
│   ├─ go-librespot           → Spotify       │
│   ├─ Piper / espeak-ng      → Vorlesestimme │
│   ├─ Anthropic-API (opt.)   → Geschichten   │
│   └─ Home Assistant (opt.)  → Zimmerlicht   │
└─────────────────────────────────────────────┘
        ▲ WLAN                ▲ WLAN
   Handy der Eltern      Zauberstab (ESP32)
```

## Was gebraucht wird

| Teil | Hinweis |
|---|---|
| Raspberry Pi 3, 4 oder 5 | 64-bit-Betriebssystem |
| Touchdisplay | z. B. offizielles Raspberry Pi Touch Display (DSI) |
| Lautsprecher-Verstärker | MAX98357A (I2S) oder HiFiBerry MiniAmp |
| 3 Taster (optional) | GPIO 17 = lauter, 27 = leiser, 22 = Startseite, jeweils gegen GND |
| USB-Mikrofon (optional) | für eigene Aufnahmen und „Frag die Box“ |
| Spotify Premium | nur für Spotify-Hörspiele |

### Verdrahtung MAX98357A

| MAX98357A | Pi |
|---|---|
| VIN | 5 V |
| GND | GND |
| BCLK | GPIO 18 |
| LRC | GPIO 19 |
| DIN | GPIO 21 |

Danach in `/boot/firmware/config.txt` die Zeile `dtoverlay=max98357a` ergänzen und `dtparam=audio=on` auskommentieren
(oder `sudo /opt/kinderbox/src/deploy/install.sh --amp=max98357a` ausführen).

## Installation

### A) Fertiges Abbild (empfohlen)

1. Unter **Releases** die neueste `kinderbox-…img.xz` herunterladen. (Gebaut wird sie automatisch bei jedem Push auf den Zweig `release`, bei einem Tag wie `v1.0.0` oder von Hand unter *Actions → Raspberry-Pi-Image → Run workflow*. Der Bau dauert etwa eine bis zwei Stunden.)
2. Mit dem **Raspberry Pi Imager** → „Eigenes Image verwenden“ auf die SD-Karte schreiben.
   Wenn der Imager anbietet, Einstellungen anzupassen: WLAN eintragen. Sonst beim ersten Start ein LAN-Kabel stecken und per SSH `sudo nmtui` ausführen.
3. Anmeldung per SSH: Benutzer `eltern`, Passwort `kinderbox` (oder das Passwort aus dem Repo-Secret `PI_PASSWORD`). **Bitte gleich mit `passwd` ändern.**
4. Die Box startet direkt in die Kinder-Oberfläche.

### B) Auf ein vorhandenes Raspberry Pi OS (Trixie, 64 bit)

```bash
git clone https://github.com/ch-softapp/kinderbox.git
cd kinderbox
sudo ./deploy/install.sh                 # mit --amp=max98357a für den I2S-Verstärker
```

## Erste Schritte

1. Am Handy im selben WLAN **http://kinderbox.local/eltern** öffnen. Start-PIN: **0000** – unter *Einstellungen* sofort ändern. Dieselbe PIN öffnet das Schloss am Display.
2. **Spotify:** In der Spotify-App einmal das Gerät **„Kinderbox“** als Lautsprecher auswählen. Danach merkt sich die Box die Anmeldung.
3. **Hörspiele anlegen:** Auf der Eltern-Seite Spotify- oder YouTube-Links einfügen, auf YouTube suchen oder MP3s hochladen. Eine YouTube-Playlist wird als einzelne Folgen angelegt.
4. **Offline speichern:** Unter *Hörspiele → Offline speichern* lädt die Box YouTube-Hörspiele auf die SD-Karte, einzeln (📥) oder alle auf einmal. Auf Wunsch passiert das bei jedem neuen YouTube-Hörspiel automatisch. Offline gespeicherte Folgen laufen ohne Internet. Spotify geht nur online.
5. **Vom iPhone teilen:** Auf der Eltern-Seite unter *Hörspiele → Vom iPhone teilen* steht, wie der Kurzbefehl „Kinderbox“ angelegt wird. Danach reicht in Spotify oder YouTube *Teilen → Kinderbox*.
5. **Lautstärke begrenzen**, Spielzeit, Wecker, Aufsteh-Ampel und alle Funktionen: Eltern-Seite → *Einstellungen* und *Funktionen*.

## Konfiguration (`/etc/kinderbox/config.json`)

| Schlüssel | Bedeutung |
|---|---|
| `tts.azure.key`, `tts.azure.region` | Natürliche, warme Stimmen (z. B. Katja, Seraphina, Kinderstimme Gisela). Ohne Schlüssel spricht die Box mit Piper. |
| `ai.apiKey` | Anthropic-API-Schlüssel. Ohne Schlüssel nutzt die Box eingebaute Geschichten und Antworten. Jede Geschichte kostet ein paar Cent. `ai.perHour` begrenzt die Anfragen. |
| `shareToken` | Geheimnis für den iOS-Kurzbefehl und für Home-Assistant-Ereignisse (wird bei der Installation erzeugt). |
| `wandToken` | Muss zum Zauberstab passen (`WAND_TOKEN` in der Firmware). |
| `ha.url`, `ha.token`, `ha.light` | Home Assistant: Adresse, Long-Lived-Token und Licht-Entität des Kinderzimmers (z. B. `light.kinderzimmer`). |
| `gpio` | Tasten an der Kiste (BCM-Nummern). |
| `stt.cmd` | Optional Spracherkennung, z. B. whisper.cpp: `["/opt/whisper/main","-m","/opt/whisper/ggml-tiny.bin","-l","de","-nt","-f","{in}"]` |

| `update.token` | Lesezugriff auf das (private) GitHub-Repository für Updates übers Netz, siehe unten. |
| `update.auto` | `true` = jede Nacht zwischen 3 und 4 Uhr automatisch aktualisieren. |
| `backup.dir` | Ordner auf dem NAS für die nächtliche Sicherung, z. B. `/mnt/nas/Kinderbox`. |
| `stt.openaiKey` | Optional: Spracherkennung über OpenAI (für „Frag die Box“ und den Lese-Paten auf der Box). |

Nach Änderungen: `sudo systemctl restart kinderbox`.

### Natürliche Stimme einrichten (empfohlen)

Die eingebaute Piper-Stimme läuft ohne Internet, klingt aber eher technisch. Viel schöner klingen die Azure-Stimmen von Microsoft – bis 500.000 Zeichen im Monat kostenlos, und jeder Satz wird nur einmal erzeugt und dann auf der Box gespeichert.

Den Schlüssel trägst du auf der Eltern-Seite ein: **KI → Schlüssel für Stimme und KI → Natürliche Stimme**. Dort steht die Anleitung Schritt für Schritt, und mit **Testen** siehst du sofort, ob alles passt. Ein Neustart ist nicht nötig.
Derselbe Azure-Schlüssel übernimmt auch die Spracherkennung (Lese-Pate, Fragen ans Mikrofon, 5 Stunden im Monat kostenlos). Dort trägst du außerdem den KI-Schlüssel (Anthropic) ein, den GitHub-Token für Updates unter **System**. OpenAI wird nicht gebraucht.

Kurz: portal.azure.com → *Ressource erstellen* → „Speech-Dienst“ (direkt, nicht über Microsoft Foundry) → Region *West Europe*, Tarif *Free F0* → *Schlüssel und Endpunkt* → Schlüssel 1 kopieren.
Danach unter *KI → Stimmen der Box* jede Stimme mit ▶ anhören und auswählen.

Die Schlüssel liegen nur auf der Box (`/var/lib/kinderbox/keys.json`, nur für den Dienst lesbar) und werden nie wieder angezeigt. Werte in `config.json` gelten weiterhin, die Eingabe auf der Eltern-Seite hat Vorrang.

Ohne Internet spricht die Box automatisch mit Piper weiter. Eine Roboterstimme (espeak-ng) gibt es nur noch, wenn du sie ausdrücklich einträgst.

### Updates übers Netz

Auf der Eltern-Seite unter *System → Software-Update* zeigt die Box, ob es eine neue Version gibt, und installiert sie mit einem Tipp.
Sie lädt dazu den Stand des Zweigs `release` von GitHub, installiert ihn neben der alten Version und startet neu. Mit „Zur vorigen Version“ geht es zurück.

Weil das Repository privat ist, braucht die Box einen Token mit Lesezugriff:
GitHub → *Settings → Developer settings → Fine-grained tokens* → nur dieses Repository, Berechtigung *Contents: Read-only*.
Den Token auf der Eltern-Seite unter *System → Schlüssel für Updates* eintragen.

Neue Versionen veröffentlichst du, indem du `main` auf `release` schiebst (`git push origin main:release`). Dabei entsteht auch automatisch ein neues SD-Karten-Abbild.

### Sicherung aufs NAS

```bash
sudo mkdir -p /mnt/nas
echo '//NAS-IP/Freigabe /mnt/nas cifs credentials=/etc/kinderbox/nas.cred,uid=kinderbox,gid=kinderbox,_netdev,nofail 0 0' | sudo tee -a /etc/fstab
printf 'username=…\npassword=…\n' | sudo tee /etc/kinderbox/nas.cred && sudo chmod 600 /etc/kinderbox/nas.cred
sudo mount -a
```

Dann `"backup": { "dir": "/mnt/nas/Kinderbox" }` eintragen. Gesichert werden Aufnahmen, Bilder, Bibliothek und alle Einstellungen, jede Nacht um 3 Uhr oder per Knopf auf der Eltern-Seite (*Erinnerungen*). Dort öffnet sich auch das **Jahrbuch** zum Drucken oder als PDF.

### Durchsage und Türklingel aus Home Assistant

```yaml
rest_command:
  kinderbox_durchsage:
    url: http://kinderbox.local/api/event
    method: POST
    content_type: application/json
    payload: '{"type":"announce","text":"{{ text }}","token":"DEIN_SHARE_TOKEN"}'
  kinderbox_klingel:
    url: http://kinderbox.local/api/event
    method: POST
    content_type: application/json
    payload: '{"type":"bell","token":"DEIN_SHARE_TOKEN"}'
```

## Familienmodus

In *Entdecken → Zusammen spielen* zeigt die Box einen QR-Code. Mit dem Handy scannen (im WLAN der Box), Namen wählen – dann:
- **Musik-Jam:** Am Handy trommeln, an der Box Xylophon spielen.
- **Quiz-Duell:** Gleiche Frage auf Box und Handy, wer zuerst richtig tippt, bekommt den Punkt.

## Zauberstab

Siehe [firmware/zauberstab/README.md](firmware/zauberstab/README.md).

## Entwicklung

```bash
cd server && npm install
npm test                     # Backend-Tests (mit echtem mpv/espeak-ng, wenn installiert)
python3 test/e2e/e2e.py      # Ende-zu-Ende: Eltern-Seite + Kinder-Oberfläche im Browser
KINDERBOX_DATA=/tmp/kb KINDERBOX_PORT=8080 node src/index.js
```

Die Kinder-Oberfläche (`ui/index.html`) läuft auch ohne Server direkt im Browser – dann mit Beispiel-Hörspielen.
Sie erkennt den Server automatisch an `/api/info`.

| Ordner | Inhalt |
|---|---|
| `ui/` | Kinder-Oberfläche (eine HTML-Datei) |
| `server/` | Node.js-Server, Eltern-Seite, Tests |
| `firmware/zauberstab/` | ESP32-Firmware für den Zauberstab |
| `deploy/` | Installationsskript, systemd-Dienste, Beispielkonfiguration |
| `image/` | pi-gen-Stufe für das SD-Karten-Abbild |
| `.github/workflows/` | Tests und Abbild-Bau |

## Hinweise

- YouTube-Downloads über yt-dlp verstoßen gegen die YouTube-Nutzungsbedingungen; die Box streamt nur und speichert nichts dauerhaft. yt-dlp lässt sich auf der Eltern-Seite unter *System* aktualisieren, wenn YouTube etwas ändert.
- Die Spotify-Anbindung nutzt go-librespot, ein inoffizielles Open-Source-Projekt. Spotify kann daran jederzeit etwas ändern.

## Bilderrahmen mit Familienfotos

Wenn niemand die Box bedient, zeigt sie Fotos aus einem Ordner. Am einfachsten ist ein NAS-Ordner, der wie beim Backup per CIFS eingebunden ist (siehe oben), zum Beispiel `/mnt/nas/Fotos/Familie`. Den Ordner trägst du auf der Eltern-Seite unter **Familie & Haus → Bilderrahmen** ein, mit „Ordner prüfen“ siehst du, wie viele Fotos gefunden wurden. JPG, PNG, WebP und iPhone-HEIC funktionieren (HEIC wird einmalig umgewandelt und zwischengespeichert). Die Fotos sind nur auf dem Bildschirm der Box zu sehen, andere Geräte im WLAN bekommen sie nicht.

## WLAN – auch bei Oma und Opa

Unter **Eltern-Seite → System → WLAN** trägst du beliebig viele WLANs ein, auch solche, die gerade nicht in der Nähe sind (z. B. bei den Großeltern). Die Box verbindet sich automatisch mit dem WLAN, das gerade da ist; mit „Bevorzugen“ legst du fest, welches gewinnt, wenn mehrere da sind. Passwörter werden nie wieder angezeigt.

Findet die Box 2 Minuten lang kein bekanntes WLAN, öffnet sie ein eigenes WLAN **„Kinderbox-Setup“** (das Passwort steht auf der Eltern-Seite und auf dem Display). Oben links erscheint dann „📶 Kein WLAN“. Antippen zeigt zwei QR-Codes: Der erste verbindet das Handy mit der Box, der zweite öffnet die Seite zum Eintragen des WLANs – ohne PIN. Danach verbindet sich die Box selbst. Alle 5 Minuten schaut die Box kurz, ob ein bekanntes WLAN wieder da ist.

Offline gespeicherte Hörspiele, Spiele und die eingebauten Geschichten laufen auch ganz ohne WLAN.


## Radio

Unter **Hören → 📻 Radio** laufen Kinder-Radiosender als Livestream (braucht Internet). Sender fügst du auf der Eltern-Seite unter **Hörspiele → 📻 Radio** hinzu: Vorschläge antippen oder nach Namen suchen. Die Senderliste kommt aus der offenen Radio-Browser-Datenbank; die Box holt vor jedem Abspielen die aktuelle Stream-Adresse. Nur freigegebene Sender erscheinen beim Kind. Mit ⏮/⏭ wechselt das Kind den Sender, der Schlaf-Timer gilt auch fürs Radio.
