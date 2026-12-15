// Phase 3 carrier test: bypass the IRsend library. Generate 38 kHz bursts by hand on GPIO5
// and see if the TSOP (GPIO4) reports ANY capture. Aim the LED at the TSOP window from ~1-2 cm.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRrecv.h>
#include <IRutils.h>

const int kSendPin = 5;
IRrecv irrecv(4, 1024, 50, true);
decode_results results;

void burst(uint32_t us) {                 // 38 kHz carrier, ~1/3 duty, for 'us' microseconds
  uint32_t end = micros() + us;
  while ((int32_t)(micros() - end) < 0) {
    digitalWrite(kSendPin, HIGH); delayMicroseconds(8);
    digitalWrite(kSendPin, LOW);  delayMicroseconds(17);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(kSendPin, OUTPUT);
  digitalWrite(kSendPin, LOW);
  delay(1500);
  irrecv.setUnknownThreshold(12);
  irrecv.enableIRIn();
  Serial.println("carrier test: manual 38kHz bursts on GPIO5, listening on GPIO4");
}

void loop() {
  static uint32_t last = 0, n = 0;
  if (millis() - last > 2000) {
    last = millis();
    burst(9000); delay(4);                // NEC-like header mark + space
    for (int i = 0; i < 8; i++) { burst(560); delayMicroseconds(560); }
    burst(560);
    Serial.printf("sent burst #%lu\n", (unsigned long)++n);
  }
  if (irrecv.decode(&results)) {
    Serial.printf("capture: protocol=%s, bits=%u, rawlen=%u\n", typeToString(results.decode_type).c_str(), results.bits, results.rawlen);
    irrecv.resume();
  }
  yield();
}
