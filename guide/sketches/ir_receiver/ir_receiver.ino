#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRrecv.h>
#include <IRutils.h>

const uint16_t kRecvPin = 4;               // sensor OUT pin goes to GPIO 4
IRrecv irrecv(kRecvPin, 1024, 50, true);   // big buffer: AC remotes send long messages
decode_results results;

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("Ready. Point a remote at the sensor and press a button...");
  irrecv.enableIRIn();
}

void loop() {
  if (irrecv.decode(&results)) {
    Serial.println("-------------------------");
    Serial.print(resultToHumanReadableBasic(&results));
    Serial.println(resultToSourceCode(&results));
    irrecv.resume();
  }
}
