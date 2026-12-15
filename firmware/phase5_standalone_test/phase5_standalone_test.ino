// Phase 5 - standalone hardware test (runs from battery, no computer needed)
//
//  * OLED: top line = battery voltage, percent and a bar.
//          below   = 4x2 key grid (Row 2 on top, Row 1 below, as on the case) + the red key.
//          bottom  = how many of the 9 keys have been pressed at least once.
//  * Box legend: solid = held now, dot inside = tested OK, empty = not pressed yet.
//  * Battery: GPIO 3 reads half the battery voltage through two 220k resistors.
//  * Keys: matrix rows GPIO 7 (Row 1) and 6 (Row 2) are driven low, columns
//          GPIO 1, 2, 8, 9 (Col 1..4) are read with pull-ups (diode stripe faces the row).
//          Red key: GPIO 13 to GND.
//  * Knob: CLK GPIO 10, DT GPIO 11, SW (push) GPIO 12, module powered from 3V3.
//          Tests: turn clockwise, turn counter-clockwise, push. Shown top-right and bottom-right.
//  * OLED pins are auto-detected at boot among a few likely pairs, so no setup is needed.
//  * Serial output is optional and never blocks, so it works with no computer attached.

#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>

// ---- pins -----------------------------------------------------------------
const int kRows = 2, kCols = 4;
const int rowPins[kRows] = {7, 6};          // Row 1, Row 2
const int colPins[kCols] = {1, 2, 8, 9};    // Col 1..4
const int kRedKey = 13;
const int kBatPin = 3;
const int kKnobClk = 10, kKnobDt = 11, kKnobSw = 12;

// ---- battery --------------------------------------------------------------
const float kDividerRatio = 2.0f;   // two equal 220k resistors
const float kCal = 1.00f;           // calibration: set to (multimeter volts / displayed volts)
const float kNoBatteryV = 2.5f;     // below this = rocker off / no battery

struct Pt { float v; int pct; };
const Pt kCurve[] = {{4.20f,100},{4.11,90},{4.02,80},{3.95,70},{3.87,60},{3.84,50},
                     {3.80,40},{3.77,30},{3.73,20},{3.69,10},{3.61,5},{3.50,0}};
const int kCurveN = sizeof(kCurve) / sizeof(kCurve[0]);

int percentFromVolts(float v) {
  if (v >= kCurve[0].v) return 100;
  if (v <= kCurve[kCurveN - 1].v) return 0;
  for (int i = 0; i < kCurveN - 1; i++) {
    if (v <= kCurve[i].v && v > kCurve[i + 1].v) {
      float t = (v - kCurve[i + 1].v) / (kCurve[i].v - kCurve[i + 1].v);
      return (int)(kCurve[i + 1].pct + t * (kCurve[i].pct - kCurve[i + 1].pct) + 0.5f);
    }
  }
  return 0;
}

float readBatteryVolts() {
  uint32_t sum = 0;
  for (int i = 0; i < 32; i++) { sum += analogReadMilliVolts(kBatPin); delayMicroseconds(200); }
  return (sum / 32.0f) / 1000.0f * kDividerRatio * kCal;
}

// ---- OLED -----------------------------------------------------------------
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE);
bool haveOled = false;

bool probe(int sda, int scl) {
  Wire.end();
  Wire.begin(sda, scl);
  Wire.beginTransmission(0x3C);
  return Wire.endTransmission() == 0;
}

void findOled() {
  const int pairs[][2] = {{43, 44}, {44, 43}};   // GPIO 11/12 are the knob, so not probed
  for (auto& p : pairs) {
    if (probe(p[0], p[1])) {
      haveOled = true;
      Serial.printf("OLED found on SDA=%d SCL=%d\n", p[0], p[1]);
      break;
    }
  }
  if (haveOled) { oled.setBusClock(400000); oled.begin(); }
  else Serial.println("OLED not found");
}

