// ESP32-S3 desk controller (M1): config-driven engine, matrix keys, rotary knob, OLED with timeout, battery gauge.
// Hardware map (measured, docs/key-map.md): matrix rows GPIO 6 (TOP) / 7 (BOTTOM), columns GPIO 1, 2, 8, 9;
// red key GPIO 13; knob push 12, signal pins 10/11 (swapped: 11 acts as CLK); IR driver GPIO 5; OLED SDA 43 / SCL 44;
// battery divider (2 x 220k) on GPIO 3.
//
// Serial test commands (115200): x codec self-test, d dump config hex, k<0-8> tap key, h<0-8> hold key (0-3 top row, 4-7 bottom row, 8 red),
//   l / r knob left / right, p knob push, s status, w wake display, t toggle test screen.
// Hold the RED key while powering on to start in the hardware test screen (all keys, knob, battery).
#include <esp_system.h>
#include <esp_sleep.h>
#include <esp_timer.h>
#include <driver/gpio.h>
#include <driver/rtc_io.h>
#include <math.h>
#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <Preferences.h>
#include <Update.h>
#include "fwupdate.h"
#include "config.h"
#include "config_codec.h"
#include "engine.h"
#include "ble_deck.h"
#include "scene.h"
#include "anim.h"

const uint8_t kFwMajor = 1, kFwMinor = 5, kFwPatch = 14;// M6a: display scenes
// Version marker inside the image: the web app reads it from a firmware file before sending it (keep in step with the numbers above; the self-test checks).
static const char kFwMarker[] __attribute__((used)) = "REMOTWA-FW:1.5.14";

// ---- hardware map ----
const int kRowPin[2] = {6, 7};               // 0 = TOP, 1 = BOTTOM
const int kColPin[4] = {1, 2, 8, 9};
const int kRedPin = 13, kKnobSw = 12, kKnobClk = 11, kKnobDt = 10, kBatPin = 3;
const bool kKnobInvert = true;      // measured: with 11 = CLK, 10 = DT a clockwise turn decoded as -1, so invert
const uint32_t kDebounceScans = 4;

Config config;
Preferences prefs;

// ---- persistence: config blob in NVS; anything invalid falls back to defaults ----
bool saveConfig() {
  uint8_t b[kConfigBytes]; size_t n = encodeConfig(config, b);
  prefs.begin("deck", false); size_t w = prefs.putBytes("cfg", b, n); prefs.end();
  return w == n;
}
// returns true if a valid saved config was loaded
bool loadConfig(Config* out) {
  uint8_t b[kConfigMaxBytes];
  prefs.begin("deck", true); size_t n = prefs.getBytes("cfg", b, sizeof b); prefs.end();
  if (n == 0) return false;
  CodecError e = decodeConfig(b, n, out);
  if (e != CODEC_OK) { Serial.printf("saved config rejected (error %d), using defaults\n", e); return false; }
  return true;
}
void publishConfig() { uint8_t b[kConfigBytes]; size_t n = encodeConfig(config, b); Ble::setConfigValue(b, n); }

// ---- keys ----
struct KeyState { bool raw, held; uint8_t stable; uint32_t pressedAt; bool holdFired, swallowed; uint32_t diffAt; };
KeyState ks[kNumKeys + 1];                   // index 9 = knob push
bool keyTested[kNumKeys + 1];

// ---- display & power ----
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE);
bool haveOled = false, asleep = false, testScreen = false, oledDirty = true;
uint32_t lastInputAt = 0, gLoopsPerSec = 0, gWorstGapMs = 0;
const uint32_t kDeepSleepIdleMs = 5UL * 60000UL;   // enter deep sleep after 5 min without user input (wakes on any key or knob push)
const float kBatDiodeDropV = 0.28f;                // compensates for 1N5819 drop when divider is on the 5V side; set 0.0f if moved before the diode
bool gUsbPower = false;
float gRawVolts = 0, gVolts = 0, gPctVolts = 0; int gPct = 0;
long knobPos = 0; bool knobCwSeen = false, knobCcwSeen = false;

struct RtcState { uint32_t magic; bool fanOn, acOn, lightOn; uint8_t fanIdx, acTemp, active; char lastLabel[32]; };
RTC_DATA_ATTR RtcState rtcState;
const uint32_t kRtcMagic = 0x524D5732;
Action pendingWakeAct = {A_NONE, 0};
uint32_t pendingWakeUntil = 0;
inline bool isHidAction(const Action& a) {
  return a.type == A_KEY_COMBO || a.type == A_MEDIA || a.type == A_OPEN_APP || a.type == A_TYPE_TEXT || a.type == A_TYPE_SECRET;
}

struct Pt { float v; int pct; };
const Pt kCurve[] = {{4.15f,100},{4.08f,90},{4.00f,80},{3.93f,70},{3.87f,60},{3.83f,50},{3.79f,40},{3.75f,30},{3.71f,20},{3.66f,10},{3.58f,5},{3.45f,0}};
int percentFromVolts(float v) {
  const int n = sizeof(kCurve) / sizeof(kCurve[0]);
  if (v >= kCurve[0].v) return 100;
  if (v <= kCurve[n - 1].v) return 0;
  for (int i = 0; i < n - 1; i++)
    if (v <= kCurve[i].v && v > kCurve[i + 1].v) {
      float t = (v - kCurve[i + 1].v) / (kCurve[i].v - kCurve[i + 1].v);
      return (int)(kCurve[i + 1].pct + t * (kCurve[i].pct - kCurve[i + 1].pct) + 0.5f);
    }
  return 0;
}
float readBatteryVolts() {
  uint32_t s[16];
  for (int i = 0; i < 16; i++) { s[i] = analogReadMilliVolts(kBatPin); delayMicroseconds(150); }
  for (int i = 1; i < 16; i++) { uint32_t x = s[i]; int j = i - 1; while (j >= 0 && s[j] > x) { s[j + 1] = s[j]; j--; } s[j + 1] = x; }
  uint32_t sum = 0; for (int i = 4; i < 12; i++) sum += s[i];   // trimmed mean: drops top 4 and bottom 4 spikes
  return (sum / 8.0f) / 1000.0f * 2.0f;
}
void updateBattery(bool snap) {
  float raw = readBatteryVolts();
  gRawVolts = raw;
  bool usb = raw > 4.24f;                                       // ESP32 5V pin sits at ~4.4 V on USB-C (above any single Li-ion cell)
  gUsbPower = usb;
  float v = usb ? raw : raw + kBatDiodeDropV;
  if (snap || fabsf(v - gVolts) > 0.20f) {
    gVolts = v; gPct = percentFromVolts(gVolts); gPctVolts = gVolts; oledDirty = true; return;
  }
  gVolts = gVolts * 0.90f + v * 0.10f;
  int np = percentFromVolts(gVolts);
  if (np != gPct && (fabsf(gVolts - gPctVolts) >= 0.015f || abs(np - gPct) >= 4 || (np == 100 && gVolts >= kCurve[0].v))) {
    gPct = np; gPctVolts = gVolts; oledDirty = true;
  }
}

// ---- knob: interrupt-driven quadrature decoder ----
#define R_START 0x0
const uint8_t kTable[7][4] = {
  {0x0, 0x2, 0x4, 0x0}, {0x3, 0x0, 0x1, 0x10}, {0x3, 0x2, 0x0, 0x0}, {0x3, 0x2, 0x1, 0x0},
  {0x6, 0x0, 0x4, 0x0}, {0x6, 0x5, 0x0, 0x20}, {0x6, 0x5, 0x4, 0x0},
};
volatile uint8_t encState = R_START;
volatile int32_t encDelta = 0;
void IRAM_ATTR encoderIsr() {
  uint8_t pins = (digitalRead(kKnobDt) << 1) | digitalRead(kKnobClk);
  encState = kTable[encState & 0x0F][pins];
  uint8_t dir = encState & 0x30;
  if (dir == 0x10) encDelta = encDelta + (kKnobInvert ? -1 : 1);
  else if (dir == 0x20) encDelta = encDelta - (kKnobInvert ? -1 : 1);
}

