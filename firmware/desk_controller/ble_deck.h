// BLE GATT service for configuration + live events (NimBLE-Arduino). Protocol: docs/ble-protocol.md.
// Thread rules: NimBLE callbacks run in the BLE task. They only fill small buffers/flags under a spinlock;
// the main loop() does all real work (decode, apply, save, notify), so engine state is never touched from two tasks.
#pragma once
#include <Arduino.h>
#include <NimBLEDevice.h>
#include "config_codec.h"
#include "hid_kbd.h"

#define DECK_SERVICE_UUID "5d1a0001-7c3b-4e1f-9a2d-3b6f8c4e1a10"
#define DECK_CONFIG_UUID  "5d1a0002-7c3b-4e1f-9a2d-3b6f8c4e1a10"   // read (whole config) / write (chunked)
#define DECK_COMMAND_UUID "5d1a0003-7c3b-4e1f-9a2d-3b6f8c4e1a10"   // write: opcode byte
#define DECK_EVENTS_UUID  "5d1a0004-7c3b-4e1f-9a2d-3b6f8c4e1a10"   // notify
#define DECK_STATE_UUID   "5d1a0005-7c3b-4e1f-9a2d-3b6f8c4e1a10"   // read / notify
#define DECK_ANIM_UUID    "5d1a0007-7c3b-4e1f-9a2d-3b6f8c4e1a10"   // read: animation info (11 bytes) / write: upload chunks [seq u16 LE][data]
#define DECK_DISPLAY_UUID "5d1a0006-7c3b-4e1f-9a2d-3b6f8c4e1a10"   // read (current scene program) / write (chunked, same framing as config)

enum CmdOp : uint8_t { CMD_SAVE = 1, CMD_RESET_DEFAULTS = 2, CMD_RELOAD = 3, CMD_VERSION = 4,
                       CMD_DISPLAY_SAVE = 5, CMD_DISPLAY_RESET = 6, CMD_DISPLAY_RELOAD = 7, CMD_CAPTURE = 8,
                       CMD_ANIM_SETTINGS = 9, CMD_ANIM_BEGIN = 10, CMD_ANIM_END = 11, CMD_ANIM_DELETE = 12,
                       CMD_SET_TIME = 13, CMD_PREVIEW_WIDGET = 14, CMD_SET_NAME = 15,
                       CMD_FW_BEGIN = 16, CMD_FW_END = 17, CMD_FW_ABORT = 18 };
enum EvType : uint8_t { EV_KEY_DOWN = 1, EV_KEY_UP = 2, EV_KEY_HOLD = 3, EV_KNOB = 4, EV_KNOB_PUSH = 5, EV_IR_SENT = 6,
                        EV_CONFIG_RESULT = 0x10, EV_CMD_ACK = 0x11, EV_VERSION = 0x12, EV_DISPLAY_RESULT = 0x13, EV_CAPTURE = 0x14 };

