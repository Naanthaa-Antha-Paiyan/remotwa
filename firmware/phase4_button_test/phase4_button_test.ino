// Phase 4, step 1: read ONE tactile switch and print PRESSED / RELEASED.
// Wiring: switch leg A -> GPIO6, switch leg B (diagonal leg) -> GND. No external resistor:
// the ESP32's internal pull-up holds the pin HIGH; pressing connects it to GND (LOW).
const int kButtonPin = 6;
const uint32_t kDebounceMs = 25;   // ignore contact "bounce" shorter than this

bool stableState = HIGH;           // HIGH = released, LOW = pressed
bool lastReading = HIGH;
uint32_t lastChange = 0;
uint32_t presses = 0;

void setup() {
  Serial.begin(115200);
  pinMode(kButtonPin, INPUT_PULLUP);
  delay(1500);
  Serial.println("button test ready on GPIO6. Press the switch.");
}

void loop() {
  bool reading = digitalRead(kButtonPin);
  if (reading != lastReading) { lastChange = millis(); lastReading = reading; }
  if ((millis() - lastChange) > kDebounceMs && reading != stableState) {
    stableState = reading;
    if (stableState == LOW) { presses++; Serial.printf("PRESSED  (#%lu)\n", (unsigned long)presses); }
    else                    { Serial.println("RELEASED"); }
  }
}