// ---- display ----
// ---- display scene (compiled program from the web app, or the built-in default; docs/display-format.md) ----
uint8_t sceneBuf[Scene::kMaxBytes]; size_t sceneLen = 0; bool sceneIsDefault = true;
void useDefaultScene() { memcpy(sceneBuf, kDefaultScene, kDefaultSceneLen); sceneLen = kDefaultSceneLen; sceneIsDefault = true; }
bool loadScene() {                                  // true if a valid saved scene was loaded; otherwise the built-in default is used
  static uint8_t tmp[Scene::kMaxBytes];
  prefs.begin("deck", true); size_t n = prefs.getBytes("scene", tmp, sizeof tmp); prefs.end();
  if (n == 0) { useDefaultScene(); return false; }
  uint8_t e = Scene::validate(tmp, n);
  if (e != CODEC_OK) { Serial.printf("saved scene rejected (error %d), using built-in default\n", e); useDefaultScene(); return false; }
  memcpy(sceneBuf, tmp, n); sceneLen = n; sceneIsDefault = false; return true;
}
bool saveScene() { prefs.begin("deck", false); size_t w = prefs.putBytes("scene", sceneBuf, sceneLen); prefs.end(); return w == sceneLen; }
void resetSavedScene() { prefs.begin("deck", false); prefs.remove("scene"); prefs.end(); useDefaultScene(); }
void publishScene() { Ble::setSceneValue(sceneBuf, sceneLen); }
void fillVars(Scene::Vars& v) {
  static char tn[12];
  snprintf(tn, sizeof tn, "%s", targetName(knobTarget()));
  v.fanOn = fanOn; v.fanSpeed = fanIdx + 1; v.acOn = acIsOn; v.acTemp = acTemp; v.lightOn = lightOn; v.target = knobTarget();
  v.batteryPct = gPct; v.batteryMv = (int)(gVolts * 1000.0f + 0.5f); v.batteryV = gVolts; v.ble = Ble::links > 0; v.pc = Hid::ready();
  v.last = lastLabel; v.sinceMs = lastLabel[0] ? (int)min<uint32_t>(millis() - lastLabelAt, 999999) : 999999; v.uptimeS = (int)(millis() / 1000);
  v.targetName = tn; v.banner = (lastLabel[0] && millis() - lastLabelAt < bannerMs) ? 1 : 0;
}
void applyDisplaySettings() { if (haveOled) { oled.setContrast(config.contrast); oled.setFlipMode(config.rotate180 ? 1 : 0); } }
void drawTest(char* buf, size_t n) {
  // keys 0-3 top row, 4-7 bottom row, 8 red; knob push shown as 9
  oled.setFont(u8g2_font_6x10_tf);
  int done = knobCwSeen + knobCcwSeen; for (int i = 0; i <= kNumKeys; i++) done += keyTested[i];
  snprintf(buf, n, "TEST %d/%d  %.2fV", done, kNumKeys + 3, gVolts); oled.drawStr(0, 9, buf);
  for (int r = 0; r < 2; r++) for (int c = 0; c < 4; c++) {
    int id = r * 4 + c, x = 2 + c * 25, y = 14 + r * 18;
    if (ks[id].held) oled.drawBox(x, y, 22, 14); else { oled.drawFrame(x, y, 22, 14); if (keyTested[id]) oled.drawBox(x + 9, y + 5, 5, 5); }
  }
  if (ks[8].held) oled.drawBox(104, 32, 22, 14); else { oled.drawFrame(104, 32, 22, 14); if (keyTested[8]) oled.drawBox(112, 37, 5, 5); }
  if (ks[9].held) oled.drawBox(104, 14, 22, 14); else { oled.drawFrame(104, 14, 22, 14); if (keyTested[9]) oled.drawBox(112, 19, 5, 5); }
  oled.setFont(u8g2_font_5x7_tf);
  snprintf(buf, n, "knob %ld  %s %s", knobPos, knobCcwSeen ? "<ok" : "<", knobCwSeen ? "ok>" : ">"); oled.drawStr(0, 62, buf);
}
// ---- widgets: overlays drawn instead of the scene ----
extern bool animActive, animForced;
void setAsleep(bool s);
// Actions that put something on the screen (so a key that has one must not close the overlay it is about to change).
bool isOverlayAction(const Action& a) { return a.type == A_SHOW_WIDGET || a.type == A_CYCLE_WIDGETS || a.type == A_COUNTDOWN || a.type == A_PLAY_ANIMATION; }
uint8_t ovWidget = 0; uint32_t ovUntil = 0; uint8_t cycleIdx = 0;     // cycleIdx: 0 = not cycling, 1..3 = slot shown
uint32_t connectedSince = 0;
// why the board last started; a brownout means the supply dipped (low battery) and the chip restarted itself
const char* resetReasonText() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power on";   case ESP_RST_SW: return "restart";       case ESP_RST_PANIC: return "CRASH";
    case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "WATCHDOG";  case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_EXT: return "reset pin";      case ESP_RST_DEEPSLEEP: return "wake";    case ESP_RST_USB: return "USB";
    default: return "other";
  }
}
Widgets::Ctx widgetCtx() {
  Widgets::Ctx c = {};
  c.clock24 = config.clock24; c.clockSeconds = config.clockSeconds; c.prayer = config.prayer;
  c.uptimeS = millis() / 1000; c.linked = Ble::links > 0; c.linkedS = c.linked ? (millis() - connectedSince) / 1000 : 0; c.links = Ble::links; c.pcKeyboard = Hid::ready();
  c.heapFree = ESP.getFreeHeap(); c.heapMin = ESP.getMinFreeHeap(); c.sketchBytes = ESP.getSketchSize();
  c.fsFree = Anim::mounted ? (uint32_t)(LittleFS.totalBytes() - LittleFS.usedBytes()) : 0;
  static char fw[16], build[24]; snprintf(fw, sizeof fw, "%d.%d.%d", kFwMajor, kFwMinor, kFwPatch);
  snprintf(build, sizeof build, "%.6s %.4s %.5s", __DATE__, __DATE__ + 7, __TIME__); c.fw = fw; c.build = build; c.reset = resetReasonText();   // "Dec 14 2026 15:04"
  return c;
}
void ovStart(uint8_t id, uint8_t seconds) {
  if (id == Widgets::W_SNAKE) setCpuFrequencyMhz(240);
  else if (ovWidget == Widgets::W_SNAKE) setCpuFrequencyMhz(80);
  ovWidget = id; ovUntil = seconds ? millis() + (uint32_t)seconds * 1000UL : 0;
  if (id == Widgets::W_SNAKE) { ovUntil = 0; Snake::reset(millis()); }          // the game never times out by itself (it closes after a minute without input)
  animRequested = false; animForced = false; Anim::stopPlay(); animActive = false;
  oledDirty = true;
}
void ovStop() { if (ovWidget == Widgets::W_SNAKE) setCpuFrequencyMhz(80); if (ovWidget) oledDirty = true; ovWidget = 0; cycleIdx = 0; }
// Any input that is not about a widget closes whatever a key put on the screen (widget or animation).
void endOverlays() { ovStop(); animForced = false; }
// call every loop, after input handling
void overlayTick() {
  if (Ble::links > 0 && connectedSince == 0) connectedSince = millis() ? millis() : 1;
  if (Ble::links == 0) connectedSince = 0;
  if (Widgets::Timer::justFinished()) {                    // the timer reaching zero wakes the screen and shows itself until you press something
    lastInputAt = millis(); if (asleep) setAsleep(false);
    ovStart(Widgets::W_TIMER, 60); cycleIdx = 0; oledDirty = true; Serial.println("timer finished");
  }
  if (ovReq.kind) {
    OvReq r = ovReq; ovReq.kind = 0;
    if (!haveOled || testScreen) { /* nothing to show */ }
    else if (r.kind == 1) { if (r.id >= 1 && r.id <= Widgets::kNumWidgets) { cycleIdx = 0; ovStart(r.id, r.sec); oledDirty = true; } }
    else {                                                 // cycle: next non-empty slot, or back to the normal screen after the last
      int next = 0; for (int s = cycleIdx + 1; s <= 3; s++) if (config.widget[s - 1]) { next = s; break; }
      if (next) { cycleIdx = next; ovStart(config.widget[next - 1], r.sec); } else ovStop();
      oledDirty = true;
    }
  }
  if (ovWidget == Widgets::W_SNAKE) { Snake::tick(millis()); if (millis() - Snake::lastInput > 60000UL) { ovStop(); oledDirty = true; } }
  if (ovWidget && ((ovUntil && (int32_t)(millis() - ovUntil) >= 0) || asleep || testScreen)) { ovStop(); oledDirty = true; }
}

// ---- animation: playback and upload ----
bool animActive = false;               // true while a stored animation owns the screen
bool animForced = false; uint32_t animForcedUntil = 0;   // started by a key (Play animation action); ends on the next input or after the time
bool fwOn = false; uint32_t fwLen = 0, fwGot = 0, fwCrcExp = 0, fwCrc = 0xFFFFFFFFu, fwLastAt = 0, restartAt = 0; uint16_t fwSeq = 0; uint8_t fwErr = 0;
File xfer; bool xferOn = false; uint32_t xferLen = 0, xferGot = 0; uint16_t xferSeq = 0; uint8_t xferErr = 0;
void publishAnim() { uint8_t b[11]; Anim::infoBytes(b); Ble::setAnimInfo(b); }
void xferAbort() { if (xferOn) { xfer.close(); LittleFS.remove(Anim::kTmp); xferOn = false; } Ble::clearAnimQueue(); }
bool animWanted() {
  if (ovWidget || Ble::pairActive() || fwOn) return false;
  if (animForced) {
    bool over = (animForcedUntil && (int32_t)(millis() - animForcedUntil) >= 0) || !Anim::info.present || xferOn || asleep || testScreen;
    if (over) { animForced = false; Anim::stopPlay(); animActive = false; } else return true;
  }
  if (!Anim::info.present || Anim::info.mode == Anim::M_OFF || testScreen || asleep || xferOn || !haveOled) return false;
  bool banner = lastLabel[0] && millis() - lastLabelAt < bannerMs;
  if (Anim::info.mode == Anim::M_ALWAYS) return !banner;
  return millis() - lastInputAt >= (uint32_t)Anim::info.idleSec * 1000UL;
}
void animTick() {
  if (animRequested) {
    animRequested = false;
    if (!Anim::info.present || !haveOled) note(Anim::info.present ? "no screen" : "no animation");
    else { animForced = true; animForcedUntil = animRequestSec ? millis() + (uint32_t)animRequestSec * 1000UL : 0; Anim::stopPlay(); }
  }
  bool want = animWanted();
  if (!want) { if (animActive) { Anim::stopPlay(); animActive = false; oledDirty = true; } return; }
  if (!Anim::playing && !Anim::startPlay()) { Anim::info.present = false; return; }
  animActive = true;
  if ((int32_t)(millis() - Anim::nextAt) < 0) return;
  if (!Anim::nextFrame()) { Anim::stopPlay(); animActive = false; Serial.println("animation: read problem, stopped"); return; }
  memcpy(oled.getBufferPtr(), Anim::frameBuf, Anim::kFrame); oled.sendBuffer();
  Anim::nextAt = millis() + 1000UL / Anim::info.fps;
}
// ---- firmware update over Bluetooth: chunks arrive on the animation channel, are written to the other app partition and checked; the board restarts into the new image ----
void fwAbort() { if (fwOn) { Update.abort(); Serial.println("firmware update: aborted"); } fwOn = false; Ble::clearAnimQueue(); }
void fwPump() {
  Ble::AnimSlot s;
  while (Ble::takeAnimSlot(&s)) {
    if (fwErr) continue;
    if (s.seq != fwSeq) { fwErr = Anim::ST_SEQ; continue; }
    if (fwGot + s.len > fwLen) { fwErr = Anim::ST_TOO_BIG; continue; }
    if (Update.write(s.d, s.len) != s.len) { fwErr = Anim::ST_FLASH; continue; }
    fwCrc = FwUpdate::crcStep(fwCrc, s.d, s.len); fwGot += s.len; fwSeq++; fwLastAt = millis();
  }
  if (Ble::takeAnimFault() && !fwErr) fwErr = Anim::ST_SEQ;
}
uint8_t fwBegin(const uint8_t* a, uint8_t n) {
  if (n < 8) return Anim::ST_INVALID;
  uint32_t len = a[0] | (a[1] << 8) | (a[2] << 16) | ((uint32_t)a[3] << 24), crc = a[4] | (a[5] << 8) | (a[6] << 16) | ((uint32_t)a[7] << 24);
  if (len < FwUpdate::kMinImage) return Anim::ST_INVALID;
  if (len > FwUpdate::kMaxImage) return Anim::ST_TOO_BIG;
  xferAbort(); Anim::stopPlay(); animActive = false; fwAbort();
  if (!Update.begin(len)) { Serial.printf("firmware update: begin failed (%s)\n", Update.errorString()); return Anim::ST_FLASH; }
  fwOn = true; fwLen = len; fwGot = 0; fwSeq = 0; fwErr = 0; fwCrcExp = crc; fwCrc = 0xFFFFFFFFu; fwLastAt = millis();
  Ble::clearAnimQueue(); if (asleep) setAsleep(false);
  Serial.printf("firmware update: begin, %u bytes\n", (unsigned)len); return Anim::ST_OK;
}
uint8_t fwEnd() {
  if (!fwOn) return Anim::ST_SEQ;
  fwPump(); fwOn = false;
  if (fwErr || fwGot != fwLen) { Update.abort(); return fwErr ? fwErr : Anim::ST_SEQ; }
  if ((fwCrc ^ 0xFFFFFFFFu) != fwCrcExp) { Update.abort(); Serial.println("firmware update: checksum mismatch"); return Anim::ST_CRC; }
  if (!Update.end(true)) { Serial.printf("firmware update: image rejected (%s)\n", Update.errorString()); return Anim::ST_INVALID; }
  restartAt = millis() + 1000; Serial.println("firmware update: written and verified, restarting"); return Anim::ST_OK;
}
void animPump() {                       // drains queued upload chunks into the temp file (or into the firmware update)
  if (fwOn) { fwPump(); return; }
  Ble::AnimSlot s;
  while (Ble::takeAnimSlot(&s)) {
    if (!xferOn) continue;
    if (s.seq != xferSeq) { xferErr = Anim::ST_SEQ; continue; }
    if (xferGot + s.len > xferLen) { xferErr = Anim::ST_TOO_BIG; continue; }
    if (xfer.write(s.d, s.len) != s.len) { xferErr = Anim::ST_FLASH; continue; }
    xferGot += s.len; xferSeq++;
  }
  if (xferOn && Ble::takeAnimFault() && !xferErr) xferErr = Anim::ST_SEQ;
}
uint8_t animBegin(const uint8_t* a, uint8_t n) {
  if (n < 4) return Anim::ST_INVALID;
  uint32_t len = a[0] | (a[1] << 8) | (a[2] << 16) | ((uint32_t)a[3] << 24);
  if (len < Anim::kHeader + 2) return Anim::ST_INVALID;
  if (len > Anim::kMaxFile) return Anim::ST_TOO_BIG;
  if (!Anim::mounted) return Anim::ST_FLASH;
  xferAbort(); Anim::stopPlay(); animActive = false;
  if (LittleFS.totalBytes() - LittleFS.usedBytes() < len + 16384) return Anim::ST_TOO_BIG;
  xfer = LittleFS.open(Anim::kTmp, "w"); if (!xfer) return Anim::ST_FLASH;
  xferOn = true; xferLen = len; xferGot = 0; xferSeq = 0; xferErr = 0; Ble::clearAnimQueue(); return Anim::ST_OK;
}
uint8_t animEnd() {
  if (!xferOn) return Anim::ST_SEQ;
  animPump(); xfer.close(); xferOn = false;
  if (xferErr || xferGot != xferLen) { LittleFS.remove(Anim::kTmp); return xferErr ? xferErr : Anim::ST_SEQ; }
  uint8_t st = Anim::commitTmp(); publishAnim(); return st;
}

