// Phase 5: pin test for the 9 keys + knob (pin map: docs/nine-key-wiring.md). No IR library needed.
// Open the serial monitor at 115200. Press every key and turn/push the knob; each input is ticked off a checklist.
// Prints "ALL OK" when every input has been seen working.
//
// What it checks
//   * Start-up scan: every input should read HIGH (pull-up) with nothing pressed. A pin that reads LOW at start is
//     shorted to GND, or its switch is stuck / mis-wired.
//   * Live: each key press and release, with a press counter. A key that never shows up = bad solder joint or GND bus.
//   * Cross-talk: if one press shows up on two keys at once, those two wires touch.
//   * Knob: CLK / DT / SW levels, clockwise and counter-clockwise clicks, and push.
//   * TSOP receiver OUT (GPIO4) idles HIGH; IR LED driver (GPIO5) is driven by the 'i' command.
// Serial commands: 'r' restart the checklist, 'i' pulse the IR LED for 1 s (38 kHz, look at it with a phone camera),
//                  's' print the current level of every pin.
#include <Arduino.h>

struct Key { int pin; const char* name; bool stable; bool last; uint32_t changedAt; uint32_t presses; bool seen; };
Key keys[] = {
  {6,  "key 1 (top row, 1st)",    HIGH, HIGH, 0, 0, false},
  {7,  "key 2 (top row, 2nd)",    HIGH, HIGH, 0, 0, false},
  {8,  "key 3 (top row, 3rd)",    HIGH, HIGH, 0, 0, false},
  {9,  "key 4 (top row, 4th)",    HIGH, HIGH, 0, 0, false},
  {1,  "key 5 (bottom row, 1st)", HIGH, HIGH, 0, 0, false},
  {2,  "key 6 (bottom row, 2nd)", HIGH, HIGH, 0, 0, false},
  {13, "key 7 (bottom row, 3rd)", HIGH, HIGH, 0, 0, false},
  {43, "key 8 (bottom row, 4th, pin TX)", HIGH, HIGH, 0, 0, false},
  {44, "key 9 (big red, pin RX)", HIGH, HIGH, 0, 0, false},
  {12, "knob push (SW)",          HIGH, HIGH, 0, 0, false},
};
const int kNumKeys = sizeof(keys) / sizeof(keys[0]);

const int kEncClk = 10, kEncDt = 11, kTsopPin = 4, kIrLedPin = 5;
const uint32_t kDebounceMs = 25;

// quadrature decoder, same as the desk controller firmware
#define R_START 0x0
#define R_CW_FINAL 0x1
#define R_CW_BEGIN 0x2
#define R_CW_NEXT 0x3
#define R_CCW_BEGIN 0x4
#define R_CCW_FINAL 0x5
#define R_CCW_NEXT 0x6
const uint8_t kTable[7][4] = {
  {R_START, R_CW_BEGIN, R_CCW_BEGIN, R_START},
  {R_CW_NEXT, R_START, R_CW_FINAL, R_START | 0x10},
  {R_CW_NEXT, R_CW_BEGIN, R_START, R_START},
  {R_CW_NEXT, R_CW_BEGIN, R_CW_FINAL, R_START},
  {R_CCW_NEXT, R_START, R_CCW_BEGIN, R_START},
  {R_CCW_NEXT, R_CCW_FINAL, R_START, R_START | 0x20},
  {R_CCW_NEXT, R_CCW_FINAL, R_CCW_BEGIN, R_START},
};
volatile uint8_t encState = R_START;
volatile int32_t encDelta = 0;
volatile uint32_t encEdges = 0;   // raw CLK/DT edges, proves the wires move even if decoding fails
void IRAM_ATTR encoderIsr() {
  encEdges = encEdges + 1;
  uint8_t pins = (digitalRead(kEncDt) << 1) | digitalRead(kEncClk);
  encState = kTable[encState & 0x0F][pins];
  uint8_t dir = encState & 0x30;
  if (dir == 0x10) encDelta = encDelta + 1;
  else if (dir == 0x20) encDelta = encDelta - 1;
}

bool seenCw = false, seenCcw = false, reportedDone = false;
uint32_t lastEdgesReported = 0;

void printLevels() {
  Serial.println("--- pin levels (1 = released/idle, 0 = pressed/low) ---");
  for (int i = 0; i < kNumKeys; i++) Serial.printf("GPIO%-2d %-34s %d\n", keys[i].pin, keys[i].name, digitalRead(keys[i].pin));
  Serial.printf("GPIO%-2d knob CLK                           %d\n", kEncClk, digitalRead(kEncClk));
  Serial.printf("GPIO%-2d knob DT                            %d\n", kEncDt, digitalRead(kEncDt));
  Serial.printf("GPIO%-2d TSOP OUT (idles 1)                 %d\n", kTsopPin, digitalRead(kTsopPin));
}