// ---- key state ------------------------------------------------------------
const int kKeys = kRows * kCols + 2;        // 8 matrix keys + red key + knob push
const int kRedIdx = kRows * kCols, kKnobIdx = kRows * kCols + 1;
const int kTotalTests = kKeys + 2;           // + knob turned CW + knob turned CCW
bool knobCwOk = false, knobCcwOk = false;
long knobPos = 0;
bool rawK[kKeys], heldK[kKeys], testedK[kKeys];
uint8_t stableK[kKeys];

int testedCount() { int n = knobCwOk + knobCcwOk; for (int i = 0; i < kKeys; i++) n += testedK[i]; return n; }

void scanRaw() {
  for (int r = 0; r < kRows; r++) {
    pinMode(rowPins[r], OUTPUT);
    digitalWrite(rowPins[r], LOW);
    delayMicroseconds(60);
    for (int c = 0; c < kCols; c++) rawK[r * kCols + c] = (digitalRead(colPins[c]) == LOW);
    pinMode(rowPins[r], INPUT);
  }
  rawK[kRedIdx] = (digitalRead(kRedKey) == LOW);
  rawK[kKnobIdx] = (digitalRead(kKnobSw) == LOW);
}

// Quadrature decoder: 4 valid steps = one detent.
bool updateKnob() {
  static const int8_t tbl[16] = {0,-1,1,0, 1,0,0,-1, -1,0,0,1, 0,1,-1,0};
  static uint8_t prev = 0;
  static int acc = 0;
  uint8_t cur = (digitalRead(kKnobClk) << 1) | digitalRead(kKnobDt);
  if (cur == prev) return false;
  acc += tbl[(prev << 2) | cur];
  prev = cur;
  if (acc >= 4)  { acc = 0; knobPos++; if (!knobCwOk)  Serial.println("Knob CW OK");  knobCwOk = true;  return true; }
  if (acc <= -4) { acc = 0; knobPos--; if (!knobCcwOk) Serial.println("Knob CCW OK"); knobCcwOk = true; return true; }
  return false;
}

bool updateKeys() {
  bool changed = false;
  scanRaw();
  for (int i = 0; i < kKeys; i++) {
    if (rawK[i] == heldK[i]) { stableK[i] = 0; continue; }
    if (++stableK[i] < 4) continue;
    stableK[i] = 0;
    heldK[i] = rawK[i];
    changed = true;
    if (heldK[i]) {
      testedK[i] = true;
      if (i < kRows * kCols) Serial.printf("PRESS Row %d, Col %d\n", (i / kCols) + 1, (i % kCols) + 1);
      else if (i == kRedIdx) Serial.println("PRESS red key");
      else Serial.println("PRESS knob");
    }
  }
  return changed;
}

void drawKey(int x, int y, int w, int h, int idx) {
  if (heldK[idx]) oled.drawBox(x, y, w, h);
  else {
    oled.drawFrame(x, y, w, h);
    if (testedK[idx]) oled.drawBox(x + w / 2 - 2, y + h / 2 - 2, 5, 5);
  }
}

float gVolts = 0;
int gPct = 0;