void drawPairing() {
  char code[8]; snprintf(code, sizeof code, "%06lu", (unsigned long)Ble::pairCode);
  oled.clearBuffer(); oled.setFont(u8g2_font_6x12_tf); oled.drawStr(8, 12, "Bluetooth pairing");
  oled.setFont(u8g2_font_logisoso28_tn); oled.drawStr(6, 52, code);
  oled.setFont(u8g2_font_5x7_tf); oled.drawStr(8, 62, "Type this code on your PC"); oled.sendBuffer();
}
void drawUpdate() {
  int pct = FwUpdate::percent(fwGot, fwLen); char t[16]; snprintf(t, sizeof t, "%d%%", pct);
  oled.clearBuffer(); oled.setFont(u8g2_font_6x12_tf); oled.drawStr(8, 12, "Updating firmware");
  oled.setFont(u8g2_font_logisoso28_tn); oled.drawStr(8, 46, t);
  oled.drawFrame(8, 52, 112, 7); oled.drawBox(10, 54, (108 * pct) / 100, 3);
  oled.setFont(u8g2_font_5x7_tf); oled.drawStr(8, 63, "Keep powered. Do not close the page."); oled.sendBuffer();
}
void draw() {
  if (haveOled && fwOn) { if (asleep) setAsleep(false); else drawUpdate(); return; }
  if (haveOled && !asleep && Ble::pairActive()) { drawPairing(); return; }
  if (!haveOled || asleep || animActive) return;
  if (ovWidget && !testScreen) { oled.clearBuffer(); Widgets::Ctx wc = widgetCtx(); Widgets::draw(oled, ovWidget, wc); oled.sendBuffer(); return; }
  char buf[40];
  oled.clearBuffer();
  if (testScreen) drawTest(buf, sizeof buf);
  else { Scene::Vars v; fillVars(v); Scene::render(oled, sceneBuf, v); }
  oled.sendBuffer();
}
void startKeyTimer();
void stopKeyTimer();
void setAsleep(bool s) { asleep = s; if (s) stopKeyTimer(); else startKeyTimer(); if (haveOled) { oled.setPowerSave(s ? 1 : 0); } if (!s) { oledDirty = true; draw(); } }
// wakes the display; the input that woke it still does its job (one press is enough). Returns false so callers never swallow it.
bool touch(bool keepOverlay = false) {
  lastInputAt = millis();
  oledDirty = true;
  if (!keepOverlay) endOverlays();
  if (asleep) setAsleep(false);
  return false;
}

// ---- input handlers (used by real hardware AND serial simulation) ----
void keyAction(const Action& a) { if (!isOverlayAction(a)) endOverlays(); execute(a, true); }
bool snakeUi() { return ovWidget == Widgets::W_SNAKE && !asleep && !testScreen; }
// the game owns its five keys and every key that is not a widget key; a key that shows or cycles widgets still works, so there is always a way out
bool snakeOwns(int id) {
  if (!snakeUi()) return false;
  if (id == 2 || id == 5 || id == 6 || id == 7 || id == 8) return true;
  return !(id < kNumKeys && (isOverlayAction(config.keys[id].press) || isOverlayAction(config.keys[id].hold)));
}
// while the game shows, five keys are its controls and every other key does nothing
void snakeKey(int id) {
  uint32_t now = millis();
  if (id == 2) Snake::turn(Snake::UP, now); else if (id == 5) Snake::turn(Snake::LEFT, now);
  else if (id == 6) Snake::turn(Snake::DOWN, now); else if (id == 7) Snake::turn(Snake::RIGHT, now);
  else if (id == 8) { ovStop(); Serial.println("snake: closed"); }
}
void keyDown(int id, bool simulated) {
  if (testScreen) oledDirty = true;
  if (snakeOwns(id)) {
    lastInputAt = millis(); ks[id].swallowed = true; ks[id].pressedAt = millis(); ks[id].holdFired = false; keyTested[id] = true;
    Serial.printf("%sKEY %d down (snake)\n", simulated ? "[sim] " : "", id);
    Ble::event2(EV_KEY_DOWN, id); snakeKey(id); return;
  }
  bool swallow = touch(id < kNumKeys && (isOverlayAction(config.keys[id].press) || isOverlayAction(config.keys[id].hold)));   // a widget key keeps the overlay: its action may be about to change it
  keyTested[id] = true;
  ks[id].swallowed = swallow; ks[id].pressedAt = millis(); ks[id].holdFired = false;
  Serial.printf("%sKEY %d down%s\n", simulated ? "[sim] " : "", id, swallow ? " (woke display only)" : "");
  Ble::event2(EV_KEY_DOWN, id);
  if (testScreen || swallow || id >= kNumKeys) return;
  if (config.keys[id].hold.type == A_NONE) keyAction(config.keys[id].press);
}
void keyUp(int id) {
  if (testScreen) oledDirty = true;
  Ble::event2(EV_KEY_UP, id);
  if (testScreen || ks[id].swallowed || id >= kNumKeys) return;
  if (config.keys[id].hold.type != A_NONE && !ks[id].holdFired) keyAction(config.keys[id].press);   // short press fires on release
}
void keyHeld(int id) {
  if (testScreen) oledDirty = true;
  if (testScreen || ks[id].swallowed || id >= kNumKeys) return;
  Serial.printf("KEY %d held\n", id);
  Ble::event2(EV_KEY_HOLD, id);
  keyAction(config.keys[id].hold);
}
void knobPushDown() {
  if (testScreen) oledDirty = true;
  if (snakeUi()) { lastInputAt = millis(); ks[9].swallowed = true; keyTested[9] = true; Ble::event2(EV_KNOB_PUSH, 0); if (Snake::phase == Snake::OVER) Snake::reset(millis()); Snake::lastInput = millis(); return; }
  bool timerUi = ovWidget == Widgets::W_TIMER && !asleep && !testScreen;          // while the timer shows, the knob is its remote
  bool swallow = touch(timerUi); keyTested[9] = true; ks[9].swallowed = swallow;
  Serial.printf("knob push%s\n", swallow ? " (woke display only)" : "");
  Ble::event2(EV_KNOB_PUSH, 0);
  if (timerUi && !swallow) { Widgets::Timer::pressCurrent(); ovUntil = ovUntil ? millis() + 30000UL : 0; Serial.println("timer: knob push"); return; }
  if (!testScreen && !swallow) knobPush();
}
void knobMoved(int d) {
  if (testScreen) oledDirty = true;
  if (d > 0) knobCwSeen = true; else knobCcwSeen = true;
  knobPos += d;
  Ble::event2(EV_KNOB, (uint8_t)(int8_t)(d > 0 ? 1 : -1));
  if (snakeUi()) { lastInputAt = millis(); Snake::lastInput = millis(); return; }
  bool timerUi = ovWidget == Widgets::W_TIMER && !asleep && !testScreen;
  if (touch(timerUi)) { Serial.println("knob turn (woke display only)"); return; }
  if (timerUi) { Widgets::Timer::adjust(d > 0 ? 1 : -1); ovUntil = ovUntil ? millis() + 30000UL : 0; Serial.printf("timer: %u min\n", Widgets::Timer::minutes()); return; }
  if (!testScreen) knobTurn(d);
}

// Background 3 ms key matrix scanner so fast clicks (e.g. during Snake) are never missed while OLED I2C transfers block loop().
portMUX_TYPE scanMux = portMUX_INITIALIZER_UNLOCKED;
bool scanRawHeld[kNumKeys + 1];
uint8_t scanStable[kNumKeys + 1];
uint32_t scanDiffAt[kNumKeys + 1];
struct KeyEv { uint8_t id; bool down; };
const int kKqSize = 32;
KeyEv kq[kKqSize];
int kqHead = 0, kqTail = 0;
esp_timer_handle_t keyTimer = nullptr;
bool keyTimerOn = false;

void sampleKeysTick(void* = nullptr) {
  bool raw[kNumKeys + 1];
  for (int r = 0; r < 2; r++) {
    pinMode(kRowPin[r], OUTPUT); digitalWrite(kRowPin[r], LOW); delayMicroseconds(60);
    for (int c = 0; c < 4; c++) raw[r * 4 + c] = digitalRead(kColPin[c]) == LOW;
    pinMode(kRowPin[r], INPUT);
  }
  raw[8] = digitalRead(kRedPin) == LOW;
  raw[9] = digitalRead(kKnobSw) == LOW;
  uint32_t now = millis();
  portENTER_CRITICAL(&scanMux);
  for (int i = 0; i <= kNumKeys; i++) {
    if (raw[i] == scanRawHeld[i]) { scanStable[i] = 0; }
    else {
      if (scanStable[i] == 0) scanDiffAt[i] = now;
      if (++scanStable[i] >= kDebounceScans || (scanStable[i] >= 2 && now - scanDiffAt[i] >= 15)) {
        scanStable[i] = 0; scanRawHeld[i] = raw[i];
        int nxt = (kqHead + 1) % kKqSize;
        if (nxt != kqTail) { kq[kqHead] = {(uint8_t)i, raw[i]}; kqHead = nxt; }
      }
    }
  }
  portEXIT_CRITICAL(&scanMux);
}
void startKeyTimer() {
  if (!keyTimer) {
    esp_timer_create_args_t a = {}; a.callback = sampleKeysTick; a.name = "keys";
    esp_timer_create(&a, &keyTimer);
  }
  if (keyTimer && !keyTimerOn) { esp_timer_start_periodic(keyTimer, 3000); keyTimerOn = true; }
}
void stopKeyTimer() {
  if (keyTimer && keyTimerOn) { esp_timer_stop(keyTimer); keyTimerOn = false; }
}

void scanKeys() {
  if (!keyTimerOn) sampleKeysTick();
  for (;;) {
    KeyEv ev;
    portENTER_CRITICAL(&scanMux);
    bool have = (kqHead != kqTail);
    if (have) { ev = kq[kqTail]; kqTail = (kqTail + 1) % kKqSize; }
    portEXIT_CRITICAL(&scanMux);
    if (!have) break;
    ks[ev.id].held = ev.down;
    if (ev.down) { if (ev.id == 9) knobPushDown(); else keyDown(ev.id, false); }
    else if (ev.id != 9) keyUp(ev.id);
  }
  for (int i = 0; i < kNumKeys; i++) {
    KeyState& k = ks[i];
    if (k.held && !k.holdFired && config.keys[i].hold.type != A_NONE && millis() - k.pressedAt >= config.holdMs) {
      k.holdFired = true; keyHeld(i);
    }
  }
}