namespace Ble {
static NimBLECharacteristic *cfgChr, *cmdChr, *evChr, *stChr, *dispChr, *animChr;
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static volatile bool connected = false;
static volatile int links = 0;
static uint16_t mtu = 23;

// Pairing lock: the settings channels need a link that was paired with a passkey (MITM). The board shows the 6-digit code on its OLED.
const bool kRequirePairing = true;
static volatile uint32_t pairCode = 0, pairUntil = 0;           // code being shown, millis() deadline (0 = none)
inline bool pairActive() { uint32_t u = pairUntil; return u != 0 && (int32_t)(millis() - u) < 0; }

/** Device name rules: 1-16 printable ASCII characters, no leading or trailing space. */
inline bool nameValid(const uint8_t* s, size_t n) {
  if (n < 1 || n > 16 || s[0] == ' ' || s[n - 1] == ' ') return false;
  for (size_t i = 0; i < n; i++) if (s[i] < 0x20 || s[i] > 0x7e) return false;
  return true;
}

// config write assembly (BLE task) -> pending (main loop)
static uint8_t asmBuf[kConfigMaxBytes]; static size_t asmLen = 0; static int asmNext = 0, asmTotal = 0;
static uint8_t pendBuf[kConfigMaxBytes]; static size_t pendLen = 0; static volatile bool pendReady = false;
static volatile int pendErr = -1;                 // error found while assembling chunks, reported by main loop
// Commands: a small queue, so two commands written back to back (the web app sends version + clock right after connecting) are not lost.
const int kCmdSlots = 8;
struct CmdSlot { uint8_t op; uint8_t len; uint8_t arg[24]; };
static CmdSlot cq[kCmdSlots]; static volatile int cqHead = 0, cqTail = 0;
uint8_t cmdArg[24]; uint8_t cmdArgLen = 0;            // arguments of the command last returned by takeCommand() (main loop only)
inline bool pushCommand(const uint8_t* d, size_t n) {     // d[0] = command, the rest = arguments; false when the queue is full
  if (n < 1) return false;
  portENTER_CRITICAL(&mux); int next = (cqHead + 1) % kCmdSlots; bool ok = next != cqTail;
  if (ok) { CmdSlot& s = cq[cqHead]; s.op = d[0]; size_t a = n - 1; if (a > sizeof s.arg) a = sizeof s.arg; s.len = (uint8_t)a; memcpy(s.arg, d + 1, a); cqHead = next; }
  portEXIT_CRITICAL(&mux); return ok;
}

// animation upload: chunks [seq u16 LE][data] are queued by the BLE task and written to flash by the main loop
const int kAnimSlots = 24; const size_t kAnimData = 244;
struct AnimSlot { uint16_t seq; uint16_t len; uint8_t d[kAnimData]; };
static AnimSlot aq[kAnimSlots]; static volatile int aqHead = 0, aqTail = 0; static volatile bool aqOverflow = false, aqBad = false;
inline bool takeAnimSlot(AnimSlot* out) {
  bool r = false; portENTER_CRITICAL(&mux);
  if (aqTail != aqHead) { *out = aq[aqTail]; aqTail = (aqTail + 1) % kAnimSlots; r = true; }
  portEXIT_CRITICAL(&mux); return r;
}
inline void clearAnimQueue() { portENTER_CRITICAL(&mux); aqHead = aqTail = 0; aqOverflow = aqBad = false; portEXIT_CRITICAL(&mux); }
inline bool takeAnimFault() { portENTER_CRITICAL(&mux); bool f = aqOverflow || aqBad; portEXIT_CRITICAL(&mux); return f; }

// display scene write assembly (same chunk framing as the config characteristic)
const size_t kDispMax = 2048;
static uint8_t dAsmBuf[kDispMax]; static size_t dAsmLen = 0; static int dAsmNext = 0, dAsmTotal = 0;
static uint8_t dPendBuf[kDispMax]; static size_t dPendLen = 0; static volatile bool dPendReady = false;
static volatile int dPendErr = -1;
inline bool takeDisplay(uint8_t* out, size_t* len) {
  bool r = false;
  portENTER_CRITICAL(&mux);
  if (dPendReady) { memcpy(out, dPendBuf, dPendLen); *len = dPendLen; dPendReady = false; r = true; }
  portEXIT_CRITICAL(&mux);
  return r;
}
inline int takeDisplayError() { portENTER_CRITICAL(&mux); int e = dPendErr; dPendErr = -1; portEXIT_CRITICAL(&mux); return e; }

inline bool takePending(uint8_t* out, size_t* len) {
  bool r = false;
  portENTER_CRITICAL(&mux);
  if (pendReady) { memcpy(out, pendBuf, pendLen); *len = pendLen; pendReady = false; r = true; }
  portEXIT_CRITICAL(&mux);
  return r;
}
inline int takeError() { portENTER_CRITICAL(&mux); int e = pendErr; pendErr = -1; portEXIT_CRITICAL(&mux); return e; }
inline uint8_t takeCommand() {                          // oldest queued command (0 = none); its arguments are left in cmdArg / cmdArgLen
  uint8_t c = 0; cmdArgLen = 0;
  portENTER_CRITICAL(&mux);
  if (cqTail != cqHead) { const CmdSlot& s = cq[cqTail]; c = s.op; cmdArgLen = s.len; memcpy(cmdArg, s.arg, sizeof cmdArg); cqTail = (cqTail + 1) % kCmdSlots; }
  portEXIT_CRITICAL(&mux); return c;
}

class ServerCb : public NimBLEServerCallbacks {
  // Windows (keyboard) and the web app can both be connected, so keep advertising while connected and count links.
  void onConnect(NimBLEServer*, NimBLEConnInfo&) override { Serial.printf("BLE: connect (links now %d)\n", (int)links + 1); links++; connected = true; NimBLEDevice::startAdvertising(); }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override {
    if (links > 0) links--;
    Serial.printf("BLE: disconnect (links now %d)\n", (int)links);
    connected = links > 0;
    if (!connected) Hid::subs = 0;
    pairUntil = 0;
    NimBLEDevice::startAdvertising();
  }
  void onMTUChange(uint16_t m, NimBLEConnInfo&) override { mtu = m; }
  // The peer (Windows) asks for the passkey: make a fresh random one and put it on the OLED (the main loop draws it).
  uint32_t onPassKeyDisplay() override { uint32_t c = esp_random() % 1000000UL; pairCode = c; pairUntil = millis() + 60000UL; Serial.println("BLE: pairing code shown on the screen"); return c; }
  void onAuthenticationComplete(NimBLEConnInfo& ci) override { pairUntil = 0; Serial.printf("BLE: pairing %s (encrypted %d, authenticated %d, bonded %d)\n", ci.isEncrypted() ? "ok" : "FAILED", (int)ci.isEncrypted(), (int)ci.isAuthenticated(), (int)ci.isBonded()); }
};

class ConfigCb : public NimBLECharacteristicCallbacks {
  // chunk: [index u8][total u8][payload...]; index 0 restarts assembly
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    NimBLEAttValue v = c->getValue();
    const uint8_t* d = v.data(); size_t n = v.length();
    if (n < 3) { portENTER_CRITICAL(&mux); pendErr = CODEC_LENGTH; portEXIT_CRITICAL(&mux); return; }
    int idx = d[0], total = d[1];
    if (idx == 0) { asmLen = 0; asmNext = 0; asmTotal = total; }
    if (idx != asmNext || total != asmTotal || total == 0) { asmNext = 0; portENTER_CRITICAL(&mux); pendErr = CODEC_SEQUENCE; portEXIT_CRITICAL(&mux); return; }
    if (asmLen + (n - 2) > kConfigMaxBytes) { asmNext = 0; portENTER_CRITICAL(&mux); pendErr = CODEC_TOO_LONG; portEXIT_CRITICAL(&mux); return; }
    memcpy(asmBuf + asmLen, d + 2, n - 2); asmLen += n - 2; asmNext++;
    if (asmNext == asmTotal) {
      portENTER_CRITICAL(&mux);
      memcpy(pendBuf, asmBuf, asmLen); pendLen = asmLen; pendReady = true;
      portEXIT_CRITICAL(&mux);
      asmNext = 0;
    }
  }
};

