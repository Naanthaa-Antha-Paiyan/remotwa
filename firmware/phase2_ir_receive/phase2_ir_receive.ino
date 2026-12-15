// Phase 2: IR receiver capture + decode.
// Wiring: TSOP38238 OUT -> GPIO4, GND -> GND, VCC -> 3V3.
// Point a remote at the sensor, press a button, read the serial monitor.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRrecv.h>
#include <IRutils.h>
#include <IRac.h>

const uint16_t kRecvPin = 4;
const uint16_t kCaptureBufferSize = 1024;  // large: AC remotes send long messages
const uint8_t  kCaptureTimeoutMs = 50;            // AC messages have gaps; 50ms groups them

IRrecv irrecv(kRecvPin, kCaptureBufferSize, kCaptureTimeoutMs, true);
decode_results results;

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("IR receiver ready on GPIO4. Press a remote button...");
  irrecv.setUnknownThreshold(12);  // ignore tiny noise bursts
  irrecv.enableIRIn();
}

void loop() {
  // Status line every 2s: proves the sketch runs and shows the sensor pin level.
  // The TSOP output idles HIGH (1); it pulses LOW while a remote is sending.
  static uint32_t lastStatus = 0;
  if (millis() - lastStatus > 2000) {
    lastStatus = millis();
    Serial.printf("alive, GPIO4 level=%d\n", digitalRead(kRecvPin));
  }
  if (irrecv.decode(&results)) {
    Serial.println("=====================================");
    Serial.printf("Time: %lu ms\n", (unsigned long)millis());
    Serial.print(resultToHumanReadableBasic(&results));
    String desc = IRAcUtils::resultAcToString(&results);  // full AC state if recognised
    if (desc.length()) Serial.println("AC state: " + desc);
    Serial.println(resultToSourceCode(&results));         // raw timings / state bytes
    irrecv.resume();
  }
  yield();
}