void bleIrSent(const char* label) {
  oledDirty = true;
  uint8_t b[24]; b[0] = EV_IR_SENT; size_t n = strlen(label); if (n > 20) n = 20; memcpy(b + 1, label, n); Ble::event(b, n + 1);
}
void buildState(uint8_t* b) {          // 12 bytes, layout in docs/ble-protocol.md
  uint16_t mv = (uint16_t)(gVolts * 1000);
  b[0] = fanOn; b[1] = fanIdx + 1; b[2] = acIsOn; b[3] = acTemp; b[4] = lightOn; b[5] = knobTarget();
  b[6] = gPct; b[7] = mv & 0xFF; b[8] = mv >> 8;
  b[9] = (asleep ? 1 : 0) | (Hid::ready() ? 2 : 0) | (testScreen ? 4 : 0);
  b[10] = config.version; b[11] = queuePending();
}
void pushState(bool force) {
  static uint8_t last[12]; static uint32_t lastAt = 0;
  uint8_t b[12]; buildState(b);
  bool changed = memcmp(b, last, 11) != 0 || force;      // queue length (byte 11) alone does not trigger a notify
  if (changed || (!asleep && millis() - lastAt > 5000)) { memcpy(last, b, 12); lastAt = millis(); Ble::setState(b, 12, true); }
}
void sendResult(uint8_t code) { uint8_t b[3] = {EV_CONFIG_RESULT, code, config.version}; Ble::event(b, 3); Serial.printf("config write result: %d\n", code); }
void sendAck(uint8_t op, uint8_t status) { uint8_t b[3] = {EV_CMD_ACK, op, status}; Ble::event(b, 3); }

void sendDisplayResult(uint8_t code) { uint8_t b[2] = {EV_DISPLAY_RESULT, code}; Ble::event(b, 2); Serial.printf("scene write result: %d\n", code); }
int captureNext = -1;                // >= 0: streaming the OLED frame buffer (1024 bytes) as 8 notifications, one per loop pass
void captureTick() {
  if (captureNext < 0) return;
  if (!haveOled) { captureNext = -1; return; }
  uint8_t b[3 + 128]; b[0] = EV_CAPTURE; b[1] = (uint8_t)captureNext; b[2] = 8;
  memcpy(b + 3, oled.getBufferPtr() + captureNext * 128, 128);
  Ble::event(b, sizeof b);
  if (++captureNext >= 8) captureNext = -1;
}
// Last accurate time, kept in flash (a few writes per hour) so that after a power loss the clock can show an approximate time until the web app syncs it.
void saveClock() { if (!Widgets::timeSynced) return; prefs.begin("deck", false); prefs.putUInt("tlast", Widgets::localNow()); prefs.end(); }

void handleBle() {
  static uint8_t buf[kConfigMaxBytes]; static uint8_t dbuf[Scene::kMaxBytes]; size_t len, dlen;
  int err = Ble::takeError();
  if (err >= 0) sendResult((uint8_t)err);
  if (Ble::takePending(buf, &len)) {
    Config n; CodecError e = decodeConfig(buf, len, &n);
    if (e == CODEC_OK) { config = n; publishConfig(); applyDisplaySettings(); Serial.println("config applied (not saved)"); touch(); }
    sendResult(e);
  }
  int derr = Ble::takeDisplayError();
  if (derr >= 0) sendDisplayResult((uint8_t)derr);
  if (Ble::takeDisplay(dbuf, &dlen)) {
    uint8_t e = Scene::validate(dbuf, dlen);
    if (e == CODEC_OK) { memcpy(sceneBuf, dbuf, dlen); sceneLen = dlen; sceneIsDefault = false; publishScene(); Serial.printf("scene applied, not saved (%u bytes)\n", (unsigned)dlen); touch(); }
    sendDisplayResult(e);
  }
  uint8_t cmd = Ble::takeCommand();
  if (cmd == CMD_DISPLAY_SAVE) { bool ok = saveScene(); Serial.printf("scene saved: %d\n", ok); sendAck(cmd, ok ? 0 : 1); }
  else if (cmd == CMD_DISPLAY_RESET) { resetSavedScene(); publishScene(); Serial.println("scene reset to built-in default"); sendAck(cmd, 0); }
  else if (cmd == CMD_DISPLAY_RELOAD) { bool ok = loadScene(); publishScene(); sendAck(cmd, ok ? 0 : 2); }
  else if (cmd == CMD_ANIM_BEGIN) { uint8_t st = animBegin(Ble::cmdArg, Ble::cmdArgLen); Serial.printf("animation upload begin: %d\n", st); sendAck(cmd, st); }
  else if (cmd == CMD_ANIM_END) { uint8_t st = animEnd(); Serial.printf("animation upload end: %d (%u frames, %u bytes)\n", st, Anim::info.frames, (unsigned)Anim::info.bytes); sendAck(cmd, st); }
  else if (cmd == CMD_ANIM_DELETE) {
    if (Ble::cmdArgLen >= 1 && Ble::cmdArg[0] == 1) { xferAbort(); Serial.println("animation upload cancelled"); }   // keeps the stored animation
    else { xferAbort(); Anim::remove(); publishAnim(); Serial.println("animation deleted"); }
    sendAck(cmd, 0);
  }
  else if (cmd == CMD_ANIM_SETTINGS) {
    uint8_t mode = Ble::cmdArg[0]; uint16_t idle = Ble::cmdArg[1] | (Ble::cmdArg[2] << 8);
    if (Ble::cmdArgLen < 3 || mode > Anim::M_ALWAYS || idle < 3 || idle > 3600) sendAck(cmd, Anim::ST_INVALID);
    else { Anim::info.mode = mode; Anim::info.idleSec = idle; Anim::saveSettings(); publishAnim(); Serial.printf("animation settings: mode %d, idle %u s\n", mode, idle); sendAck(cmd, 0); }
  }
  else if (cmd == CMD_SET_TIME) {
    uint32_t t = Ble::cmdArg[0] | (Ble::cmdArg[1] << 8) | (Ble::cmdArg[2] << 16) | ((uint32_t)Ble::cmdArg[3] << 24);
    if (Ble::cmdArgLen < 4 || t < 1577836800UL) sendAck(cmd, 4);                 // before 2020 = not a real clock
    else { Widgets::setLocalTime(t); saveClock(); Serial.printf("clock set (local %lu)\n", (unsigned long)t); sendAck(cmd, 0); }
  }
  else if (cmd == CMD_PREVIEW_WIDGET) {
    uint8_t id = Ble::cmdArg[0];
    if (Ble::cmdArgLen < 1 || id < 1 || id > Widgets::kNumWidgets || !haveOled) sendAck(cmd, 4);
    else { lastInputAt = millis(); if (asleep) setAsleep(false); cycleIdx = 0; ovStart(id, 20); oledDirty = true; sendAck(cmd, 0); }   // the screen wakes for a preview
  }
  else if (cmd == CMD_CAPTURE) { lastInputAt = millis(); captureNext = 0; sendAck(cmd, haveOled ? 0 : 3); }
  else if (cmd == CMD_SAVE) { lastInputAt = millis(); bool ok = saveConfig(); Serial.printf("config saved: %d\n", ok); sendAck(cmd, ok ? 0 : 1); }
  else if (cmd == CMD_RESET_DEFAULTS) { lastInputAt = millis(); config = defaultConfig(); publishConfig(); applyDisplaySettings(); bool ok = saveConfig(); oledDirty = true; Serial.println("config reset to defaults"); sendAck(cmd, ok ? 0 : 1); }
  else if (cmd == CMD_RELOAD) { lastInputAt = millis(); Config n; bool ok = loadConfig(&n); if (!ok) n = defaultConfig(); config = n; publishConfig(); applyDisplaySettings(); oledDirty = true; sendAck(cmd, ok ? 0 : 2); }
  else if (cmd == CMD_SET_NAME) {
    if (Ble::cmdArgLen == 0) { prefs.begin("deck", false); prefs.remove("devname"); prefs.end(); Serial.println("device name reset to remotwa (applies after restart)"); sendAck(cmd, 0); }
    else if (!Ble::nameValid(Ble::cmdArg, Ble::cmdArgLen)) sendAck(cmd, 4);
    else { char nm[17]; memcpy(nm, Ble::cmdArg, Ble::cmdArgLen); nm[Ble::cmdArgLen] = 0; prefs.begin("deck", false); size_t w = prefs.putString("devname", nm); prefs.end(); Serial.printf("device name saved: %s (applies after restart)\n", nm); sendAck(cmd, w ? 0 : 1); }
  }
  else if (cmd == CMD_FW_BEGIN) { uint8_t st = fwBegin(Ble::cmdArg, Ble::cmdArgLen); sendAck(cmd, st); }
  else if (cmd == CMD_FW_END) { uint8_t st = fwEnd(); sendAck(cmd, st); }
  else if (cmd == CMD_FW_ABORT) { fwAbort(); sendAck(cmd, 0); }
  // One single notification: two back-to-back notifications on the same characteristic lose the first one, so the version rides inside the ack.
  else if (cmd == CMD_VERSION) { uint8_t b[6] = {EV_CMD_ACK, CMD_VERSION, 0, kFwMajor, kFwMinor, kFwPatch}; Ble::event(b, 6); }
  else if (cmd) sendAck(cmd, 0xFF);
}

// compares configs by their encoding (struct memcmp would include uninitialised padding bytes)
bool sameCfg(const Config& a, const Config& b) { static uint8_t x[kConfigBytes], y[kConfigBytes]; encodeConfig(a, x); encodeConfig(b, y); return memcmp(x, y, kConfigBytes) == 0; }

