// Phase 1 diagnostic: serial heartbeat + (optional) LED blink.
// ESP32-S3 SuperMini: onboard LED is on GPIO48 on most clones (WS2812 RGB on some, plain LED on others).
// Not verified yet - we will confirm on hardware.
#define LED_PIN 48

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("ESP32-S3 SuperMini alive");
  Serial.printf("Chip: %s rev %d, %d cores, %lu MHz\n", ESP.getChipModel(), ESP.getChipRevision(), ESP.getChipCores(), (unsigned long)ESP.getCpuFreqMHz());
  Serial.printf("Flash: %lu bytes\n", (unsigned long)ESP.getFlashChipSize());
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  static uint32_t n = 0;
  digitalWrite(LED_PIN, HIGH); delay(500);
  digitalWrite(LED_PIN, LOW);  delay(500);
  Serial.printf("tick %lu\n", (unsigned long)n++);
}
