// Phase 3 glow test: turn the IR LED driver (GPIO5 -> 2.2k -> 2N2222A base) fully ON for 1 s,
// OFF for 1 s. Watch the LED through a phone camera. Not a protocol test; just on/off.
const int kPin = 5;
void setup() {
  Serial.begin(115200);
  pinMode(kPin, OUTPUT);
  delay(1500);
  Serial.println("glow test: GPIO5 1s ON / 1s OFF");
}
void loop() {
  digitalWrite(kPin, HIGH); Serial.println("GPIO5 HIGH (LED should be ON)");  delay(1000);
  digitalWrite(kPin, LOW);  Serial.println("GPIO5 LOW  (LED should be OFF)"); delay(1000);
}
