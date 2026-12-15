// Phase 4, step 2: one tactile switch (GPIO6 -> GND) sends one IR command on each press.
// IR LED driver on GPIO5 (see docs/phase3-transmitter.md). Serial keys from phase3_ir_send still work.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>

const int kButtonPin = 6;
const uint16_t kIrLedPin = 5;
const uint32_t kDebounceMs = 25;

// What the button sends. Change these two lines to send something else:
const uint32_t kButtonCode = 0xCF8976;            // Atomberg fan On/Off (NEC)
const char*    kButtonLabel = "fan On/Off";

IRsend irsend(kIrLedPin);
bool stableState = HIGH, lastReading = HIGH;
uint32_t lastChange = 0;

void sendNec(uint32_t data, const char* label) {
  uint32_t t0 = micros();
  irsend.sendNEC(data, 32);
  uint32_t us = micros() - t0;
  Serial.printf("sent: %s (0x%lX) in %lu us\n", label, (unsigned long)data, (unsigned long)us);
}

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);   // never wait for a USB host: prints are dropped if nobody is listening
  pinMode(kButtonPin, INPUT_PULLUP);
  irsend.begin();
  delay(1500);
  Serial.printf("button on GPIO6 sends: %s\n", kButtonLabel);
}

void loop() {
  bool reading = digitalRead(kButtonPin);
  if (reading != lastReading) { lastChange = millis(); lastReading = reading; }
  if ((millis() - lastChange) > kDebounceMs && reading != stableState) {
    stableState = reading;
    if (stableState == LOW) {                       // pressed
      Serial.printf("PRESSED at %lu ms\n", (unsigned long)millis());
      sendNec(kButtonCode, kButtonLabel);
    }
  }
}
