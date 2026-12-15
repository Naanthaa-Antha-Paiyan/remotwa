// Phase 4: desk controller. 9 mechanical switches + rotary encoder + IR transmitter.
//   Keys 5-8 (GPIO 1, 2, 13, 43) are wired but unassigned; key 9 (GPIO44, big red) = everything off.
//   Pin map: docs/nine-key-wiring.md. Test the wiring first with firmware/phase5_pin_test.
//   Switch 1 (GPIO6)  fan On/Off          -> knob = fan speed,   push = fan boost
//   Switch 2 (GPIO7)  AC On/Off           -> knob = AC temp,     push = vertical swing for 6 s
//   Switch 3 (GPIO8)  light On/Off        -> knob = brightness,  push = light colour temperature
//   Switch 4 (GPIO9)  "entering room": fan speed 2 + AC (27 C, fan low), or everything off
//   Encoder: CLK=GPIO10, DT=GPIO11, SW=GPIO12. The knob controls whichever of switches 1-3 was pressed last.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>
#include <ir_Samsung.h>

// ---- pins and tuning ----
const uint16_t kIrLedPin = 5;
const int kEncClk = 10, kEncDt = 11, kEncSw = 12;
const bool kEncoderInvert = false;       // set true if turning right behaves like turning left
const uint32_t kDebounceMs = 25;
const uint32_t kSettleMs = 150;          // wait this long after the last knob click before sending fan/AC changes
const uint32_t kSwingMs = 6000;          // vertical swing stays on this long
const uint8_t kAcDefaultTemp = 27, kAcMinTemp = 16, kAcMaxTemp = 30;

IRsend irsend(kIrLedPin);
IRSamsungAc ac(kIrLedPin);

// ---- device codes (NEC, 32-bit) ----
const uint32_t kFanPower = 0xCF8976;
const uint32_t kFanSpeed[5] = {0xCFD12E, 0xCF09F6, 0xCF51AE, 0xCFC936, 0xCF11EE};  // speeds 1..5
const uint32_t kFanBoost = 0xCFF10E;
const uint32_t kLightPower = 0x1FE807F;
const uint32_t kLightTemp = 0x1FEFF00;
const uint32_t kLightUp = 0x1FE48B7;
const uint32_t kLightDown = 0x1FE7887;

// ---- what we believe each device is doing (IR is one-way, so these are assumptions) ----
bool fanOn = false;        // assumes fan is OFF at boot
int fanSpeedIndex = 1;     // 0..4 = speed 1..5; assumes speed 2
bool acIsOn = false;       // assumes AC is OFF at boot
uint8_t acTemp = kAcDefaultTemp;
uint32_t swingOffAt = 0;   // millis() when to switch swing off again (0 = not swinging)

enum Active { NONE, FAN, AC, LIGHT };
Active active = NONE;
const char* activeName() { return active == FAN ? "fan" : active == AC ? "AC" : active == LIGHT ? "light" : "nothing"; }

// ---- IR send queue ----
// Every IR transmission goes through this queue. loop() sends one job at a time with a gap in between,
// so two actions at once (e.g. switch 4: fan then AC) are sent one after the other and never overlap,
// and nothing in the program blocks with delay().
const uint32_t kGapAcMs = 350;           // quiet time after an AC message (long, ~300 ms to send)
const uint32_t kGapFanMs = 200;          // after a fan code
const uint32_t kGapLightMs = 100;        // after a light code: short so the knob feels instant
struct IrJob { bool isAc; uint32_t nec; uint32_t gapMs; char label[32]; };
const int kQueueSize = 16;
IrJob queue[kQueueSize];
int qHead = 0, qTail = 0;
uint32_t nextSendAt = 0;

int queuePending() { return (qTail - qHead + kQueueSize) % kQueueSize; }
void enqueue(bool isAc, uint32_t nec, uint32_t gapMs, const char* label) {
  int next = (qTail + 1) % kQueueSize;
  if (next == qHead) { Serial.printf("QUEUE FULL, dropped: %s\n", label); return; }
  queue[qTail].isAc = isAc; queue[qTail].nec = nec; queue[qTail].gapMs = gapMs;
  snprintf(queue[qTail].label, sizeof queue[qTail].label, "%s", label);
  qTail = next;
  Serial.printf("queued: %s (%d waiting)\n", label, queuePending());
}
void sendFan(uint32_t data, const char* label)   { enqueue(false, data, kGapFanMs, label); }
void sendLight(uint32_t data, const char* label) { enqueue(false, data, kGapLightMs, label); }
void sendAc(const char* label)                   { enqueue(true, 0, kGapAcMs, label); }