void draw() {
  if (!haveOled) return;
  oled.clearBuffer();
  oled.setFont(u8g2_font_6x10_tf);
  char buf[28];

  // battery line
  if (gVolts < kNoBatteryV) snprintf(buf, sizeof buf, "No battery / USB");
  else snprintf(buf, sizeof buf, "%.2fV %d%%", gVolts, gPct);
  oled.drawStr(0, 9, buf);
  if (gVolts >= kNoBatteryV) {
    oled.drawFrame(84, 1, 40, 9);
    oled.drawBox(124, 3, 3, 5);
    oled.drawBox(86, 3, (36 * gPct) / 100, 5);
  }

  // key grid: Row 2 on top, Row 1 below (matches the case); Col 1..4 left to right
  const int w = 22, h = 16, gap = 3, x0 = 2, y0 = 18;
  for (int r = 0; r < kRows; r++) {
    int rowShown = (kRows - 1) - r;                // 0 = top = Row 2
    for (int c = 0; c < kCols; c++)
      drawKey(x0 + c * (w + gap), y0 + r * (h + gap), w, h, rowShown * kCols + c);
  }
  // red key at bottom-right (front row, like on the case)
  drawKey(x0 + 4 * (w + gap) + 2, y0 + (h + gap), 24, h, kRedIdx);
  // knob: push = box, number inside = position
  {
    int kx = x0 + 4 * (w + gap) + 2, ky = y0;
    if (heldK[kKnobIdx]) oled.drawBox(kx, ky, 24, h); else oled.drawFrame(kx, ky, 24, h);
    oled.setFont(u8g2_font_5x7_tf);
    char kb[8]; snprintf(kb, sizeof kb, "%ld", knobPos);
    oled.setDrawColor(2);
    oled.drawStr(kx + 12 - (int)strlen(kb) * 5 / 2, ky + 11, kb);
    oled.setDrawColor(1);
    if (testedK[kKnobIdx]) oled.drawBox(kx + 20, ky + 2, 2, 2);
  }
  oled.setFont(u8g2_font_5x7_tf);
  oled.drawStr(x0 + 4 * (w + gap) + 6, y0 + (h + gap) + h + 8, "red");

  // bottom line
  oled.setFont(u8g2_font_6x10_tf);
  if (testedCount() == kTotalTests) snprintf(buf, sizeof buf, "ALL OK");
  else snprintf(buf, sizeof buf, "Tested %d/%d", testedCount(), kTotalTests);
  oled.drawStr(0, 63, buf);
  // knob flags: > turned CW, < turned CCW (inverted = done)
  oled.setFont(u8g2_font_5x7_tf);
  oled.drawStr(76, 62, "knob");
  const char* fl[2] = {"<", ">"};
  bool fd[2] = {knobCcwOk, knobCwOk};
  for (int i = 0; i < 2; i++) {
    int fx = 100 + i * 14;
    if (fd[i]) { oled.drawBox(fx, 55, 12, 9); oled.setDrawColor(0); oled.drawStr(fx + 4, 62, fl[i]); oled.setDrawColor(1); }
    else { oled.drawFrame(fx, 55, 12, 9); oled.drawStr(fx + 4, 62, fl[i]); }
  }
  oled.sendBuffer();
}

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);            // never block when no computer is attached
  delay(300);

  for (int r = 0; r < kRows; r++) pinMode(rowPins[r], INPUT);
  for (int c = 0; c < kCols; c++) pinMode(colPins[c], INPUT_PULLUP);
  pinMode(kRedKey, INPUT_PULLUP);
  pinMode(kKnobClk, INPUT_PULLUP);
  pinMode(kKnobDt, INPUT_PULLUP);
  pinMode(kKnobSw, INPUT_PULLUP);
  analogReadResolution(12);
  analogSetPinAttenuation(kBatPin, ADC_11db);

  findOled();
  gVolts = readBatteryVolts();
  gPct = percentFromVolts(gVolts);
  draw();
}

void loop() {
  static uint32_t lastBat = 0, lastLog = 0;
  bool dirty = updateKeys();
  dirty |= updateKnob();

  if (millis() - lastBat > 500) {
    lastBat = millis();
    float v = readBatteryVolts();
    gVolts = (gVolts == 0) ? v : gVolts * 0.7f + v * 0.3f;   // light smoothing
    gPct = percentFromVolts(gVolts);
    dirty = true;
  }
  if (millis() - lastLog > 2000) {
    lastLog = millis();
    Serial.printf("battery %.3f V (%d%%)  tested %d/%d  knob pos %ld\n", gVolts, gPct, testedCount(), kTotalTests, knobPos);
  }
  if (dirty) draw();
  delay(3);
}