class DisplayCb : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    NimBLEAttValue v = c->getValue();
    const uint8_t* d = v.data(); size_t n = v.length();
    if (n < 3) { portENTER_CRITICAL(&mux); dPendErr = CODEC_LENGTH; portEXIT_CRITICAL(&mux); return; }
    int idx = d[0], total = d[1];
    if (idx == 0) { dAsmLen = 0; dAsmNext = 0; dAsmTotal = total; }
    if (idx != dAsmNext || total != dAsmTotal || total == 0) { dAsmNext = 0; portENTER_CRITICAL(&mux); dPendErr = CODEC_SEQUENCE; portEXIT_CRITICAL(&mux); return; }
    if (dAsmLen + (n - 2) > kDispMax) { dAsmNext = 0; portENTER_CRITICAL(&mux); dPendErr = CODEC_TOO_LONG; portEXIT_CRITICAL(&mux); return; }
    memcpy(dAsmBuf + dAsmLen, d + 2, n - 2); dAsmLen += n - 2; dAsmNext++;
    if (dAsmNext == dAsmTotal) {
      portENTER_CRITICAL(&mux);
      memcpy(dPendBuf, dAsmBuf, dAsmLen); dPendLen = dAsmLen; dPendReady = true;
      portEXIT_CRITICAL(&mux);
      dAsmNext = 0;
    }
  }
};

class AnimCb : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    NimBLEAttValue v = c->getValue(); const uint8_t* d = v.data(); size_t n = v.length();
    // Flow control: the write is only acknowledged after this returns, so waiting here (bounded) lets the main loop drain the queue to flash.
    for (int w = 0; w < 500; w++) { portENTER_CRITICAL(&mux); bool full = ((aqHead + 1) % kAnimSlots) == aqTail; portEXIT_CRITICAL(&mux); if (!full) break; vTaskDelay(1); }
    portENTER_CRITICAL(&mux);
    if (n < 3 || n > 2 + kAnimData) aqBad = true;
    else {
      int next = (aqHead + 1) % kAnimSlots;
      if (next == aqTail) aqOverflow = true;
      else { aq[aqHead].seq = (uint16_t)(d[0] | (d[1] << 8)); aq[aqHead].len = (uint16_t)(n - 2); memcpy(aq[aqHead].d, d + 2, n - 2); aqHead = next; }
    }
    portEXIT_CRITICAL(&mux);
  }
};

