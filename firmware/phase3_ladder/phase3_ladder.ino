// Phase 3 ladder test: four 1-second phases on GPIO5, 0.5 s dark between them.
//  1 steady ON   2 1kHz 50%   3 38kHz 50%   4 38kHz 90%
// Watch the LED through a phone camera and report which phases light up.
const int kPin = 5;
void pulse(uint32_t ms, uint32_t onUs, uint32_t offUs) {
  uint32_t end = millis() + ms;
  while ((int32_t)(millis() - end) < 0) {
    digitalWrite(kPin, HIGH); delayMicroseconds(onUs);
    digitalWrite(kPin, LOW);  delayMicroseconds(offUs);
  }
  digitalWrite(kPin, LOW);
}
void setup() {
  Serial.begin(115200);
  pinMode(kPin, OUTPUT);
  digitalWrite(kPin, LOW);
  delay(1500);
  Serial.println("ladder test start");
}
void loop() {
  Serial.println("phase 1: steady ON");     digitalWrite(kPin, HIGH); delay(1000); digitalWrite(kPin, LOW); delay(500);
  Serial.println("phase 2: 1 kHz 50%");     pulse(1000, 500, 500);  delay(500);
  Serial.println("phase 3: 38 kHz 50%");    pulse(1000, 13, 13);    delay(500);
  Serial.println("phase 4: 38 kHz 90%");    pulse(1000, 23, 3);     delay(500);
  Serial.println("---- cycle done, 1.5 s pause ----"); delay(1500);
}
