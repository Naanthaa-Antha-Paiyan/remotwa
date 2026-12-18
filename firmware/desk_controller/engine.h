// Action engine: assumed device state, IR send queue (per-device gaps, never blocks), config-driven actions.
// Behaviour is ported 1:1 from phase4_desk_controller. No hardware access except the IR LED.
#pragma once
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>
#include <ir_Samsung.h>
#include "config.h"
#include "hid_kbd.h"
#include "widgets.h"

// ---- device codes (NEC 32-bit), captured earlier: docs/ir-captures.md ----
const uint32_t kFanPower = 0xCF8976;
const uint32_t kFanSpeedCode[5] = {0xCFD12E, 0xCF09F6, 0xCF51AE, 0xCFC936, 0xCF11EE};
const uint32_t kFanBoost = 0xCFF10E;
const uint32_t kLightPower = 0x1FE807F, kLightTemp = 0x1FEFF00, kLightUp = 0x1FE48B7, kLightDown = 0x1FE7887;

const uint16_t kIrLedPin = 5;
IRsend irsend(kIrLedPin);
IRSamsungAc ac(kIrLedPin);
bool rmtReady = false;
bool acForceExtended = true, acLastPower = false;

const Config* cfg = nullptr;

// ---- what we believe each device is doing (IR is one-way) ----
bool fanOn = false, acIsOn = false, lightOn = false;
int fanIdx = 1;                       // 0..4 = speed 1..5, assumes speed 2
uint8_t acTemp = 27;
uint32_t swingOffAt = 0;
Target active = T_NONE;
char lastLabel[32] = "";
uint32_t lastLabelAt = 0;
uint32_t bannerMs = 1500;            // how long the current label counts as a banner (the `banner` scene variable)

const char* targetName(Target t) { return t == T_FAN ? "fan" : t == T_AC ? "AC" : t == T_LIGHT ? "light" : "nothing"; }

// ---- IR send queue ----
const uint32_t kGapAcMs = 350, kGapFanMs = 200, kGapLightMs = 100;
struct IrJob { bool isAc; uint32_t nec; uint32_t gapMs; char label[32]; };
const int kQueueSize = 16;
IrJob queue[kQueueSize];
int qHead = 0, qTail = 0;
uint32_t nextSendAt = 0;
uint32_t sentCount = 0;
void (*onIrSent)(const char* label) = nullptr;   // optional hook (BLE live events)

int queuePending() { return (qTail - qHead + kQueueSize) % kQueueSize; }
void enqueue(bool isAc, uint32_t nec, uint32_t gapMs, const char* label) {
  int next = (qTail + 1) % kQueueSize;
  if (next == qHead) { Serial.printf("QUEUE FULL, dropped: %s\n", label); return; }
  queue[qTail] = {isAc, nec, gapMs, {0}};
  snprintf(queue[qTail].label, sizeof queue[qTail].label, "%s", label);
  qTail = next;
  snprintf(lastLabel, sizeof lastLabel, "%s", label); lastLabelAt = millis(); bannerMs = 1500;
  Serial.printf("queued: %s (%d waiting)\n", label, queuePending());
}
void sendFan(uint32_t d, const char* l)   { enqueue(false, d, kGapFanMs, l); }
void sendLight(uint32_t d, const char* l) { enqueue(false, d, kGapLightMs, l); }
void sendAc(const char* l)                { enqueue(true, 0, kGapAcMs, l); }

inline bool isIdempotentNec(uint32_t code) {
  if (code == kFanBoost) return true;
  for (int i = 0; i < 5; i++) if (code == kFanSpeedCode[i]) return true;
  return false;
}

inline void sendNecRmt(uint32_t data, bool repeatOnce) {
  rmt_data_t syms[34];
  syms[0] = {8960, 1, 4480, 0};
  for (int i = 0; i < 32; i++) {
    bool one = (data >> (31 - i)) & 1;
    syms[1 + i] = {560, 1, (uint32_t)(one ? 1680 : 560), 0};
  }
  syms[33] = {560, 1, 10, 0};
  rmtWrite(kIrLedPin, syms, 34, RMT_WAIT_FOR_EVER);
  if (repeatOnce) { delay(40); rmtWrite(kIrLedPin, syms, 34, RMT_WAIT_FOR_EVER); }
}

