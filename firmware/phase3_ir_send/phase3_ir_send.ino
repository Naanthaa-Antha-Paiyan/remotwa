// Phase 3: IR transmit test. Sends real codes captured in docs/ir-captures.md,
// only when a command arrives over serial (115200 baud). Nothing is sent automatically.
//   Fan (NEC, addr 0xF300):  f = On/Off   1..5 = speed 1..5   b = boost
//   Slab light (NEC, 0x80):  l = On/Off   t = temperature change   u = brightness up   d = brightness down
// Wiring: GPIO5 -> 2.2k -> 2N2222A base; emitter -> GND; collector -> IR LED cathode; LED anode -> 100R -> 5V.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>

const uint16_t kIrLedPin = 5;
IRsend irsend(kIrLedPin);

void sendNec(uint32_t data, const char* label) {
  irsend.sendNEC(data, 32);
  Serial.printf("sent: %s (0x%lX)\n", label, (unsigned long)data);
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  irsend.begin();
  Serial.println("IR sender ready on GPIO5. Commands: fan f,1-5,b | light l,t,u,d");
}

void loop() {
  while (Serial.available()) {
    switch (Serial.read()) {
      case 'f': sendNec(0xCF8976, "fan On/Off"); break;
      case '1': sendNec(0xCFD12E, "fan speed 1"); break;
      case '2': sendNec(0xCF09F6, "fan speed 2"); break;
      case '3': sendNec(0xCF51AE, "fan speed 3"); break;
      case '4': sendNec(0xCFC936, "fan speed 4"); break;
      case '5': sendNec(0xCF11EE, "fan speed 5"); break;
      case 'b': sendNec(0xCFF10E, "fan boost"); break;
      case 'l': sendNec(0x1FE807F, "light On/Off"); break;
      case 't': sendNec(0x1FEFF00, "light temperature change"); break;
      case 'u': sendNec(0x1FE48B7, "light brightness up"); break;
      case 'd': sendNec(0x1FE7887, "light brightness down"); break;
      default: break;
    }
  }
}
