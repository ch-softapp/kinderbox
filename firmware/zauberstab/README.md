# Zauberstab

Ein Holzstab mit ESP32 und Bewegungssensor. Taster gedrückt halten, schwingen, loslassen – die Box zaubert.

## Teile

| Teil | Hinweis |
|---|---|
| ESP32-C3 SuperMini | klein genug für einen Stab, USB-C |
| MPU6050-Modul (GY-521) | I2C: SDA → GPIO 6, SCL → GPIO 7, VCC 3,3 V |
| Taster | zwischen GPIO 3 und GND |
| WS2812-LED (optional) | Daten an GPIO 8, leuchtet beim Zaubern |
| LiPo 1S + Lade-/Schutzmodul (z. B. TP4056) | oder Knopfzellenhalter mit 2×CR2032 nur für kurze Zeit |

## Flashen

1. Arduino IDE mit „esp32“-Boardpaket (Espressif) installieren.
2. Board **ESP32C3 Dev Module** wählen, „USB CDC On Boot: Enabled“.
3. In `zauberstab.ino` WLAN-Name, Passwort und `WAND_TOKEN` eintragen. Der Token muss zu `wandToken` in `/etc/kinderbox/config.json` auf der Box passen.
4. Hochladen. Die LED blinkt blau beim Verbinden und kurz grün, wenn der Stab bereit ist.

Es werden keine Zusatzbibliotheken gebraucht.

## Gesten

| Geste | Zauber auf der Box |
|---|---|
| Kreis | Licht an/aus |
| Nach oben schwingen | Licht heller und Fanfare |
| Nach unten schwingen | Licht dunkler, Box leiser |
| Schütteln | Konfetti, das Box-Wesen tanzt |
| Nach vorne stoßen | Zufallsgeräusch |

Wenn eine Geste nicht erkannt wird, `#define DEBUG_MOTION 1` setzen, im seriellen Monitor (115200 Baud) die Werte ansehen und die Achsen `AX_LONG`, `GX_ROLL`, `GX_PITCH` an deinen Einbau anpassen.

## Testen ohne Stab

```
curl -X POST http://kinderbox.local/api/wand -H 'content-type: application/json' \
     -d '{"spell":"schuetteln","token":"zauberstab"}'
```