inline void sendAcRmt() {
  uint8_t* raw = ac.getRaw();
  bool ext = acForceExtended || (acIsOn != acLastPower);
  uint8_t pkt[21]; size_t plen = 14;
  if (ext) {
    static const uint8_t mid[7] = {0x01, 0xD2, 0x0F, 0x00, 0x00, 0x00, 0x00};
    memcpy(pkt, raw, 7); memcpy(pkt + 7, mid, 7); memcpy(pkt + 14, raw + 7, 7);
    plen = 21; acForceExtended = false; acLastPower = acIsOn;
  } else {
    memcpy(pkt, raw, 14);
  }
  rmt_data_t syms[1 + 3 * (1 + 56 + 1)];
  size_t n = 0;
  syms[n++] = {690, 1, 17844, 0};
  for (size_t off = 0; off < plen; off += 7) {
    syms[n++] = {3086, 1, 8864, 0};
    for (size_t b = 0; b < 7; b++) {
      uint8_t v = pkt[off + b];
      for (int bit = 0; bit < 8; bit++) syms[n++] = {586, 1, (uint32_t)(((v >> bit) & 1) ? 1432 : 436), 0};
    }
    bool lastSec = (off + 7 >= plen);
    syms[n++] = {586, 1, (uint32_t)(lastSec ? 10 : 2886), 0};
  }
  rmtWrite(kIrLedPin, syms, n, RMT_WAIT_FOR_EVER);
  delay(40);
  rmtWrite(kIrLedPin, syms, n, RMT_WAIT_FOR_EVER);
}

void pumpQueue() {
  if (qHead == qTail || (int32_t)(millis() - nextSendAt) < 0) return;
  IrJob& j = queue[qHead];
  uint32_t t0 = millis();
  if (rmtReady) {
    if (j.isAc) sendAcRmt();
    else sendNecRmt(j.nec, isIdempotentNec(j.nec));
  } else {
    setCpuFrequencyMhz(240);
    if (j.isAc) ac.send(); else irsend.sendNEC(j.nec, 32);
    setCpuFrequencyMhz(80);
  }
  if (j.isAc) Serial.printf("SENT AC (%s) in %lums: %s\n", j.label, (unsigned long)(millis() - t0), ac.toString().c_str());
  else Serial.printf("SENT: %s (0x%lX) in %lums\n", j.label, (unsigned long)j.nec, (unsigned long)(millis() - t0));
  sentCount++;
  if (onIrSent) onIrSent(j.label);
  nextSendAt = millis() + j.gapMs;
  qHead = (qHead + 1) % kQueueSize;
}

// ---- device operations ----
void fanPower() { fanOn = !fanOn; sendFan(kFanPower, fanOn ? "fan ON" : "fan OFF"); }
void fanSetSpeed(int idx) {
  fanIdx = constrain(idx, 0, 4); fanOn = true;
  char l[24]; snprintf(l, sizeof l, "fan speed %d", fanIdx + 1);
  sendFan(kFanSpeedCode[fanIdx], l);
}
void acPowerOn(uint8_t fan) {
  acIsOn = true; acTemp = cfg->acDefaultTemp;
  ac.setPower(true); ac.setMode(kSamsungAcCool); ac.setTemp(acTemp);
  ac.setFan(fan); ac.setSwing(false); ac.setSwingH(false);
  swingOffAt = 0;
  sendAc("AC on");
}
void acPowerOff() { acIsOn = false; swingOffAt = 0; ac.setSwing(false); ac.setPower(false); sendAc("AC off"); }

bool animRequested = false; uint8_t animRequestSec = 0;
// A key asked for a widget overlay; the main loop (which owns the screen) picks this up. kind: 1 = show widget `id`, 2 = cycle the chosen widgets.
struct OvReq { uint8_t kind, id, sec; } ovReq = {0, 0, 0};
void execute(Action a, bool fromKey, int depth = 0);

