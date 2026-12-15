// M0 - guided key-map test. Asks for each key by its PHYSICAL position and records the real GPIOs.
// Follow the prompts on the OLED (and serial). Keys are read as: matrix rows GPIO 7 / 6 driven low,
// columns GPIO 1, 2, 8, 9 read with pull-ups (diode stripe on the row side), red key GPIO 13,
// knob CLK 10 / DT 11 / SW 12. Also prints the idle level of GPIO 4 (IR receiver input).
// Serial output is non-blocking, so it also runs from battery. After the last step it prints a markdown table.
#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>

const int rowPins[2] = {7, 6};          // matrix row index 0 / 1
const int colPins[4] = {1, 2, 8, 9};
const int kRed = 13, kClk = 10, kDt = 11, kSw = 12, kTsop = 4;

struct Step { const char* label; const char* hint; };
const Step steps[] = {
  {"TOP row, key 1", "leftmost"},  {"TOP row, key 2", ""},  {"TOP row, key 3", ""},  {"TOP row, key 4", "rightmost"},
  {"BOTTOM row, key 1", "leftmost"}, {"BOTTOM row, key 2", ""}, {"BOTTOM row, key 3", ""}, {"BOTTOM row, key 4", ""},
  {"BIG RED key", "bottom right end"},
  {"KNOB: push", "press the knob"},
  {"KNOB: turn clockwise", "one click"},
  {"KNOB: turn anticlockwise", "one click"},
};
const int kSteps = sizeof(steps) / sizeof(steps[0]);
String result[kSteps];
int cur = 0;
bool done = false;

U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE);
bool haveOled = false;

// returns id: 0..7 matrix (r*4+c), 8 red, 9 knob push, 10 CW, 11 CCW, -1 none
bool raw[10], held[10]; uint8_t stab[10];
void scanRaw() {
  for (int r = 0; r < 2; r++) {
    pinMode(rowPins[r], OUTPUT); digitalWrite(rowPins[r], LOW); delayMicroseconds(60);
    for (int c = 0; c < 4; c++) raw[r * 4 + c] = digitalRead(colPins[c]) == LOW;
    pinMode(rowPins[r], INPUT);
  }
  raw[8] = digitalRead(kRed) == LOW;
  raw[9] = digitalRead(kSw) == LOW;
}
int knobTurn() {
  static const int8_t tbl[16] = {0,-1,1,0, 1,0,0,-1, -1,0,0,1, 0,1,-1,0};
  static uint8_t prev = 0; static int acc = 0;
  uint8_t c = (digitalRead(kClk) << 1) | digitalRead(kDt);
  if (c == prev) return 0;
  acc += tbl[(prev << 2) | c]; prev = c;
  if (acc >= 4) { acc = 0; return 10; }
  if (acc <= -4) { acc = 0; return 11; }
  return 0;
}
int pollEvent() {
  scanRaw();
  for (int i = 0; i < 10; i++) {
    if (raw[i] == held[i]) { stab[i] = 0; continue; }
    if (++stab[i] < 4) continue;
    stab[i] = 0; held[i] = raw[i];
    if (held[i]) return i;
  }
  int k = knobTurn();
  return k ? k : -1;
}

String describe(int id) {
  char b[80];
  if (id < 8) snprintf(b, sizeof b, "matrix row GPIO %d + col GPIO %d  (Row %d, Col %d)", rowPins[id / 4], colPins[id % 4], (id / 4) + 1, (id % 4) + 1);
  else if (id == 8) snprintf(b, sizeof b, "GPIO %d", kRed);
  else if (id == 9) snprintf(b, sizeof b, "GPIO %d", kSw);
  else if (id == 10) snprintf(b, sizeof b, "CLK %d / DT %d, CW", kClk, kDt);
  else snprintf(b, sizeof b, "CLK %d / DT %d, CCW", kClk, kDt);
  return String(b);
}
int expectedIdOf(int step) { return step; }   // step index == event id order (0..7 matrix is NOT yet physical order)

void draw() {
  if (!haveOled) return;
  oled.clearBuffer();
  oled.setFont(u8g2_font_6x10_tf);
  char b[32];
  if (done) { oled.drawStr(0, 12, "KEY MAP DONE"); oled.drawStr(0, 26, "see serial table"); }
  else {
    snprintf(b, sizeof b, "Step %d of %d", cur + 1, kSteps); oled.drawStr(0, 10, b);
    oled.setFont(u8g2_font_7x13B_tf);
    oled.drawStr(0, 32, steps[cur].label);
    oled.setFont(u8g2_font_6x10_tf);
    oled.drawStr(0, 48, steps[cur].hint);
  }
  oled.sendBuffer();
}
bool probe(int sda, int scl) { Wire.end(); Wire.begin(sda, scl); Wire.beginTransmission(0x3C); return Wire.endTransmission() == 0; }

void printTable() {
  Serial.println("\n| Physical key | Input |");
  Serial.println("|---|---|");
  for (int i = 0; i < kSteps; i++) Serial.printf("| %s | %s |\n", steps[i].label, result[i].c_str());
  Serial.println();
}

void setup() {
  Serial.begin(115200); Serial.setTxTimeoutMs(0); delay(300);
  for (int r = 0; r < 2; r++) pinMode(rowPins[r], INPUT);
  for (int c = 0; c < 4; c++) pinMode(colPins[c], INPUT_PULLUP);
  pinMode(kRed, INPUT_PULLUP); pinMode(kClk, INPUT_PULLUP); pinMode(kDt, INPUT_PULLUP); pinMode(kSw, INPUT_PULLUP);
  pinMode(kTsop, INPUT);
  haveOled = probe(43, 44) || probe(44, 43);
  if (haveOled) { oled.setBusClock(400000); oled.begin(); }
  Serial.printf("\nM0 key-map test. OLED %s. GPIO4 idle level (IR receiver): %d (1 = normal)\n", haveOled ? "found" : "NOT found", digitalRead(kTsop));
  Serial.printf("Step 1: press %s\n", steps[0].label);
  draw();
}

void loop() {
  if (done) {
    static uint32_t lastPrint = 0;
    if (millis() - lastPrint > 3000) { lastPrint = millis(); Serial.println("KEYMAP TABLE:"); printTable(); }
    delay(100); return;
  }
  int ev = pollEvent();
  if (ev < 0) { delay(3); return; }
  // do not accept an input that is already recorded for an earlier step
  for (int i = 0; i < cur; i++) if (result[i] == describe(ev)) {
    Serial.printf("(already recorded for '%s'; press %s)\n", steps[i].label, steps[cur].label); return;
  }
  // knob steps only accept knob events, key steps only key events
  bool wantKnob = cur >= 9, isKnob = ev >= 9;
  if (wantKnob != isKnob) { Serial.printf("(wrong kind of input; press %s)\n", steps[cur].label); return; }
  if (cur == 9 && ev != 9) return;
  if (cur == 10 && ev != 10) { Serial.println("(turn the other way: clockwise)"); return; }
  if (cur == 11 && ev != 11) { Serial.println("(turn the other way: anticlockwise)"); return; }
  result[cur] = describe(ev);
  Serial.printf("OK  %-26s -> %s\n", steps[cur].label, result[cur].c_str());
  cur++;
  if (cur >= kSteps) { done = true; Serial.println("\nALL STEPS DONE"); printTable(); }
  else Serial.printf("Step %d: press %s\n", cur + 1, steps[cur].label);
  draw();
  delay(250);
}