void pumpQueue() {
  if (qHead == qTail || (int32_t)(millis() - nextSendAt) < 0) return;
  IrJob& j = queue[qHead];
  uint32_t t0 = millis();
  if (j.isAc) {
    ac.send();
    Serial.printf("SENT AC (%s) in %lums: %s\n", j.label, (unsigned long)(millis() - t0), ac.toString().c_str());
  } else {
    irsend.sendNEC(j.nec, 32);
    Serial.printf("SENT: %s (0x%lX) in %lums\n", j.label, (unsigned long)j.nec, (unsigned long)(millis() - t0));
  }
  nextSendAt = millis() + j.gapMs;
  qHead = (qHead + 1) % kQueueSize;
}

// ---- fan ----
void fanPower() { fanOn = !fanOn; sendFan(kFanPower, fanOn ? "fan ON" : "fan OFF"); }
void fanSetSpeed(int idx) {
  fanSpeedIndex = idx; fanOn = true;     // a speed code also turns the fan on
  char label[24]; snprintf(label, sizeof label, "fan speed %d", idx + 1);
  sendFan(kFanSpeed[idx], label);
}
// ---- AC ----
void acPowerOn(uint8_t fan) {
  acIsOn = true; acTemp = kAcDefaultTemp;
  ac.setPower(true); ac.setMode(kSamsungAcCool); ac.setTemp(acTemp);
  ac.setFan(fan); ac.setSwing(false); ac.setSwingH(false);
  swingOffAt = 0;
  sendAc("on");
}
void acPowerOff() {
  acIsOn = false; swingOffAt = 0;
  ac.setSwing(false); ac.setPower(false);
  sendAc("off");
}

// ---- switch actions ----
void onFanButton()   { active = FAN;   fanPower(); }
void onAcButton()    { active = AC;    if (acIsOn) acPowerOff(); else acPowerOn(kSamsungAcFanAuto); }
void onLightButton() { active = LIGHT; sendLight(kLightPower, "light On/Off"); }
// Short press of switch 4 = "entering the room". Always absolute (a fan speed code turns the fan on, an AC "on"
// message sets the AC on), so it works whatever state we think the devices are in.
void onRoomEnter() {
  fanSetSpeed(1);                        // fan on at speed 2
  acPowerOn(kSamsungAcFanLow);           // AC on: Cool, 27 C, fan low
}
// Long press (hold ~0.8 s) of switch 4 = "leaving". The AC off message is absolute; the fan's only off code is a
// toggle, so it is sent only if we believe the fan is on.
void onRoomLeave() {
  if (fanOn) fanPower();
  acPowerOff();
}
void onUnassigned() { Serial.println("  (no action assigned to this key yet)"); }
// Big red key: same as holding switch 4 (fan off only if we think it is on, AC off).
void onAllOff() { onRoomLeave(); }
void onKnobPush() {
  if (active == FAN) {
    sendFan(kFanBoost, "fan boost");
  } else if (active == AC) {
    if (!acIsOn) { Serial.println("AC is off: swing ignored"); return; }
    ac.setSwing(true); sendAc("vertical swing ON");
    swingOffAt = millis() + kSwingMs;
  } else if (active == LIGHT) {
    sendLight(kLightTemp, "light temperature change");
  } else {
    Serial.println("knob push ignored: press switch 1, 2 or 3 first");
  }
}

// ---- switch table ----
// onLong = optional action for holding the switch. If set, onPress runs when the switch is RELEASED after a short
// press, and onLong runs once as soon as the hold reaches kLongPressMs.
const uint32_t kLongPressMs = 800;
struct Button { int pin; void (*onPress)(); const char* name; bool stable; bool last; uint32_t changedAt;
                void (*onLong)(); uint32_t pressedAt; bool longFired; };
// Pins follow docs/nine-key-wiring.md. Keys 5-8 are wired and detected but have no action yet: put a function in
// the table (or replace onUnassigned) to give them one.
Button buttons[] = {
  {6,      onFanButton,   "1 fan On/Off",             HIGH, HIGH, 0, nullptr,     0, false},
  {7,      onAcButton,    "2 AC On/Off",              HIGH, HIGH, 0, nullptr,     0, false},
  {8,      onLightButton, "3 light On/Off",           HIGH, HIGH, 0, nullptr,     0, false},
  {9,      onRoomEnter,   "4 room: enter (hold=leave)", HIGH, HIGH, 0, onRoomLeave, 0, false},
  {1,      onUnassigned,  "5 (unassigned)",           HIGH, HIGH, 0, nullptr,     0, false},
  {2,      onUnassigned,  "6 (unassigned)",           HIGH, HIGH, 0, nullptr,     0, false},
  {13,     onUnassigned,  "7 (unassigned)",           HIGH, HIGH, 0, nullptr,     0, false},
  {43,     onUnassigned,  "8 (unassigned)",           HIGH, HIGH, 0, nullptr,     0, false},
  {44,     onAllOff,      "9 big red: everything off", HIGH, HIGH, 0, nullptr,    0, false},
  {kEncSw, onKnobPush,    "knob push",                HIGH, HIGH, 0, nullptr,     0, false},
};
const int kNumButtons = sizeof(buttons) / sizeof(buttons[0]);