// ---- Bluetooth keyboard actions ----
void note(const char* label, uint32_t ms = 1500) {               // banner + live event (same hook as IR)
  snprintf(lastLabel, sizeof lastLabel, "%s", label); lastLabelAt = millis(); bannerMs = ms;
  if (onIrSent) onIrSent(label);
}
void hidAction(const Action& a) {
  if (!Hid::ready()) { Serial.println("keyboard: PC not connected (pair remotwa in Windows Bluetooth settings)"); note("no PC paired"); return; }
  char label[32];
  if (a.type == A_KEY_COMBO) {
    uint8_t mod = (a.param >> 8) & 0xFF, key = a.param & 0xFF;
    Hid::tap(mod, key);
    snprintf(label, sizeof label, "keys sent");
  } else if (a.type == A_MEDIA) {
    Serial.printf("keyboard: media key %d, media channel %s\n", (int)a.param, Hid::mediaReady() ? "subscribed" : "NOT subscribed by the PC");
    Hid::media(a.param);
    snprintf(label, sizeof label, "%s", Hid::kMediaNames[a.param & 7]);
  } else {
    const TextSlot& t = cfg->texts[a.param];
    if (t.len == 0) { Serial.println("keyboard: text slot is empty"); note("empty text"); return; }
    if (a.type == A_OPEN_APP) { Hid::tap(Hid::kGui, 0, 15); Hid::wait(500); }    // 0 = no key: Win alone opens Start
    Hid::text(t.s, t.len);
    if (a.type == A_OPEN_APP) { Hid::wait(450); Hid::tap(0, Hid::kKeyEnter); }
    if (a.type == A_TYPE_SECRET) snprintf(label, sizeof label, "password sent");      // never echo a password (serial log, OLED banner)
    else snprintf(label, sizeof label, "%s %.20s", a.type == A_OPEN_APP ? "open" : "type", t.s);
  }
  Serial.printf("keyboard: %s\n", label);
  note(label);
}

void runMacro(int idx, int depth) {
  if (idx < 0 || idx >= kNumMacros || depth > 2) return;     // depth guard: macros may not recurse forever
  const Macro& m = cfg->macros[idx];
  for (int i = 0; i < m.n && i < kMaxMacroSteps; i++) execute(m.steps[i], false, depth + 1);
}

// fromKey = true: a device action also becomes the knob's target. Macros leave the target alone.
void execute(Action a, bool fromKey, int depth) {
  switch (a.type) {
    case A_NONE: Serial.println("  (no action assigned)"); break;
    case A_FAN_POWER:     if (fromKey) active = T_FAN; fanPower(); break;
    case A_FAN_SPEED:     if (fromKey) active = T_FAN; fanSetSpeed(a.param - 1); break;
    case A_FAN_TOGGLE:    if (fromKey) active = T_FAN; if (fanOn) fanPower(); else fanSetSpeed(a.param - 1); break;
    case A_SET_TARGET: {                                       // explicit, so it also works from a macro or the knob override
      Target t = a.param >= 1 && a.param <= 3 ? (Target)a.param : (active == T_NONE || active == T_LIGHT ? T_FAN : (Target)(active + 1));
      active = t;
      char l[24]; snprintf(l, sizeof l, cfg->knobMode == 0 ? "knob: %s" : "knob is locked", targetName(t)); note(l); Serial.printf("knob target: %s%s\n", targetName(t), cfg->knobMode == 0 ? "" : " (ignored: the knob is locked to another mode)");
      break;
    }
    case A_FAN_BOOST:     sendFan(kFanBoost, "fan boost"); break;
    case A_FAN_OFF_IF_ON: if (fanOn) fanPower(); break;
    case A_AC_TOGGLE:     if (fromKey) active = T_AC; if (acIsOn) acPowerOff(); else acPowerOn(kSamsungAcFanAuto); break;
    case A_AC_ON:         if (fromKey) active = T_AC; acPowerOn(a.param == 1 ? kSamsungAcFanLow : kSamsungAcFanAuto); break;
    case A_AC_OFF:        acPowerOff(); break;
    case A_AC_SWING_PULSE:
      if (!acIsOn) { Serial.println("AC is off: swing ignored"); break; }
      ac.setSwing(true); sendAc("AC swing ON"); swingOffAt = millis() + cfg->swingMs; break;
    case A_LIGHT_POWER:   if (fromKey) active = T_LIGHT; lightOn = !lightOn; sendLight(kLightPower, lightOn ? "light ON" : "light OFF"); break;
    case A_LIGHT_CT:      sendLight(kLightTemp, "light colour temp"); break;
    case A_MACRO:         runMacro(a.param, depth); break;
    case A_KEY_COMBO: case A_MEDIA: case A_OPEN_APP: case A_TYPE_TEXT: case A_TYPE_SECRET: hidAction(a); break;
    case A_SHOW_WIDGET:   ovReq = {1, (uint8_t)(a.param & 0xFF), (uint8_t)((a.param >> 8) & 0xFF)}; break;
    case A_CYCLE_WIDGETS: ovReq = {2, 0, (uint8_t)a.param}; break;
    case A_COUNTDOWN:
      if (a.param == 0) { Widgets::Timer::reset(); note("timer reset"); }
      else { Widgets::Timer::press((uint16_t)a.param); ovReq = {1, Widgets::W_TIMER, 15}; }
      break;
    case A_PLAY_ANIMATION: animRequested = true; animRequestSec = (uint8_t)a.param; break;     // picked up by the main loop (anim.h lives in the sketch)
    case A_SHOW_MESSAGE: {
      const TextSlot& t = cfg->texts[a.param & 0xFF]; char msg[kTextMax + 1]; memcpy(msg, t.s, t.len); msg[t.len] = 0;
      Serial.printf("message: \"%s\" for %d s\n", msg, (a.param >> 8) & 0xFF);
      note(t.len ? msg : "(empty message)", (uint32_t)((a.param >> 8) & 0xFF) * 1000UL); break;
    }
  }
}