class CmdCb : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    NimBLEAttValue v = c->getValue();
    if (v.length() >= 1) pushCommand(v.data(), v.length());
  }
};

inline void begin(const uint8_t* cfgBytes, size_t cfgLen, const uint8_t* sceneBytes, size_t sceneLen, const uint8_t* animInfo, const char* devName) {
  NimBLEDevice::init(devName);
  NimBLEDevice::setMTU(247);
  NimBLEDevice::setSecurityAuth(true, kRequirePairing, true);            // bonding, secure connections; MITM = passkey shown on the OLED
  NimBLEDevice::setSecurityIOCap(kRequirePairing ? BLE_HS_IO_DISPLAY_ONLY : BLE_HS_IO_NO_INPUT_OUTPUT);
  const uint16_t RA = kRequirePairing ? NIMBLE_PROPERTY::READ_AUTHEN : 0, WA = kRequirePairing ? NIMBLE_PROPERTY::WRITE_AUTHEN : 0;
  NimBLEServer* srv = NimBLEDevice::createServer();
  srv->setCallbacks(new ServerCb());
  NimBLEService* svc = srv->createService(DECK_SERVICE_UUID);
  cfgChr = svc->createCharacteristic(DECK_CONFIG_UUID,  NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE | RA | WA, 512);
  cmdChr = svc->createCharacteristic(DECK_COMMAND_UUID, NIMBLE_PROPERTY::WRITE | WA);
  evChr  = svc->createCharacteristic(DECK_EVENTS_UUID,  NIMBLE_PROPERTY::NOTIFY);
  stChr  = svc->createCharacteristic(DECK_STATE_UUID,   NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY | RA);
  dispChr = svc->createCharacteristic(DECK_DISPLAY_UUID, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE | RA | WA, 2048);
  dispChr->setCallbacks(new DisplayCb());
  dispChr->setValue(sceneBytes, sceneLen);
  animChr = svc->createCharacteristic(DECK_ANIM_UUID, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE | RA | WA, 256);
  animChr->setCallbacks(new AnimCb());
  animChr->setValue(animInfo, 11);
  cfgChr->setCallbacks(new ConfigCb());
  cmdChr->setCallbacks(new CmdCb());
  cfgChr->setValue(cfgBytes, cfgLen);
  svc->start();
  Hid::begin(srv);                                            // Bluetooth keyboard (HID service 0x1812)
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  // Main packet (31 bytes max): flags 3 + keyboard appearance 4 + remotwa service id 18 (Chrome's device chooser filters on it,
  // so it MUST be here) + short name "Desk" 6 = 31. The complete name and the HID service go in the scan response.
  NimBLEAdvertisementData ad, sr;
  ad.setFlags(0x06);
  ad.setAppearance(0x03C1);
  ad.setCompleteServices(NimBLEUUID(DECK_SERVICE_UUID));
  ad.setName("Desk", false);
  sr.setName(devName);
  sr.setCompleteServices16({NimBLEUUID((uint16_t)0x1812)});
  bool okAd = adv->setAdvertisementData(ad), okSr = adv->setScanResponseData(sr);
  Serial.printf("BLE: advertising data %s, scan response %s\n", okAd ? "ok" : "REJECTED", okSr ? "ok" : "REJECTED");
  adv->start();
}
// Called from loop(): the stack stops advertising while a link is being set up, and a restart from inside the connect callback can be refused.
// Keep advertising whenever there is room for another link, so the web app can always find the board even while Windows holds the keyboard link.
inline void keepAdvertising() {
  static uint32_t last = 0;
  if (millis() - last < 1000) return;
  last = millis();
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  if (!adv->isAdvertising() && links < 2) { bool ok = adv->start(); Serial.printf("BLE: advertising had stopped, restarted: %s (links %d)\n", ok ? "ok" : "FAILED", (int)links); }
}
inline void setConfigValue(const uint8_t* b, size_t n) { cfgChr->setValue(b, n); }
inline void setAnimInfo(const uint8_t* b) { animChr->setValue(b, 11); }
inline void setSceneValue(const uint8_t* b, size_t n) { dispChr->setValue(b, n); }
inline void event(const uint8_t* b, size_t n) { if (connected) { evChr->setValue(b, n); evChr->notify(); } }
inline void event2(uint8_t t, uint8_t a) { uint8_t b[2] = {t, a}; event(b, 2); }
inline void setState(const uint8_t* b, size_t n, bool notify) { stChr->setValue(b, n); if (notify && connected) stChr->notify(); }
}  // namespace Ble