// ---- rotary encoder: interrupt-driven quadrature decoder (full-step state table) ----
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
volatile int32_t encDelta = 0;   // +1 per click clockwise, -1 per click counter-clockwise
void IRAM_ATTR encoderIsr() {
  uint8_t pins = (digitalRead(kEncDt) << 1) | digitalRead(kEncClk);
  encState = kTable[encState & 0x0F][pins];
  uint8_t dir = encState & 0x30;
  if (dir == 0x10) encDelta = encDelta + (kEncoderInvert ? -1 : 1);
  else if (dir == 0x20) encDelta = encDelta - (kEncoderInvert ? -1 : 1);
}

// ---- knob handling ----
int lightPending = 0;        // brightness steps still to send
bool knobDirty = false;      // fan speed / AC temp changed, send once the knob stops
uint32_t lastTurnAt = 0;

void onKnobTurn(int32_t d) {
  Serial.printf("knob %+d (controls %s)\n", (int)d, activeName());
  if (active == FAN) {
    fanSpeedIndex = constrain(fanSpeedIndex + (int)d, 0, 4);
    knobDirty = true; lastTurnAt = millis();
  } else if (active == AC) {
    if (!acIsOn) { Serial.println("AC is off: temp ignored"); return; }
    acTemp = constrain((int)acTemp + (int)d, kAcMinTemp, kAcMaxTemp);
    knobDirty = true; lastTurnAt = millis();
  } else if (active == LIGHT) {
    lightPending = constrain(lightPending + (int)d, -8, 8);
  }
}

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  for (int i = 0; i < kNumButtons; i++) pinMode(buttons[i].pin, INPUT_PULLUP);
  pinMode(kEncClk, INPUT_PULLUP);
  pinMode(kEncDt, INPUT_PULLUP);
  irsend.begin();
  ac.begin();
  attachInterrupt(digitalPinToInterrupt(kEncClk), encoderIsr, CHANGE);
  attachInterrupt(digitalPinToInterrupt(kEncDt), encoderIsr, CHANGE);
  delay(1500);
  Serial.printf("desk controller ready (reset reason %d; 1=power-on, 3=software, 15=brownout). Assumes fan OFF at speed 2 and AC OFF\n", (int)esp_reset_reason());
}

void loop() {
  // switches
  for (int i = 0; i < kNumButtons; i++) {
    Button& b = buttons[i];
    bool reading = digitalRead(b.pin);
    if (reading != b.last) { b.changedAt = millis(); b.last = reading; }
    if ((millis() - b.changedAt) > kDebounceMs && reading != b.stable) {
      b.stable = reading;
      if (b.stable == LOW) {
        b.pressedAt = millis(); b.longFired = false;
        if (!b.onLong) { Serial.printf("PRESSED: %s\n", b.name); b.onPress(); }
      } else if (b.onLong && !b.longFired) {            // released after a short press
        Serial.printf("PRESSED: %s\n", b.name); b.onPress();
      }
    }
    if (b.onLong && b.stable == LOW && !b.longFired && millis() - b.pressedAt >= kLongPressMs) {
      b.longFired = true;
      Serial.printf("HELD: %s\n", b.name); b.onLong();
    }
  }

  // knob turns
  int32_t d = __atomic_exchange_n(&encDelta, 0, __ATOMIC_SEQ_CST);
  if (d != 0) onKnobTurn(d);

  // send fan speed / AC temp once the knob has stopped for a moment
  if (knobDirty && millis() - lastTurnAt > kSettleMs) {
    knobDirty = false;
    if (active == FAN) {
      fanSetSpeed(fanSpeedIndex);
    } else if (active == AC && acIsOn) {
      ac.setTemp(acTemp);
      char label[24]; snprintf(label, sizeof label, "temp %d", acTemp);
      sendAc(label);
    }
  }

  // light brightness: one IR command per knob click
  if (lightPending != 0 && queuePending() < 3) {
    if (lightPending > 0) { sendLight(kLightUp, "light brightness up"); lightPending--; }
    else { sendLight(kLightDown, "light brightness down"); lightPending++; }
  }

  pumpQueue();

  // switch vertical swing off again after 6 seconds
  if (swingOffAt && (int32_t)(millis() - swingOffAt) >= 0) {
    swingOffAt = 0;
    if (acIsOn) { ac.setSwing(false); sendAc("vertical swing OFF"); }
  }
}