// on-device self-test of the codec (no host compiler on this machine)
void selfTest() {
  int fails = 0;
  auto check = [&](const char* name, bool ok) { Serial.printf("  %s: %s\n", ok ? "PASS" : "FAIL", name); if (!ok) fails++; };
  static uint8_t b[kConfigMaxBytes], v[kConfigBytes];
  static Config d, o, m, bad;
  d = defaultConfig();
  size_t n = encodeConfig(d, b);
  check("encoded length == 361", n == kConfigBytes && n == 361);
  { char want[24]; snprintf(want, sizeof want, "REMOTWA-FW:%d.%d.%d", kFwMajor, kFwMinor, kFwPatch); check("version marker matches the version numbers", strcmp(kFwMarker, want) == 0); }
  check("crc32 check value", FwUpdate::crc32((const uint8_t*)"123456789", 9) == 0xCBF43926u);
  { uint32_t c = FwUpdate::crcStep(0xFFFFFFFFu, (const uint8_t*)"1234", 4); c = FwUpdate::crcStep(c, (const uint8_t*)"56789", 5); check("crc32 incremental", (c ^ 0xFFFFFFFFu) == 0xCBF43926u); }
  check("update percent", FwUpdate::percent(50, 200) == 25 && FwUpdate::percent(0, 0) == 0 && FwUpdate::percent(200, 200) == 100);
  check("device name rules", Ble::nameValid((const uint8_t*)"remotwa", 7) && Ble::nameValid((const uint8_t*)"Desk 2", 6) && !Ble::nameValid((const uint8_t*)" x", 2) && !Ble::nameValid((const uint8_t*)"x ", 2) && !Ble::nameValid((const uint8_t*)"", 0) && !Ble::nameValid((const uint8_t*)"12345678901234567", 17) && !Ble::nameValid((const uint8_t*)"a\x01", 2));
  check("round trip default", decodeConfig(b, n, &o) == CODEC_OK && sameCfg(d, o));
  m = d; m.keys[0].press = {A_FAN_SPEED, 5}; m.knob[2].step = -3; m.macros[2].n = 3; m.macros[2].steps[0] = {A_MACRO, 1}; m.holdMs = 1200; m.sleepSec = 0;
  n = encodeConfig(m, b);
  check("round trip modified", decodeConfig(b, n, &o) == CODEC_OK && sameCfg(m, o));
  n = encodeConfig(d, b); b[20] ^= 0x01;
  check("bit flip -> CRC error", decodeConfig(b, n, &o) == CODEC_CRC);
  n = encodeConfig(d, b);
  check("truncated -> length error", decodeConfig(b, n - 1, &o) == CODEC_LENGTH);
  check("too long -> length error", decodeConfig(b, n + 1, &o) == CODEC_LENGTH);
  bad = d; bad.keys[4].press = {A_FAN_SPEED, 9}; n = encodeConfig(bad, b);
  check("fan speed 9 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  bad = d; bad.keys[4].press = {(ActionType)99, 0}; n = encodeConfig(bad, b);
  check("unknown action -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  bad = d; bad.holdMs = 10; n = encodeConfig(bad, b);
  check("holdMs 10 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  bad = d; bad.knob[0].step = 0; n = encodeConfig(bad, b);
  check("knob step 0 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  bad = d; bad.acMinTemp = 20; bad.acDefaultTemp = 18; n = encodeConfig(bad, b);
  check("AC default below min -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  n = encodeConfig(d, b); b[0] = 9; uint16_t c = crc16(b, n - 2); b[n - 2] = c & 0xFF; b[n - 1] = c >> 8;
  check("format version 9 -> format error", decodeConfig(b, n, &o) == CODEC_FORMAT);
  // format 1 (134 bytes, no text slots) still loads; keyboard actions and text slots round trip
  { encodeConfig(d, v); size_t l1 = kConfigBytesV1; v[0] = 1; uint16_t c1 = crc16(v, l1 - 2); v[l1 - 2] = c1 & 0xFF; v[l1 - 1] = c1 >> 8;
    check("format 1 (134 bytes) migrates", decodeConfig(v, l1, &o) == CODEC_OK && sameCfg(d, o));
    encodeConfig(d, v); v[0] = 2; memset(v + kConfigBytesV1 - 2, 0, 100); size_t l2 = kConfigBytesV2; uint16_t c2 = crc16(v, l2 - 2); v[l2 - 2] = c2 & 0xFF; v[l2 - 1] = c2 >> 8;
    check("format 2 (234 bytes) migrates", decodeConfig(v, l2, &o) == CODEC_OK && sameCfg(d, o));
    encodeConfig(d, v); v[0] = 3; size_t l3 = kConfigBytesV3; uint16_t c3 = crc16(v, l3 - 2); v[l3 - 2] = c3 & 0xFF; v[l3 - 1] = c3 >> 8;
    check("format 3 (334 bytes) migrates", decodeConfig(v, l3, &o) == CODEC_OK && sameCfg(d, o) && o.contrast == 207 && o.rotate180 == 0);
    encodeConfig(d, v); v[0] = 4; size_t l4 = kConfigBytesV4; uint16_t c4 = crc16(v, l4 - 2); v[l4 - 2] = c4 & 0xFF; v[l4 - 1] = c4 >> 8;
    check("format 4 (336 bytes) migrates, knob follows target", decodeConfig(v, l4, &o) == CODEC_OK && sameCfg(d, o) && o.knobMode == 0 && o.knobCw.type == A_NONE); }
  { // widgets: format 5 migration, format 6 round trip, validation
    encodeConfig(d, v); v[0] = 5; size_t l5 = kConfigBytesV5; uint16_t c5 = crc16(v, l5 - 2); v[l5 - 2] = c5 & 0xFF; v[l5 - 1] = c5 >> 8;
    check("format 5 (346 bytes) migrates with widget defaults", decodeConfig(v, l5, &o) == CODEC_OK && sameCfg(d, o) && o.widget[0] == 1 && o.prayer[0] == 0xFFFF && o.clock24 == 1);
    Config& wc = m; wc = d; wc.widget[0] = 3; wc.widget[1] = 2; wc.widget[2] = 0; wc.clock24 = 0; wc.clockSeconds = 1; wc.prayer[0] = 5 * 60 + 12; wc.prayer[2] = 15 * 60 + 40; wc.prayer[4] = 1439;
    wc.keys[0].press = {A_SHOW_WIDGET, (int16_t)((10 << 8) | 3)}; wc.keys[1].press = {A_CYCLE_WIDGETS, 15}; wc.keys[2].press = {A_COUNTDOWN, 25}; wc.keys[2].hold = {A_COUNTDOWN, 0};
    n = encodeConfig(wc, b); check("widget config round trip", decodeConfig(b, n, &o) == CODEC_OK && sameCfg(wc, o) && o.prayer[2] == 940 && o.widget[1] == 2);
    Config& wb = bad; wb = wc; wb.widget[0] = 9; n = encodeConfig(wb, b); check("widget id 9 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.prayer[1] = 1440; n = encodeConfig(wb, b); check("prayer 24:00 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.keys[0].press = {A_SHOW_WIDGET, (int16_t)((61 << 8) | 1)}; n = encodeConfig(wb, b); check("show widget 61 s -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.keys[0].press = {A_SHOW_WIDGET, 0}; n = encodeConfig(wb, b); check("show widget id 0 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.widget[0] = 6; wb.widget[1] = 7; n = encodeConfig(wb, b); check("PC stats and YouTube widget slots -> valid", decodeConfig(b, n, &o) == CODEC_OK && o.widget[0] == 6 && o.widget[1] == 7);
    wb = wc; wb.keys[0].press = {A_SHOW_WIDGET, (int16_t)((10 << 8) | 7)}; n = encodeConfig(wb, b); check("show YouTube widget -> valid", decodeConfig(b, n, &o) == CODEC_OK);
    wb = wc; wb.keys[0].press = {A_SET_TARGET, 3}; n = encodeConfig(wb, b); check("switch target light -> valid, round trips", decodeConfig(b, n, &o) == CODEC_OK && o.keys[0].press.type == A_SET_TARGET && o.keys[0].press.param == 3);
    wb = wc; wb.keys[0].press = {A_SET_TARGET, 4}; n = encodeConfig(wb, b); check("switch target 4 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    { Target keep = active; active = T_NONE; execute({A_SET_TARGET, 0}, true); bool a1 = active == T_FAN; execute({A_SET_TARGET, 0}, true); bool a2 = active == T_AC; execute({A_SET_TARGET, 0}, true); bool a3 = active == T_LIGHT;
      execute({A_SET_TARGET, 0}, true); bool a4 = active == T_FAN; execute({A_SET_TARGET, 2}, false); bool a5 = active == T_AC; active = keep;
      check("switch target: next cycles fan > AC > light > fan, a number picks one", a1 && a2 && a3 && a4 && a5); }
    { using namespace Widgets::Data; Pc keepPc = pc; Yt keepYt = yt; uint32_t keepPend = ytPendingSubs;
      yt.have = false; ytPendingSubs = 0;
      uint8_t pcf[5] = {1, 12, 55, 80, 255}; bool ok1 = apply(pcf, 5, 1000) && pc.have && pc.cpu == 12 && pc.ram == 55 && pc.disk == 80 && pc.gpu == 255 && pc.at == 1000;
      uint8_t ytf[20] = {2, 4, 0x40, 0x42, 0x0F, 0, 0xE8, 0x03, 0, 0, 0x0A, 0, 0, 0, 5, 'H', 'e', 'l', 'l', 'o'}; bool ok2 = apply(ytf, 20, 2000) && yt.have && yt.subs == 1000000UL && yt.views == 1000 && yt.likes == 10 && strcmp(yt.title, "Hello") == 0 && (yt.flags & 4);
      bool ok3 = !apply(pcf, 3, 0) && !apply(ytf, 10, 0) && !apply(ytf, 0, 0); uint8_t bad[2] = {9, 0}; ok3 = ok3 && !apply(bad, 2, 0);
      char f1[16], f2[16], f3[16], f4[16], f5[16]; fmtCount(999, f1, 16); fmtCount(12345, f2, 16); fmtCount(456789, f3, 16); fmtCount(1234567, f4, 16); fmtCount(250000000UL, f5, 16);
      check("PC data frames are parsed and bad ones rejected", ok1 && ok2 && ok3);
      char s1[16], s2[16], s3[16]; fmtSubs(12345, s1, 16); fmtSubs(999999, s2, 16); fmtSubs(1000000, s3, 16);
      check("subscribers: whole number up to 999999, then short (1.0M)", !strcmp(s1, "12345") && !strcmp(s2, "999999") && !strcmp(s3, "1.0M"));
      check("compact counts: 999, 12.3K, 456K, 1.2M, 250M", !strcmp(f1, "999") && !strcmp(f2, "12.3K") && !strcmp(f3, "456K") && !strcmp(f4, "1.2M") && !strcmp(f5, "250M"));
      { uint8_t y1[15] = {2, 0, 0x30, 0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, y2[15] = {2, 0, 0x40, 0x42, 0x0F, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, y3[15] = {2, 0, 0x31, 0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, y4[16] = {2, 0, 0x32, 0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5};
        yt.have = false; ytPendingSubs = 0; bool s1 = apply(y1, 15, 10) && yt.subs == 4912;
        bool s2 = !apply(y2, 15, 20) && yt.subs == 4912;                           // 4,912 -> 1,000,000 once: held back
        bool s3 = apply(y3, 15, 30) && yt.subs == 4913;                            // normal growth is taken at once
        bool s4 = !apply(y4, 16, 40) && yt.subs == 4913;                           // title length does not fit the frame: thrown away
        bool s5 = !apply(y2, 15, 50) && apply(y2, 15, 60) && yt.subs == 1000000UL;  // a real jump is shown once it is seen twice in a row
        check("YouTube: a one-off jump in subscribers is held back, damaged frames are dropped", s1 && s2 && s3 && s4 && s5); }
      pc = keepPc; yt = keepYt; ytPendingSubs = keepPend; }
    wb = wc; wb.keys[2].press = {A_COUNTDOWN, 181}; n = encodeConfig(wb, b); check("countdown 181 min -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.keys[1].press = {A_FAN_TOGGLE, 2}; n = encodeConfig(wb, b); check("fan toggle speed 2 -> valid, round trips", decodeConfig(b, n, &o) == CODEC_OK && o.keys[1].press.type == A_FAN_TOGGLE && o.keys[1].press.param == 2);
    wb = wc; wb.keys[1].press = {A_FAN_TOGGLE, 0}; n = encodeConfig(wb, b); check("fan toggle speed 0 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.keys[1].press = {A_FAN_TOGGLE, 6}; n = encodeConfig(wb, b); check("fan toggle speed 6 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    wb = wc; wb.keys[2].press = {A_TYPE_SECRET, 3}; n = encodeConfig(wb, b); check("type password slot 3 -> valid, round trips", decodeConfig(b, n, &o) == CODEC_OK && o.keys[2].press.type == A_TYPE_SECRET && o.keys[2].press.param == 3);
    wb = wc; wb.keys[2].press = {A_TYPE_SECRET, (int16_t)kNumTexts}; n = encodeConfig(wb, b); check("type password slot out of range -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  }
  { // command queue (two commands back to back must both arrive) and the clock
    uint8_t c1[3] = {13, 1, 2}, c2[1] = {4}, c3[2] = {9, 7};
    bool p1 = Ble::pushCommand(c1, 3), p2 = Ble::pushCommand(c2, 1), p3 = Ble::pushCommand(c3, 2);
    uint8_t t1 = Ble::takeCommand(); uint8_t l1 = Ble::cmdArgLen, x1 = Ble::cmdArg[1];
    uint8_t t2 = Ble::takeCommand(); uint8_t l2 = Ble::cmdArgLen;
    uint8_t t3 = Ble::takeCommand(), t4 = Ble::takeCommand();
    check("three queued commands come out in order with their arguments", p1 && p2 && p3 && t1 == 13 && l1 == 2 && x1 == 2 && t2 == 4 && l2 == 0 && t3 == 9 && t4 == 0);
    bool filled = true; uint8_t one[1] = {1}; for (int i = 0; i < Ble::kCmdSlots - 1; i++) filled = filled && Ble::pushCommand(one, 1);
    bool over = Ble::pushCommand(one, 1); while (Ble::takeCommand()) {}
    check("command queue takes 7, refuses the 8th, then empties", filled && !over && Ble::takeCommand() == 0);
    uint32_t keep = Widgets::localNow(); bool ks = Widgets::timeSet, ky = Widgets::timeSynced;
    Widgets::setLocalTime(1797235200UL); uint32_t g = Widgets::localNow();
    check("clock set reads back (within 2 s) and counts as accurate", g >= 1797235200UL && g <= 1797235202UL && Widgets::timeSynced);
    struct timeval tv; tv.tv_sec = (time_t)keep; tv.tv_usec = 0; settimeofday(&tv, nullptr); Widgets::timeSet = ks; Widgets::timeSynced = ky;    // put the real clock back
  }
  { // widgets: date, formatting, prayer, timer
    using namespace Widgets;
    Widgets::Date a = civil(1797206400UL + 13 * 3600 + 420), l = civil(1709164800UL), y2 = civil(951868800UL), e = civil(1798675200UL + 86399);
    check("date 2026-12-14 Mon", a.y == 2026 && a.m == 12 && a.d == 14 && a.wd == 1);
    check("leap day 2024-02-29 Thu", l.y == 2024 && l.m == 2 && l.d == 29 && l.wd == 4);
    check("2000-03-01 Wed", y2.y == 2000 && y2.m == 3 && y2.d == 1 && y2.wd == 3);
    check("2026-12-31 end of year", e.y == 2026 && e.m == 12 && e.d == 31 && e.wd == 4);
    char t[24]; const char* ap = "";
    fmtDuration(7980, t, sizeof t); check("duration 2h 13m", strcmp(t, "2h 13m") == 0);
    fmtDuration(785, t, sizeof t); check("duration 13m 05s", strcmp(t, "13m 05s") == 0);
    fmtDuration(45, t, sizeof t); check("duration 45s", strcmp(t, "45s") == 0);
    fmtClock(15 * 60 + 42, true, t, sizeof t, &ap); check("clock 24h 15:42", strcmp(t, "15:42") == 0 && ap[0] == 0);
    fmtClock(0, false, t, sizeof t, &ap); check("clock 12h midnight 12:00 AM", strcmp(t, "12:00") == 0 && strcmp(ap, "AM") == 0);
    fmtClock(13 * 60 + 5, false, t, sizeof t, &ap); check("clock 12h 1:05 PM", strcmp(t, "1:05") == 0 && strcmp(ap, "PM") == 0);
    const uint16_t pr[5] = {300, 750, 930, 1110, 1230}; uint32_t wait = 0;
    check("next prayer at 13:00 is Asr in 2h30", nextPrayer(pr, 13 * 3600, &wait) == 2 && wait == 9000);
    check("next prayer at 23:00 is tomorrow's Fajr", nextPrayer(pr, 23 * 3600, &wait) == 0 && wait == 6 * 3600);
    check("a prayer exactly now is not the next one (Asr is)", nextPrayer(pr, 750 * 60, &wait) == 2 && wait == 180 * 60);
    const uint16_t some[5] = {kPrayerOff, kPrayerOff, 930, kPrayerOff, kPrayerOff}; const uint16_t none[5] = {kPrayerOff, kPrayerOff, kPrayerOff, kPrayerOff, kPrayerOff};
    check("disabled prayers are skipped", nextPrayer(some, 3600, &wait) == 2 && nextPrayer(none, 3600, &wait) == -1);
    Timer::reset(); Timer::press(1);
    check("timer starts running ~60 s", Timer::st == Timer::RUNNING && Timer::remainingMs() > 59000 && Timer::remainingMs() <= 60000);
    Timer::press(1); uint32_t paused = Timer::remainingMs(); delay(30);
    check("timer pauses and holds its value", Timer::st == Timer::PAUSED && Timer::remainingMs() == paused);
    Timer::press(1); check("timer resumes", Timer::st == Timer::RUNNING);
    Timer::endAt = nowMs() - 1; bool first = Timer::justFinished(), second = Timer::justFinished();
    check("timer finishes exactly once", first && !second && Timer::st == Timer::DONE && Timer::remainingMs() == 0);
    Timer::press(2); check("pressing after finish starts a new run", Timer::st == Timer::RUNNING && Timer::remainingMs() > 119000);
    Timer::reset(); check("timer reset", Timer::st == Timer::IDLE);
    Timer::totalMs = 5UL * 60000UL; Timer::adjust(1); check("knob +: 5 -> 6 min", Timer::minutes() == 6);
    Timer::totalMs = 9UL * 60000UL; Timer::adjust(1); check("knob +: 9 -> 10 min", Timer::minutes() == 10);
    Timer::adjust(1); check("knob +: 10 -> 15 min", Timer::minutes() == 15);
    Timer::adjust(-1); check("knob -: 15 -> 10 min", Timer::minutes() == 10);
    Timer::adjust(-1); check("knob -: 10 -> 9 min", Timer::minutes() == 9);
    Timer::totalMs = 60UL * 60000UL; Timer::adjust(1); check("knob +: 60 -> 75 min", Timer::minutes() == 75);
    Timer::adjust(-1); check("knob -: 75 -> 60 min", Timer::minutes() == 60);
    Timer::totalMs = 1UL * 60000UL; Timer::adjust(-1); check("knob -: clamps at 1 min", Timer::minutes() == 1);
    Timer::totalMs = 180UL * 60000UL; Timer::adjust(1); check("knob +: clamps at 180 min", Timer::minutes() == 180);
    Timer::totalMs = 25UL * 60000UL; Timer::pressCurrent(); bool ignored = !Timer::adjust(1); check("knob is ignored while running, push uses the set length", ignored && Timer::st == Timer::RUNNING && Timer::minutes() == 25);
    Timer::reset(); Timer::totalMs = 5UL * 60000UL;
    check("widget actions keep the overlay, others do not", isOverlayAction({A_CYCLE_WIDGETS, 15}) && isOverlayAction({A_COUNTDOWN, 0}) && isOverlayAction({A_PLAY_ANIMATION, 0}) && !isOverlayAction({A_FAN_POWER, 0}) && !isOverlayAction({A_SHOW_MESSAGE, (int16_t)((3 << 8) | 0)}));
    { using namespace Snake; reset(1000, 12345);
      bool a = len == 1 && bx[0] == kW / 2 && by[0] == kH / 2 && phase == READY && !onSnake(fx, fy);
      turn(LEFT, 1000); bool started = phase == PLAYING && dir == LEFT;                 // any direction key starts it, also the ones a long snake could not take
      stepOnce(); bool left = bx[0] == kW / 2 - 1 && by[0] == kH / 2;
      check("snake: starts on the first key in that direction, one block long", a && started && left);
      reset(2000, 777); turn(UP, 2000); fx = bx[0]; fy = by[0] - 1; stepOnce(); bool grew = len == 2 && score == 1 && phase == PLAYING && !onSnake(fx, fy);
      turn(DOWN, 2100); bool noBack = nq == 0; turn(RIGHT, 2100); bool turned = nq == 1;
      check("snake: eating grows it and scores; no U-turn, a side turn is kept", grew && noBack && turned);
      reset(3000, 5); bx[0] = kW - 1; turn(UP, 3000); turn(RIGHT, 3000); stepOnce(); stepOnce(); uint16_t sc = score;
      check("snake: the wall ends the game and keeps the best score", phase == OVER && best >= sc);
      reset(4000, 9); len = 5; const uint8_t sx[5] = {5, 5, 6, 6, 5}, sy[5] = {5, 6, 6, 5, 4}; memcpy(bx, sx, 5); memcpy(by, sy, 5); dir = DOWN; phase = PLAYING; nq = 0; fx = 20; fy = 2;
      stepOnce(); check("snake: running into itself ends the game", phase == OVER);
      reset(5000, 3); turn(UP, 5000); uint8_t hy = by[0]; tick(5000 + stepMs() - 1); bool early = by[0] == hy; tick(5000 + stepMs()); bool later = by[0] == hy - 1;
      check("snake: moves once per step time", early && later);
      score = 0; bool s0 = stepMs() == 220; score = 20; bool s20 = stepMs() == 100; score = 500; bool smin = stepMs() == 90; score = 0;
      check("snake: speeds up with the score, with a limit", s0 && s20 && smin);
    }
  }
  { Config& ko = m; ko = d; ko.knobMode = 4; ko.knobCw = {A_MEDIA, 1}; ko.knobCcw = {A_MEDIA, 2}; ko.knobPush = {A_MEDIA, 3};
    n = encodeConfig(ko, b); check("knob override round trip", decodeConfig(b, n, &o) == CODEC_OK && sameCfg(ko, o) && o.knobMode == 4 && o.knobCcw.param == 2);
    Config& bk = bad; bk = ko; bk.knobMode = 5; n = encodeConfig(bk, b); check("knob mode 5 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    bk = ko; bk.knobCw = {A_MEDIA, 9}; n = encodeConfig(bk, b); check("knob override with bad action -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID); }
  Config& kb = m; kb = d; kb.keys[0].press = {A_KEY_COMBO, (int16_t)((Hid::kCtrl | Hid::kShift) << 8 | 0x10)}; kb.keys[1].press = {A_MEDIA, 5};
  kb.keys[2].press = {A_OPEN_APP, 0}; kb.texts[0].len = 6; memcpy(kb.texts[0].s, "chrome", 6);
  n = encodeConfig(kb, b);
  check("keyboard actions + text round trip", decodeConfig(b, n, &o) == CODEC_OK && sameCfg(kb, o));
  bad = kb; bad.keys[1].press = {A_MEDIA, 9}; n = encodeConfig(bad, b);
  check("media 9 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  bad = kb; bad.texts[0].s[2] = 7; n = encodeConfig(bad, b);
  check("control char in text -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
  { uint8_t mo, ke; check("ascii mapping", Hid::asciiToKey('A', &mo, &ke) && mo == Hid::kShift && ke == 0x04 && Hid::asciiToKey('0', &mo, &ke) && ke == 0x27 && !Hid::asciiToKey('\n', &mo, &ke)); }
  { Config& dc = m; dc = d; dc.contrast = 40; dc.rotate180 = 1; dc.keys[0].press = {A_SHOW_MESSAGE, (int16_t)((5 << 8) | 2)}; n = encodeConfig(dc, b);
    check("display settings + show-message round trip", decodeConfig(b, n, &o) == CODEC_OK && sameCfg(dc, o) && o.contrast == 40 && o.rotate180 == 1);
    bad = dc; bad.keys[0].press = {A_SHOW_MESSAGE, (int16_t)((0 << 8) | 2)}; n = encodeConfig(bad, b); check("show message for 0 s -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    { Config& pa = bad; pa = d; pa.keys[1].press = {A_PLAY_ANIMATION, 0}; n = encodeConfig(pa, b); check("play animation (until input) valid", decodeConfig(b, n, &o) == CODEC_OK && o.keys[1].press.type == A_PLAY_ANIMATION);
      pa.keys[1].press = {A_PLAY_ANIMATION, 61}; n = encodeConfig(pa, b); check("play animation 61 s -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID); }
    bad = dc; bad.keys[0].press = {A_SHOW_MESSAGE, (int16_t)((31 << 8) | 2)}; n = encodeConfig(bad, b); check("show message for 31 s -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID);
    bad = dc; bad.rotate180 = 2; n = encodeConfig(bad, b); check("rotate 2 -> invalid", decodeConfig(b, n, &o) == CODEC_INVALID); }
  // display scenes: built-in default + the operator test scene (same vectors as the web tests), validator rejects damage
  check("default scene validates", Scene::validate(kDefaultScene, kDefaultSceneLen) == CODEC_OK);
  check("self-test scene validates", Scene::validate(kSelfTestScene, kSelfTestSceneLen) == CODEC_OK);
  { Scene::Vars v = {}; v.fanOn = 1; v.fanSpeed = 3; v.acOn = 0; v.acTemp = 27; v.lightOn = 0; v.target = 2; v.targetName = "AC"; v.batteryPct = 82; v.batteryMv = 3980; v.batteryV = 3.98f;
    v.ble = 1; v.pc = 0; v.last = "fan ON"; v.sinceMs = 700; v.uptimeS = 125; v.banner = 0;
    static int idx; static bool allOk; idx = 0; allOk = true;
    Scene::render(oled, kSelfTestScene, v, [](const char* t) { if (idx >= kSelfTestCount || strcmp(t, kSelfTestExpected[idx]) != 0) { allOk = false; Serial.printf("    widget %d: got \"%s\" want \"%s\"\n", idx, t, idx < kSelfTestCount ? kSelfTestExpected[idx] : "?"); } idx++; });
    check("scene expressions match the web reference", allOk && idx == kSelfTestCount); }
  { static uint8_t sb[Scene::kMaxBytes]; size_t sl = kDefaultSceneLen; memcpy(sb, kDefaultScene, sl);
    sb[10] ^= 1; check("scene bit flip -> CRC error", Scene::validate(sb, sl) == CODEC_CRC);
    check("scene truncated -> rejected", Scene::validate(kDefaultScene, kDefaultSceneLen - 1) != CODEC_OK);
    memcpy(sb, kDefaultScene, sl); sb[0] = 0; uint16_t cs = crc16(sb, sl - 2); sb[sl - 2] = cs & 0xFF; sb[sl - 1] = cs >> 8; check("scene bad magic -> format error", Scene::validate(sb, sl) == CODEC_FORMAT);
    memcpy(sb, kDefaultScene, sl); sb[2] = 0; cs = crc16(sb, sl - 2); sb[sl - 2] = cs & 0xFF; sb[sl - 1] = cs >> 8; check("scene with 0 pages -> invalid", Scene::validate(sb, sl) == CODEC_INVALID);
    check("oversized scene -> too long", Scene::validate(sb, Scene::kMaxBytes + 1) == CODEC_TOO_LONG); }
  // NVS persistence round trip (restores the live config afterwards)
  static Config keep, back;
  keep = config; config = m; bool saved = saveConfig(); bool loaded = loadConfig(&back);
  check("NVS save+load", saved && loaded && sameCfg(m, back));
  config = keep; saveConfig();
  { size_t keepLen = sceneLen; static uint8_t keepScene[Scene::kMaxBytes]; memcpy(keepScene, sceneBuf, keepLen); bool keepDef = sceneIsDefault;
    memcpy(sceneBuf, kSelfTestScene, kSelfTestSceneLen); sceneLen = kSelfTestSceneLen; bool sv = saveScene(); bool ld = loadScene();
    check("scene NVS save+load", sv && ld && sceneLen == kSelfTestSceneLen && memcmp(sceneBuf, kSelfTestScene, sceneLen) == 0);
    resetSavedScene(); check("scene reset -> default", sceneIsDefault && sceneLen == kDefaultSceneLen);
    if (!keepDef) { memcpy(sceneBuf, keepScene, keepLen); sceneLen = keepLen; sceneIsDefault = false; saveScene(); } }
  { // animation: frame decoding and file validation (uses a scratch file, never the stored animation)
    static uint8_t buf[Anim::kFrame]; memset(buf, 0, sizeof buf);
    const uint8_t blank[] = {0,255,0,255,0,255,0,255,0,4};
    check("anim blank frame covers 1024", Anim::applyFrame(blank, sizeof blank, buf));
    const uint8_t one[] = {5,0,255,0,255,0,255,0,255,0,3}; memset(buf, 0, sizeof buf);
    check("anim xor frame", Anim::applyFrame(one, sizeof one, buf) && buf[0] == 5 && buf[1] == 0);
    const uint8_t shortF[] = {0,255}; const uint8_t zeroRun[] = {0,0}; const uint8_t over[] = {0,255,0,255,0,255,0,255,0,5};
    check("anim short frame rejected", !Anim::applyFrame(shortF, sizeof shortF, buf));
    check("anim zero run rejected", !Anim::applyFrame(zeroRun, sizeof zeroRun, buf));
    check("anim overrun rejected", !Anim::applyFrame(over, sizeof over, buf));
    uint8_t f[18 + 2] = {0xDA,0x01,1,0,10,0, 10,0, 0,255,0,255,0,255,0,255,0,4};
    uint16_t cr = crc16(f, 18); f[18] = cr & 0xFF; f[19] = cr >> 8;
    const char* tp = "/selftest.bin"; uint16_t fr = 0; uint8_t fps = 0; uint32_t by = 0;
    File w = LittleFS.open(tp, "w"); w.write(f, sizeof f); w.close();
    check("anim file validates", Anim::validateFile(tp, &fr, &fps, &by) == Anim::ST_OK && fr == 1 && fps == 10 && by == 20);
    f[7] ^= 1; w = LittleFS.open(tp, "w"); w.write(f, sizeof f); w.close();
    check("anim damaged file -> CRC", Anim::validateFile(tp, &fr, &fps, &by) == Anim::ST_CRC);
    LittleFS.remove(tp);
  }
  Serial.printf("selftest %s (%d failed)\n", fails ? "FAILED" : "PASSED", fails);
}

void printStatus() {
  Serial.printf("STATE fan=%s spd=%d | ac=%s %dC | light=%s | target=%s | queue=%d sent=%lu | batt %.3fV (raw %.3fV%s) %d%% | display %s%s | PC keyboard=%s media=%s\n",
    fanOn ? "on" : "off", fanIdx + 1, acIsOn ? "on" : "off", acTemp, lightOn ? "on" : "off", targetName(knobTarget()),
    queuePending(), (unsigned long)sentCount, gVolts, gRawVolts, gUsbPower ? " USB" : "", gPct, asleep ? "asleep" : "awake", testScreen ? " (test screen)" : "", Hid::ready() ? "subscribed" : "no", Hid::mediaReady() ? "subscribed" : "no");
}

void handleSerial() {
  static char pending = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (pending) {
      if (c >= '0' && c <= '8') {
        int id = c - '0';
        if (pending == 'k') { keyDown(id, true); ks[id].held = false; keyUp(id); }
        else { keyDown(id, true); keyHeld(id); ks[id].holdFired = true; keyUp(id); }
      }
      pending = 0; continue;
    }
    if (c == 'k' || c == 'h') pending = c;
    else if (c == 'l') knobMoved(-1);
    else if (c == 'r') knobMoved(+1);
    else if (c == 'p') knobPushDown();
    else if (c == 's') { printStatus(); Serial.printf("loop: %lu per second, longest gap %lu ms\n", (unsigned long)gLoopsPerSec, (unsigned long)gWorstGapMs); }
    else if (c == 'w') { touch(); }
    else if (c == 'x') selfTest();
    else if (c == 'd') { uint8_t b[kConfigBytes]; size_t n = encodeConfig(config, b); Serial.print("CONFIG HEX: "); for (size_t i = 0; i < n; i++) Serial.printf("%02x", b[i]); Serial.println(); }
    else if (c == 't') { testScreen = !testScreen; Serial.printf("test screen %s\n", testScreen ? "ON" : "off"); }
    else if (c == 'c') Serial.printf("clock: %s, local time %lu (%s)\n", Widgets::timeSet ? "set" : "NOT set", (unsigned long)Widgets::localNow(), Widgets::timeSynced ? "accurate" : "approximate");
    else if (c == 'C') { Widgets::setLocalTime(1797235200UL); Serial.println("clock set to a fixed test time (2026-12-14 08:00)"); }       // debug: lets the restart test run without Bluetooth
    else if (c == 'R') { resetSavedScene(); publishScene(); oledDirty = true; Serial.println("display scene reset to built-in default"); }
  }
}

void releaseWakePins() {
  gpio_deep_sleep_hold_dis();
  const int pins[] = {kRowPin[0], kRowPin[1], kColPin[0], kColPin[1], kColPin[2], kColPin[3], kKnobSw, kRedPin};
  for (int p : pins) { gpio_hold_dis((gpio_num_t)p); rtc_gpio_hold_dis((gpio_num_t)p); rtc_gpio_deinit((gpio_num_t)p); }
}

void enterDeepSleep() {
  stopKeyTimer();
  // Check that no key is currently pulled low before arming ANY_LOW wakeup.
  for (int r = 0; r < 2; r++) { pinMode(kRowPin[r], OUTPUT); digitalWrite(kRowPin[r], LOW); }
  delayMicroseconds(60);
  if (digitalRead(kRedPin) == LOW || digitalRead(kKnobSw) == LOW ||
      digitalRead(kColPin[0]) == LOW || digitalRead(kColPin[1]) == LOW ||
      digitalRead(kColPin[2]) == LOW || digitalRead(kColPin[3]) == LOW) {
    for (int r = 0; r < 2; r++) pinMode(kRowPin[r], INPUT);
    lastInputAt = millis();
    return;
  }
  Serial.println("entering deep sleep (press any key or push knob to wake)");
  Serial.flush();
  rtcState.magic = kRtcMagic;
  rtcState.fanOn = fanOn; rtcState.acOn = acIsOn; rtcState.lightOn = lightOn;
  rtcState.fanIdx = (uint8_t)fanIdx; rtcState.acTemp = acTemp; rtcState.active = (uint8_t)active;
  snprintf(rtcState.lastLabel, sizeof rtcState.lastLabel, "%s", lastLabel);
  saveClock();
  if (haveOled) oled.setPowerSave(1);
  Ble::stopForSleep();
  for (int r = 0; r < 2; r++) {
    pinMode(kRowPin[r], OUTPUT); digitalWrite(kRowPin[r], LOW);
    gpio_hold_en((gpio_num_t)kRowPin[r]);
  }
  gpio_deep_sleep_hold_en();
  const int wakePins[] = {kColPin[0], kColPin[1], kColPin[2], kColPin[3], kKnobSw, kRedPin};
  uint64_t mask = 0;
  for (int p : wakePins) {
    rtc_gpio_init((gpio_num_t)p);
    rtc_gpio_set_direction((gpio_num_t)p, RTC_GPIO_MODE_INPUT_ONLY);
    rtc_gpio_pullup_en((gpio_num_t)p);
    rtc_gpio_pulldown_dis((gpio_num_t)p);
    mask |= (1ULL << p);
  }
  esp_sleep_pd_config(ESP_PD_DOMAIN_RTC_PERIPH, ESP_PD_OPTION_ON);
  esp_sleep_enable_ext1_wakeup_io(mask, ESP_EXT1_WAKEUP_ANY_LOW);
  esp_deep_sleep_start();
}

void setup() {
  setCpuFrequencyMhz(80);
  bool wokeFromDeep = (esp_reset_reason() == ESP_RST_DEEPSLEEP);
  uint64_t wakeMask = wokeFromDeep ? esp_sleep_get_ext1_wakeup_status() : 0;
  releaseWakePins();
  for (int r = 0; r < 2; r++) pinMode(kRowPin[r], INPUT);
  for (int c = 0; c < 4; c++) pinMode(kColPin[c], INPUT_PULLUP);
  pinMode(kRedPin, INPUT_PULLUP); pinMode(kKnobSw, INPUT_PULLUP);
  pinMode(kKnobClk, INPUT_PULLUP); pinMode(kKnobDt, INPUT_PULLUP);
  int wakeKey = -1; bool wakeKnob = false;
  if (wokeFromDeep) {
    for (int r = 0; r < 2 && wakeKey < 0; r++) {
      pinMode(kRowPin[r], OUTPUT); digitalWrite(kRowPin[r], LOW); delayMicroseconds(60);
      for (int c = 0; c < 4; c++) if (digitalRead(kColPin[c]) == LOW) { wakeKey = r * 4 + c; break; }
      pinMode(kRowPin[r], INPUT);
    }
    if (wakeKey < 0 && (digitalRead(kRedPin) == LOW || (wakeMask & (1ULL << kRedPin)))) wakeKey = 8;
    if (digitalRead(kKnobSw) == LOW || (wakeMask & (1ULL << kKnobSw))) wakeKnob = true;
  }

  Serial.begin(115200); Serial.setTxTimeoutMs(0);
  if (!wokeFromDeep) delay(300);
  config = defaultConfig();
  bool sceneSaved = loadScene();
  Anim::begin();
  bool loadedSaved = loadConfig(&config) || (config = defaultConfig(), false);
  analogReadResolution(12); analogSetPinAttenuation(kBatPin, ADC_11db);
  engineBegin(&config);
  if (wokeFromDeep && rtcState.magic == kRtcMagic) {
    fanOn = rtcState.fanOn; acIsOn = rtcState.acOn; lightOn = rtcState.lightOn;
    fanIdx = constrain((int)rtcState.fanIdx, 0, 4);
    acTemp = constrain((int)rtcState.acTemp, config.acMinTemp, config.acMaxTemp);
    active = (Target)constrain((int)rtcState.active, 0, 3);
    snprintf(lastLabel, sizeof lastLabel, "%s", rtcState.lastLabel);
    if (acIsOn) { ac.setPower(true); ac.setMode(kSamsungAcCool); ac.setTemp(acTemp); }
    acLastPower = acIsOn; acForceExtended = false;
  }
  onIrSent = bleIrSent;
  attachInterrupt(digitalPinToInterrupt(kKnobClk), encoderIsr, CHANGE);
  attachInterrupt(digitalPinToInterrupt(kKnobDt), encoderIsr, CHANGE);

  Wire.begin(43, 44); Wire.beginTransmission(0x3C);
  haveOled = (Wire.endTransmission() == 0);
  if (haveOled) { oled.setBusClock(400000); oled.begin(); applyDisplaySettings(); }
  testScreen = !wokeFromDeep && (digitalRead(kRedPin) == LOW);    // red key held at power-on = hardware test screen
  updateBattery(true);
  lastInputAt = millis();
  { prefs.begin("deck", true); uint32_t tl = prefs.getUInt("tlast", 0); prefs.end(); int r = Widgets::restoreTime(tl);
    Serial.printf("clock: %s\n", r == 1 ? "kept running through the restart" : r == 2 ? "restored from the last saved time (approximate until the web app connects)" : "not set (the web app sets it when it connects)"); }
  Serial.printf("desk controller M1 ready (%s, 80 MHz). OLED %s. %s. Config v%d, display timeout %us\n",
    wokeFromDeep ? "wake from deep sleep" : "boot", haveOled ? "found" : "NOT found", testScreen ? "TEST SCREEN (red key held at boot)" : "normal mode", config.version, config.sleepSec);
  { uint8_t cb[kConfigBytes]; size_t cn = encodeConfig(config, cb); uint8_t ai[11]; Anim::infoBytes(ai); static char devName[17] = "remotwa"; prefs.begin("deck", true); if (prefs.getString("devname", devName, sizeof devName) == 0) strcpy(devName, "remotwa"); prefs.end(); if (!Ble::nameValid((const uint8_t*)devName, strlen(devName))) strcpy(devName, "remotwa"); Ble::begin(cb, cn, sceneBuf, sceneLen, ai, devName); Serial.printf("BLE name: %s, pairing lock %s\n", devName, Ble::kRequirePairing ? "ON (passkey on screen)" : "off"); }
  Serial.printf("display scene: %s (%u bytes)\n", sceneSaved ? "loaded from flash" : "built-in default", (unsigned)sceneLen);
  Serial.printf("animation: %s (mode %d, idle %u s)\n", Anim::info.present ? "stored" : "none", Anim::info.mode, Anim::info.idleSec);
  Serial.printf("last start: %s\n", resetReasonText());
  Serial.printf("config: %s. BLE advertising as remotwa (fw %d.%d.%d)\n", loadedSaved ? "loaded from flash" : "defaults", kFwMajor, kFwMinor, kFwPatch);
  if (wokeFromDeep && wakeKey >= 0 && wakeKey < kNumKeys) {
    ks[wakeKey].held = true; scanRawHeld[wakeKey] = true; ks[wakeKey].pressedAt = millis(); ks[wakeKey].holdFired = false; keyTested[wakeKey] = true;
    const Action& a = config.keys[wakeKey].press;
    if (config.keys[wakeKey].hold.type == A_NONE) {
      if (isHidAction(a)) { pendingWakeAct = a; pendingWakeUntil = millis() + 4000; }
      else keyAction(a);
    }
  } else if (wokeFromDeep && wakeKnob) {
    ks[9].held = true; scanRawHeld[9] = true; keyTested[9] = true;
    Action a = config.knobMode == 4 ? config.knobPush : (knobCtx() ? knobCtx()->push : Action{A_NONE, 0});
    if (isHidAction(a)) { pendingWakeAct = a; pendingWakeUntil = millis() + 4000; }
    else knobPush();
  }
  startKeyTimer();
  oledDirty = true; draw();
}

void loop() {
  static uint32_t lastBat = 0, lastDraw = 0;
  scanKeys();
  int32_t d = __atomic_exchange_n(&encDelta, 0, __ATOMIC_SEQ_CST);
  if (d != 0) knobMoved(d);
  handleSerial();
  handleBle();
  Ble::keepAdvertising();
  if (pendingWakeAct.type != A_NONE) {
    if (Hid::ready()) { Action a = pendingWakeAct; pendingWakeAct = {A_NONE, 0}; execute(a, true); }
    else if ((int32_t)(millis() - pendingWakeUntil) >= 0) pendingWakeAct = {A_NONE, 0};
  }
  overlayTick();
  animPump();
  animTick();
  captureTick();
  pushState(false);
  engineTick();
  Hid::pump(); Ble::pumpVendor();
  { static uint8_t dbuf[64]; size_t dn = Ble::takeData(dbuf); if (dn) { bool ok = Widgets::Data::apply(dbuf, dn, millis());
      if (ok && (ovWidget == Widgets::W_PCSTATS || ovWidget == Widgets::W_YOUTUBE)) oledDirty = true;
      if (dbuf[0] == 2) { if (ok) Serial.printf("data: YouTube subs %lu views %lu likes %lu\n", (unsigned long)Widgets::Data::yt.subs, (unsigned long)Widgets::Data::yt.views, (unsigned long)Widgets::Data::yt.likes);
        else { Serial.printf("data: YouTube frame ignored (%u bytes, %lu so far):", (unsigned)dn, (unsigned long)Widgets::Data::ytRejected); for (size_t i = 0; i < dn && i < 20; i++) Serial.printf(" %02x", dbuf[i]); Serial.println(); } } } }
  if (millis() - lastBat > (asleep ? 10000UL : 2000UL)) { lastBat = millis(); updateBattery(false); }
  static bool pairWas = false; bool pairNow = Ble::pairActive();
  if (pairNow != pairWas) oledDirty = true;
  if (pairNow && !pairWas) { if (asleep) setAsleep(false); lastInputAt = millis(); }       // a pairing code must be visible
  pairWas = pairNow;
  static uint32_t lastClockSave = 0; if (millis() - lastClockSave > 600000UL) { lastClockSave = millis(); if (!fwOn) saveClock(); }   // every 10 min (only while the time is accurate)
  if (fwOn) { lastInputAt = millis(); if (millis() - fwLastAt > 20000) { fwAbort(); Serial.println("firmware update: no data for 20 s, cancelled"); } }
  if (restartAt && (int32_t)(millis() - restartAt) >= 0) { Serial.flush(); ESP.restart(); }
  if (!asleep && !pairNow && config.sleepSec && !testScreen && millis() - lastInputAt > (uint32_t)config.sleepSec * 1000UL) {
    setAsleep(true); Serial.println("display sleep");
  }
  if (asleep && config.sleepSec && !gUsbPower && !Serial && !fwOn && !pairNow && !testScreen && !animActive && !ovWidget &&
      Widgets::Timer::st != Widgets::Timer::RUNNING && queuePending() == 0 && Hid::pending() == 0 && pendingWakeAct.type == A_NONE &&
      millis() - lastInputAt >= kDeepSleepIdleMs) {
    enterDeepSleep();
  }
  if (!asleep && !animActive) {
    bool game = ovWidget == Widgets::W_SNAKE;      // the game redraws only when the picture changed, so the loop stays fast and no key press is missed
    bool fastTimer = ovWidget == Widgets::W_TIMER && (Widgets::Timer::st == Widgets::Timer::RUNNING || Widgets::Timer::st == Widgets::Timer::DONE);
    bool banner = lastLabel[0] && millis() - lastLabelAt < bannerMs;
    uint32_t period = game ? (Snake::dirty ? 15UL : 1000UL) : fastTimer ? 200UL : banner ? 250UL : 1000UL;
    if (oledDirty || millis() - lastDraw >= period) { lastDraw = millis(); oledDirty = false; Snake::dirty = false; draw(); }
  }
  { static uint32_t cnt = 0, sec = 0, worst = 0, prev = 0; uint32_t t = millis(); if (prev && t - prev > worst) worst = t - prev; prev = t; cnt++; if (t - sec >= 1000) { gLoopsPerSec = cnt; gWorstGapMs = worst; cnt = 0; worst = 0; sec = t; } }
  delay(asleep ? 10 : 3);
}