void printChecklist() {
  Serial.println("=== checklist ===");
  for (int i = 0; i < kNumKeys; i++) Serial.printf("[%c] GPIO%-2d %s\n", keys[i].seen ? 'x' : ' ', keys[i].pin, keys[i].name);
  Serial.printf("[%c] knob clockwise\n[%c] knob counter-clockwise\n", seenCw ? 'x' : ' ', seenCcw ? 'x' : ' ');
}

bool allDone() {
  for (int i = 0; i < kNumKeys; i++) if (!keys[i].seen) return false;
  return seenCw && seenCcw;
}

void restart() {
  for (int i = 0; i < kNumKeys; i++) { keys[i].seen = false; keys[i].presses = 0; }
  seenCw = seenCcw = reportedDone = false;
  printChecklist();
}

void startupScan() {
  Serial.println("=== start-up scan (hands off the keys and knob) ===");
  int bad = 0;
  for (int i = 0; i < kNumKeys; i++) {
    if (digitalRead(keys[i].pin) == LOW) { Serial.printf("FAIL GPIO%d %s reads LOW at rest: shorted to GND or switch stuck\n", keys[i].pin, keys[i].name); bad++; }
  }
  int clk = digitalRead(kEncClk), dt = digitalRead(kEncDt);
  Serial.printf("knob CLK=%d DT=%d (either value is fine at rest; both LOW for good is suspicious)\n", clk, dt);
  if (digitalRead(kTsopPin) == LOW) { Serial.println("WARN GPIO4 (TSOP OUT) reads LOW: receiver not powered or OUT shorted"); bad++; }
  Serial.println(bad ? "scan: PROBLEMS FOUND (see FAIL/WARN above)" : "scan: all inputs idle HIGH, OK");
}

void irPulse() {
  Serial.println("IR LED: 38 kHz burst for 1 s on GPIO5 (view with a phone camera)");
  ledcAttach(kIrLedPin, 38000, 8);
  ledcWrite(kIrLedPin, 128);
  delay(1000);
  ledcWrite(kIrLedPin, 0);
  ledcDetach(kIrLedPin);
  pinMode(kIrLedPin, OUTPUT);
  digitalWrite(kIrLedPin, LOW);
}

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  for (int i = 0; i < kNumKeys; i++) pinMode(keys[i].pin, INPUT_PULLUP);
  pinMode(kEncClk, INPUT_PULLUP);
  pinMode(kEncDt, INPUT_PULLUP);
  pinMode(kTsopPin, INPUT);
  pinMode(kIrLedPin, OUTPUT);
  digitalWrite(kIrLedPin, LOW);
  delay(2000);   // time to open the serial monitor
  Serial.println("\nphase5 pin test. Commands: r = restart checklist, i = IR LED burst, s = print pin levels");
  startupScan();
  printLevels();
  attachInterrupt(digitalPinToInterrupt(kEncClk), encoderIsr, CHANGE);
  attachInterrupt(digitalPinToInterrupt(kEncDt), encoderIsr, CHANGE);
  printChecklist();
}

void loop() {
  uint32_t now = millis();
  int down = 0;
  for (int i = 0; i < kNumKeys; i++) {
    Key& k = keys[i];
    bool reading = digitalRead(k.pin);
    if (reading != k.last) { k.changedAt = now; k.last = reading; }
    if ((now - k.changedAt) > kDebounceMs && reading != k.stable) {
      k.stable = reading;
      if (k.stable == LOW) {
        k.presses++; k.seen = true;
        Serial.printf("PRESS   GPIO%-2d %s  (count %lu)\n", k.pin, k.name, (unsigned long)k.presses);
      } else {
        Serial.printf("release GPIO%-2d %s\n", k.pin, k.name);
      }
    }
    if (k.stable == LOW) down++;
  }
  static int lastDown = 0;
  if (down >= 2 && lastDown < 2) {
    Serial.print("NOTE: several keys are down at once:");
    for (int i = 0; i < kNumKeys; i++) if (keys[i].stable == LOW) Serial.printf(" GPIO%d", keys[i].pin);
    Serial.println("  (fine if you pressed them together; otherwise those wires touch)");
  }
  lastDown = down;

  int32_t d = __atomic_exchange_n(&encDelta, 0, __ATOMIC_SEQ_CST);
  if (d != 0) {
    if (d > 0) seenCw = true; else seenCcw = true;
    Serial.printf("KNOB %s %+d\n", d > 0 ? "clockwise" : "counter-clockwise", (int)d);
  }
  static uint32_t lastEdgeReportAt = 0;
  if (encEdges != lastEdgesReported && now - lastEdgeReportAt > 1000) {   // raw edge count, in case decoding never fires
    lastEdgesReported = encEdges; lastEdgeReportAt = now;
    Serial.printf("(knob raw edges so far: %lu)\n", (unsigned long)encEdges);
  }

  if (!reportedDone && allDone()) {
    reportedDone = true;
    printChecklist();
    Serial.println("ALL OK: 9 keys, knob push and both knob directions seen working. ('r' to test again)");
  }

  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'r') restart();
    else if (c == 'i') irPulse();
    else if (c == 's') { printLevels(); printChecklist(); }
  }
}
