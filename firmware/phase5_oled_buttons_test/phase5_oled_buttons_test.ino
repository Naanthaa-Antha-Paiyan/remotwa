// Phase 5: bench test for a 0.96" SSD1306 OLED (I2C) + 4 push buttons.
// Needs the U8g2 library (Library Manager: "U8g2" by oliver).  Board: ESP32S3 Dev Module, CDCOnBoot=cdc.
//
// Test wiring (USB powered)
//   OLED GND -> GND, VDD/VCC -> 3V3, SCK/SCL -> GPIO11, SDA -> GPIO12 (confirmed working)
//   Buttons: one leg to GPIO 6 / 7 / 8 / 9, other leg to GND (internal pull-ups, no resistors)
//
// What you should see: a title, four boxes that fill in while you hold each button, a press counter for each,
// and the time since boot. Everything is also printed on the serial monitor (115200).
// Serial commands: 'r' = reset counters, 's' = scan the I2C bus again.
#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>

// ---- pins (change here) ----
const int kSda = 12, kScl = 11;   // confirmed working: SDA wire on GPIO12, SCK/SCL on GPIO11
const int kBtnPin[4] = {6, 7, 8, 9};
const uint8_t kOledAddr = 0x3C;                 // 0x3C on nearly all 0.96" modules, a few use 0x3D
const uint32_t kDebounceMs = 25;

// Set to 1 to bit-bang I2C on any two pins instead of the hardware I2C (slower, but a good fallback if the screen stays blank).
#define USE_SW_I2C 0
#if USE_SW_I2C
U8G2_SSD1306_128X64_NONAME_F_SW_I2C u8g2(U8G2_R0, /*clock=*/kScl, /*data=*/kSda, U8X8_PIN_NONE);
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0, U8X8_PIN_NONE);
#endif

struct Btn { bool stable, last; uint32_t changedAt; uint32_t count; };
Btn btn[4];
bool oledFound = false;
char lastEvent[24] = "none yet";
uint32_t lastDraw = 0;
bool dirty = true;

bool probe(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

void scanBus() {
  Serial.printf("I2C scan on SDA=GPIO%d SCL=GPIO%d:\n", kSda, kScl);
  int found = 0;
  for (uint8_t a = 1; a < 127; a++) {
    if (probe(a)) { Serial.printf("  device at 0x%02X%s\n", a, (a == 0x3C || a == 0x3D) ? "  <- OLED" : ""); found++; }
  }
  if (!found) Serial.println("  nothing found: check GND/3V3, swap SDA and SCL, check solder joints");
}

void draw() {
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tr);
  u8g2.drawStr(0, 9, "OLED + 4 BUTTON TEST");
  for (int i = 0; i < 4; i++) {
    int x = i * 32;                                   // 4 boxes of 30 px with 2 px gaps
    bool down = btn[i].stable == LOW;
    u8g2.setDrawColor(1);
    if (down) u8g2.drawBox(x, 14, 30, 22); else u8g2.drawFrame(x, 14, 30, 22);
    u8g2.setDrawColor(down ? 0 : 1);
    char label[4]; snprintf(label, sizeof label, "B%d", i + 1);
    u8g2.setFont(u8g2_font_8x13B_tr);
    u8g2.drawStr(x + 7, 31, label);
    u8g2.setDrawColor(1);
    u8g2.setFont(u8g2_font_5x8_tr);
    char n[8]; snprintf(n, sizeof n, "%lu", (unsigned long)btn[i].count);
    u8g2.drawStr(x + 2, 46, n);
  }
  u8g2.setFont(u8g2_font_5x8_tr);
  char line[32];
  snprintf(line, sizeof line, "last: %s", lastEvent);
  u8g2.drawStr(0, 56, line);
  snprintf(line, sizeof line, "up %lus", (unsigned long)(millis() / 1000));
  u8g2.drawStr(0, 64, line);
  u8g2.sendBuffer();
}

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  for (int i = 0; i < 4; i++) {
    pinMode(kBtnPin[i], INPUT_PULLUP);
    btn[i] = {HIGH, HIGH, 0, 0};
  }
#if !USE_SW_I2C
  Wire.setPins(kSda, kScl);
#endif
  u8g2.setI2CAddress(kOledAddr * 2);                  // U8g2 wants the 8-bit address
  u8g2.begin();
  delay(1500);                                        // time to open the serial monitor
  Serial.println("\nphase5 OLED + buttons test");
#if !USE_SW_I2C
  scanBus();
  oledFound = probe(kOledAddr);
#else
  oledFound = true;                                   // cannot probe a bit-banged bus with Wire; look at the screen
#endif
  Serial.printf("OLED at 0x%02X: %s\n", kOledAddr, oledFound ? "found" : "NOT FOUND (buttons still work, see serial)");
  Serial.println("buttons: B1=GPIO6 B2=GPIO7 B3=GPIO8 B4=GPIO9");
  if (oledFound) draw();
}

void loop() {
  uint32_t now = millis();
  for (int i = 0; i < 4; i++) {
    bool reading = digitalRead(kBtnPin[i]);
    if (reading != btn[i].last) { btn[i].changedAt = now; btn[i].last = reading; }
    if ((now - btn[i].changedAt) > kDebounceMs && reading != btn[i].stable) {
      btn[i].stable = reading;
      if (reading == LOW) {
        btn[i].count++;
        snprintf(lastEvent, sizeof lastEvent, "B%d pressed", i + 1);
        Serial.printf("PRESS   B%d (GPIO%d)  count %lu\n", i + 1, kBtnPin[i], (unsigned long)btn[i].count);
      } else {
        snprintf(lastEvent, sizeof lastEvent, "B%d released", i + 1);
        Serial.printf("release B%d\n", i + 1);
      }
      dirty = true;
    }
  }
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'r') { for (int i = 0; i < 4; i++) btn[i].count = 0; snprintf(lastEvent, sizeof lastEvent, "counters reset"); dirty = true; }
    else if (c == 's') {
#if !USE_SW_I2C
      scanBus();
#endif
    }
  }
  if (oledFound && (dirty || now - lastDraw > 1000)) {   // redraw on change, and once a second for the uptime
    draw(); lastDraw = now; dirty = false;
  }
}
