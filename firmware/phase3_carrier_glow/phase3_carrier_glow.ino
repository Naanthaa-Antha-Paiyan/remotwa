// Carrier glow test: 38 kHz pulses (about 1/3 duty) on GPIO5 for 1 s, then 1 s off.
// A phone camera averages the pulses, so the LED should look steadily lit during the "on" second.
// If it stays dark here but lights in phase3_glow (steady on), the transistor stage is not
// following fast switching.
const int kPin = 5;
void carrier(uint32_t ms) {
  uint32_t end = millis() + ms;
  while ((int32_t)(millis() - end) < 0) {
    digitalWrite(kPin, HIGH); delayMicroseconds(8);
    digitalWrite(kPin, LOW);  delayMicroseconds(17);
  }
}
void setup() {
  Serial.begin(115200);
  pinMode(kPin, OUTPUT);
  digitalWrite(kPin, LOW);
  delay(1500);
  Serial.println("carrier glow test: 1s of 38kHz, 1s off");
}
void loop() {
  Serial.println("38kHz ON");  carrier(1000);
  digitalWrite(kPin, LOW);
  Serial.println("OFF");       delay(1000);
}