// ---- knob ----
int lightPending = 0;
bool knobDirty = false;
uint32_t lastTurnAt = 0;
const uint32_t kSettleMs = 150;

// Which appliance the knob drives: the last-pressed one (mode 0) or the one it is locked to (modes 1-3). Mode 4 = fixed actions, no appliance.
Target knobTarget() { return cfg->knobMode == 0 ? active : (cfg->knobMode <= 3 ? (Target)cfg->knobMode : T_NONE); }
const KnobCtx* knobCtx() { Target t = knobTarget(); return t == T_NONE ? nullptr : &cfg->knob[t - 1]; }

void knobTurn(int32_t d) {
  if (cfg->knobMode == 4) {                                   // fixed actions: one per click, capped so a fast spin cannot flood the PC
    int n = d < 0 ? -d : d; if (n > 4) n = 4;
    Serial.printf("knob %+d (fixed actions)\n", (int)d);
    for (int i = 0; i < n; i++) execute(d > 0 ? cfg->knobCw : cfg->knobCcw, false);
    return;
  }
  const KnobCtx* k = knobCtx();
  Serial.printf("knob %+d (controls %s)\n", (int)d, targetName(knobTarget()));
  if (!k) return;
  d *= k->step;
  switch (k->turn) {
    case K_FAN_SPEED:    fanIdx = constrain(fanIdx + (int)d, 0, 4); knobDirty = true; lastTurnAt = millis(); break;
    case K_AC_TEMP:
      if (!acIsOn) { Serial.println("AC is off: temp ignored"); return; }
      acTemp = constrain((int)acTemp + (int)d, cfg->acMinTemp, cfg->acMaxTemp); knobDirty = true; lastTurnAt = millis(); break;
    case K_LIGHT_BRIGHT: lightPending = constrain(lightPending + (int)d, -8, 8); break;
    default: break;
  }
}
void knobPush() {
  if (cfg->knobMode == 4) { execute(cfg->knobPush, false); return; }
  const KnobCtx* k = knobCtx();
  if (!k) { Serial.println("knob push ignored: use a fan, AC or light key first"); return; }
  execute(k->push, false);
}

// call every loop
void engineTick() {
  if (knobDirty && millis() - lastTurnAt > kSettleMs) {
    knobDirty = false;
    if (knobTarget() == T_FAN) fanSetSpeed(fanIdx);
    else if (knobTarget() == T_AC && acIsOn) { ac.setTemp(acTemp); char l[24]; snprintf(l, sizeof l, "AC temp %d", acTemp); sendAc(l); }
  }
  if (lightPending != 0 && queuePending() < 3) {
    if (lightPending > 0) { sendLight(kLightUp, "light brighter"); lightPending--; }
    else { sendLight(kLightDown, "light dimmer"); lightPending++; }
  }
  pumpQueue();
  if (swingOffAt && (int32_t)(millis() - swingOffAt) >= 0) {
    swingOffAt = 0;
    if (acIsOn) { ac.setSwing(false); sendAc("AC swing OFF"); }
  }
}

void engineBegin(const Config* c) {
  cfg = c; acTemp = c->acDefaultTemp;
  irsend.begin(); ac.begin();
  pinMode(kIrLedPin, OUTPUT); digitalWrite(kIrLedPin, LOW);
  // In Arduino-ESP32 core 4.0.0 esp32-hal-rmt.c, carrier_level maps to polarity_active_low (false = modulate when level == 1).
  rmtReady = rmtInit(kIrLedPin, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000) &&
             rmtSetEOT(kIrLedPin, LOW) &&
             rmtSetCarrier(kIrLedPin, true, false, 38000, 0.50f);
  Serial.printf("IR: hardware RMT 38kHz 50%% duty %s\n", rmtReady ? "ready" : "unavailable (using software fallback)");
}
