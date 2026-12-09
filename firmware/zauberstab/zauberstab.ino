/*
  Kinderbox-Zauberstab
  --------------------
  Hardware: ESP32-C3 SuperMini (oder anderes ESP32), MPU6050 (I2C), ein Taster, optional WS2812-LED in der Spitze.
  Bedienung: Taster gedrückt halten, Zauber schwingen, loslassen. Der Stab erkennt die Geste und schickt sie an die Box.

  Gesten (Stab zeigt nach vorne, Taster oben):
    kreis       – Kreis in die Luft malen      (Drehung um die Längsachse/z > 300°)
    hoch        – nach oben schwingen           (Nickbewegung nach oben)
    runter      – nach unten schwingen
    schuetteln  – kräftig schütteln            (mehrere Beschleunigungsspitzen)
    stoss       – nach vorne stoßen            (Spitze in Längsrichtung, wenig Drehung)

  Hängt die Erkennung bei deinem Einbau, passe die Achsen unten an (AX_*, GX_*), oder schalte
  DEBUG_MOTION ein und schau dir im seriellen Monitor die Werte an.
*/
#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>

// ===== Einstellungen =====
const char* WIFI_SSID = "DEIN-WLAN";
const char* WIFI_PASS = "DEIN-PASSWORT";
const char* BOX_HOST  = "kinderbox";      // mDNS-Name der Box (kinderbox.local)
const uint16_t BOX_PORT = 80;
const char* WAND_TOKEN = "zauberstab";     // muss zu "wandToken" in /etc/kinderbox/config.json passen

const int PIN_SDA = 6, PIN_SCL = 7;        // MPU6050
const int PIN_BTN = 3;                     // Taster gegen GND
const int PIN_LED = 8;                     // WS2812 oder Onboard-LED
const bool LED_IS_RGB = true;              // false = einfache LED
#define DEBUG_MOTION 0

// Achsenzuordnung (Index 0=x, 1=y, 2=z des MPU6050)
const int AX_LONG = 0;   // Beschleunigung entlang des Stabs (für "stoss")
const int GX_ROLL = 0;   // Drehung um die Längsachse (für "kreis")
const int GX_PITCH = 1;  // Nicken (für "hoch"/"runter")

// ===== MPU6050 ohne Zusatzbibliothek =====
const uint8_t MPU = 0x68;
void mpuWrite(uint8_t reg, uint8_t val){ Wire.beginTransmission(MPU); Wire.write(reg); Wire.write(val); Wire.endTransmission(); }
bool mpuRead(float acc[3], float gyr[3]){
  Wire.beginTransmission(MPU); Wire.write(0x3B); if(Wire.endTransmission(false)!=0) return false;
  if(Wire.requestFrom((int)MPU, 14) != 14) return false;
  int16_t v[7]; for(int i=0;i<7;i++){ v[i] = (Wire.read()<<8) | Wire.read(); }
  for(int i=0;i<3;i++){ acc[i] = v[i] / 4096.0f; gyr[i] = v[i+4] / 32.8f; } // ±8 g, ±1000 °/s
  return true;
}

void led(uint8_t r, uint8_t g, uint8_t b){
  if(LED_IS_RGB){
  #if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
    rgbLedWrite(PIN_LED, r, g, b);
  #else
    neopixelWrite(PIN_LED, r, g, b);
  #endif
  } else digitalWrite(PIN_LED, (r||g||b) ? HIGH : LOW);
}

IPAddress boxIp;
bool resolveBox(){
  if(boxIp != IPAddress(0,0,0,0)) return true;
  IPAddress ip = MDNS.queryHost(BOX_HOST, 2000);
  if(ip == IPAddress(0,0,0,0)) return false;
  boxIp = ip; return true;
}

void sendSpell(const char* spell){
  if(WiFi.status()!=WL_CONNECTED || !resolveBox()){ led(40,0,0); delay(300); led(0,0,0); return; }
  HTTPClient http;
  String url = String("http://") + boxIp.toString() + ":" + BOX_PORT + "/api/wand";
  http.begin(url); http.addHeader("Content-Type","application/json");
  int code = http.POST(String("{\"spell\":\"") + spell + "\",\"token\":\"" + WAND_TOKEN + "\"}");
  http.end();
  if(code < 200 || code >= 300){ boxIp = IPAddress(0,0,0,0); led(40,0,0); delay(300); }
}

void sparkle(){ for(int i=0;i<12;i++){ led(random(40,255), random(40,200), random(80,255)); delay(40);} led(0,0,0); }

void setup(){
  Serial.begin(115200);
  pinMode(PIN_BTN, INPUT_PULLUP);
  if(!LED_IS_RGB) pinMode(PIN_LED, OUTPUT);
  Wire.begin(PIN_SDA, PIN_SCL); Wire.setClock(400000);
  mpuWrite(0x6B, 0x00);      // aufwecken
  mpuWrite(0x1C, 0x10);      // ±8 g
  mpuWrite(0x1B, 0x10);      // ±1000 °/s
  mpuWrite(0x1A, 0x03);      // Tiefpass 44 Hz
  WiFi.mode(WIFI_STA); WiFi.begin(WIFI_SSID, WIFI_PASS);
  for(int i=0;i<40 && WiFi.status()!=WL_CONNECTED;i++){ led(0,0,20); delay(150); led(0,0,0); delay(100); }
  MDNS.begin("zauberstab");
  led(0,30,0); delay(400); led(0,0,0);
}

void loop(){
  if(digitalRead(PIN_BTN)==HIGH){ delay(10); return; }
  // Taster gedrückt: Bewegung aufzeichnen
  float rollSum=0, pitchSum=0, peakLong=0, rotAbs=0; int shakes=0; bool above=false;
  unsigned long t0=millis(), last=micros();
  led(20,10,40);
  while(digitalRead(PIN_BTN)==LOW && millis()-t0<4000){
    float a[3], g[3]; if(!mpuRead(a,g)){ delay(5); continue; }
    unsigned long now=micros(); float dt=(now-last)/1e6f; last=now;
    rollSum  += g[GX_ROLL]*dt;
    pitchSum += g[GX_PITCH]*dt;
    rotAbs   += (fabsf(g[0])+fabsf(g[1])+fabsf(g[2]))*dt;
    float mag = sqrtf(a[0]*a[0]+a[1]*a[1]+a[2]*a[2]);
    if(mag>2.2f && !above){ shakes++; above=true; } else if(mag<1.4f) above=false;
    if(fabsf(a[AX_LONG])>peakLong) peakLong=fabsf(a[AX_LONG]);
  #if DEBUG_MOTION
    Serial.printf("roll %.0f pitch %.0f rot %.0f shakes %d long %.2f\n", rollSum, pitchSum, rotAbs, shakes, peakLong);
  #endif
    delay(5);
  }
  led(0,0,0);
  if(millis()-t0 < 150){ delay(50); return; }      // nur kurz getippt
  const char* spell = nullptr;
  if(fabsf(rollSum) > 300)            spell = "kreis";
  else if(shakes >= 4)                spell = "schuetteln";
  else if(pitchSum > 60)              spell = "hoch";
  else if(pitchSum < -60)             spell = "runter";
  else if(peakLong > 2.0f && rotAbs < 120) spell = "stoss";
  Serial.printf("Zauber: %s\n", spell ? spell : "(keiner)");
  if(spell){ sparkle(); sendSpell(spell); }
  else { led(30,0,0); delay(200); led(0,0,0); }
  while(digitalRead(PIN_BTN)==LOW) delay(10);
}
