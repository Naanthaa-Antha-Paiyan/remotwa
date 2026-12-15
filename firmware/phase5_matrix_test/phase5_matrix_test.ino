// Phase 5 - diode key matrix test (2 rows x 4 columns = 8 keys)
//
// Wiring as built: diode stripe faces the ROW wire. Column pins are inputs with
// pull-up; rows are driven LOW one at a time; a pressed key pulls its column LOW.
//
//   rows:    Row 1 = GPIO 7,  Row 2 = GPIO 6
//   columns: Col 1..4 = GPIO 1, 2, 8, 9
//
// Serial (115200): every press/release is printed, plus a summary of which keys
// have been seen. Send 'r' to reset the "tested" list, 's' to print the summary.
// Optional OLED (SDA 12, SCL 11, addr 0x3C) shows a 4x2 grid:
//   solid box = held now, box with a dot = tested OK, empty box = not yet pressed.

#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>

const int kRows = 2, kCols = 4;
const int rowPins[kRows] = {7, 6};   // Row 1 = GPIO 7, Row 2 = GPIO 6
const int colPins[kCols] = {1, 2, 8, 9};   // Col 1..4 = GPIO 1, 2, 8, 9
const char* rowName[kRows] = {"Row 1", "Row 2"};

const int kSda = 12, kScl = 11;
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE);
bool haveOled = false;

bool held[kRows][kCols];
bool tested[kRows][kCols];
uint8_t stable[kRows][kCols];   // consecutive scans agreeing with `raw`
bool raw[kRows][kCols];
uint32_t presses[kRows][kCols];
bool dirty = true;

void scanRaw() {
  // Diodes are wired stripe-toward-row, so we drive each ROW low and read the COLUMNS.
  for (int r = 0; r < kRows; r++) {
    pinMode(rowPins[r], OUTPUT);
    digitalWrite(rowPins[r], LOW);
    delayMicroseconds(60);
    for (int c = 0; c < kCols; c++) raw[r][c] = (digitalRead(colPins[c]) == LOW);
    pinMode(rowPins[r], INPUT);          // release the row (high-Z)
  }
}

int testedCount() {
  int n = 0;
  for (int r = 0; r < kRows; r++) for (int c = 0; c < kCols; c++) n += tested[r][c];
  return n;
}

void printSummary() {
  Serial.printf("--- tested %d/%d ---\n", testedCount(), kRows * kCols);
  for (int r = 0; r < kRows; r++) {
    Serial.printf("%s: ", rowName[r]);
    for (int c = 0; c < kCols; c++) Serial.printf("[Col %d %s] ", c + 1, tested[r][c] ? "OK  " : "----");
    Serial.println();
  }
}

void draw() {
  if (!haveOled) return;
  oled.clearBuffer();
  oled.setFont(u8g2_font_6x10_tf);
  char buf[24];
  snprintf(buf, sizeof buf, "Keys tested: %d/%d", testedCount(), kRows * kCols);
  oled.drawStr(0, 9, buf);
  const int w = 28, h = 22, gap = 4, x0 = 4, y0 = 16;
  for (int r = 0; r < kRows; r++) {
    for (int c = 0; c < kCols; c++) {
      int x = x0 + c * (w + gap), y = y0 + r * (h + gap);
      if (held[r][c]) oled.drawBox(x, y, w, h);
      else {
        oled.drawFrame(x, y, w, h);
        if (tested[r][c]) oled.drawBox(x + w / 2 - 3, y + h / 2 - 3, 6, 6);
      }
    }
  }
  oled.sendBuffer();
}

void setup() {
  Serial.begin(115200);
  uint32_t t = millis();
  while (!Serial && millis() - t < 3000) delay(10);
  for (int r = 0; r < kRows; r++) pinMode(rowPins[r], INPUT);
  for (int c = 0; c < kCols; c++) pinMode(colPins[c], INPUT_PULLUP);

  Wire.begin(kSda, kScl);
  Wire.beginTransmission(0x3C);
  haveOled = (Wire.endTransmission() == 0);
  if (haveOled) { oled.setBusClock(400000); oled.begin(); }
  Serial.printf("\nMatrix test ready. OLED: %s\n", haveOled ? "found" : "not found (serial only)");
  Serial.println("Press each key. 'r' = reset tested list, 's' = summary.");
  printSummary();
}

void loop() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == 'r') { memset(tested, 0, sizeof tested); memset(presses, 0, sizeof presses); dirty = true; Serial.println("reset"); }
    if (ch == 's') printSummary();
  }

  scanRaw();
  for (int r = 0; r < kRows; r++) for (int c = 0; c < kCols; c++) {
    if (raw[r][c] == held[r][c]) { stable[r][c] = 0; continue; }
    if (++stable[r][c] < 4) continue;      // ~4 scans of agreement = debounced
    stable[r][c] = 0;
    held[r][c] = raw[r][c];
    dirty = true;
    if (held[r][c]) {
      presses[r][c]++;
      bool first = !tested[r][c];
      tested[r][c] = true;
      Serial.printf("PRESS   %s, Col %d  (row GPIO %d, col GPIO %d)  x%lu%s\n",
                    rowName[r], c + 1, rowPins[r], colPins[c], (unsigned long)presses[r][c],
                    first ? "  <- first time OK" : "");
      if (first && testedCount() == kRows * kCols) Serial.println("*** ALL 8 KEYS WORK ***");
    } else {
      Serial.printf("release %s, Col %d\n", rowName[r], c + 1);
    }
  }

  // Warn if a whole row/column looks shorted (everything "pressed" at once).
  int down = 0;
  for (int r = 0; r < kRows; r++) for (int c = 0; c < kCols; c++) down += held[r][c];
  static bool warned = false;
  if (down >= 6 && !warned) { Serial.println("WARNING: 6+ keys held at once - check for a short between a row and column wire"); warned = true; }
  if (down == 0) warned = false;

  if (dirty) { draw(); dirty = false; }
  delay(3);
}
