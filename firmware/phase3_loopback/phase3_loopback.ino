// Phase 3 loopback test: send an NEC frame from the IR LED (GPIO5) every 2 s and
// listen with the TSOP (GPIO4). If the LED chain works, the TSOP decodes our own frame.
// Point the LED at the TSOP dome from ~3-5 cm.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>
#include <IRrecv.h>
#include <IRutils.h>

const uint16_t kSendPin = 5;
const uint16_t kRecvPin = 4;
IRsend irsend(kSendPin);
IRrecv irrecv(kRecvPin, 1024, 50, true);
decode_results results;
uint32_t sent = 0, heard = 0;

void setup() {
  Serial.begin(115200);
  delay(1500);
  irsend.begin();
  irrecv.setUnknownThreshold(12);
  irrecv.enableIRIn();
  Serial.println("Loopback test: LED on GPIO5 -> TSOP on GPIO4");
}

void loop() {
  static uint32_t last = 0;
  if (millis() - last > 2000) {
    last = millis();
    irsend.sendNEC(0x00FF00FF, 32);
    sent++;
    Serial.printf("sent #%lu\n", (unsigned long)sent);
  }
  if (irrecv.decode(&results)) {
    Serial.printf("capture: protocol=%s, bits=%u, rawlen=%u, value=0x%llX\n", typeToString(results.decode_type).c_str(), results.bits, results.rawlen, (unsigned long long)results.value);
    if (results.decode_type == NEC && results.value == 0x00FF00FF) {
      heard++;
      Serial.printf("HEARD our own frame! (%lu heard / %lu sent)\n", (unsigned long)heard, (unsigned long)sent);
    }
    irrecv.resume();
  }
  yield();
}
