// Bluetooth link (NimBLE-Arduino): the HID keyboard service plus the vendor HID report pair used for settings and live events. Protocol: docs/ble-protocol.md.
// Thread rules: NimBLE callbacks run in the BLE task. They only fill small buffers/flags under a spinlock;
// the main loop() does all real work (decode, apply, save, notify), so engine state is never touched from two tasks.
#pragma once
#include <Arduino.h>
#include <NimBLEDevice.h>
#include "config_codec.h"
#include "hid_kbd.h"


enum CmdOp : uint8_t { CMD_SAVE = 1, CMD_RESET_DEFAULTS = 2, CMD_RELOAD = 3, CMD_VERSION = 4,
                       CMD_DISPLAY_SAVE = 5, CMD_DISPLAY_RESET = 6, CMD_DISPLAY_RELOAD = 7, CMD_CAPTURE = 8,
                       CMD_ANIM_SETTINGS = 9, CMD_ANIM_BEGIN = 10, CMD_ANIM_END = 11, CMD_ANIM_DELETE = 12,
                       CMD_SET_TIME = 13, CMD_PREVIEW_WIDGET = 14, CMD_SET_NAME = 15,
                       CMD_FW_BEGIN = 16, CMD_FW_END = 17, CMD_FW_ABORT = 18 };
enum EvType : uint8_t { EV_KEY_DOWN = 1, EV_KEY_UP = 2, EV_KEY_HOLD = 3, EV_KNOB = 4, EV_KNOB_PUSH = 5, EV_IR_SENT = 6,
                        EV_CONFIG_RESULT = 0x10, EV_CMD_ACK = 0x11, EV_VERSION = 0x12, EV_DISPLAY_RESULT = 0x13, EV_CAPTURE = 0x14 };

// Vendor HID frames (board to PC, input report 3): [type][length][payload...] zero padded to Hid::kVendorReport bytes.
// PC to board (output report 4): [channel][length][payload...]. 1 config chunk, 2 command ([op][args...]), 3 display chunk,
// 4 upload chunk (animation / firmware: [seq u16 LE][data]), 5 read request ([what]), 6 data from the PC ([type][...]: 1 PC stats, 2 YouTube).
// Board to PC types: 1 event, 2 event fragment ([idx][total][bytes of the event]), 3 state, 4 read reply ([what][idx][total][data]).
enum VendorOut : uint8_t { VO_CONFIG = 1, VO_COMMAND = 2, VO_DISPLAY = 3, VO_UPLOAD = 4, VO_READ = 5, VO_DATA = 6 };
enum VendorIn : uint8_t { VI_EVENT = 1, VI_FRAG = 2, VI_STATE = 3, VI_READ = 4 };
enum ReadWhat : uint8_t { RD_CONFIG = 1, RD_SCENE = 2, RD_ANIM = 3, RD_STATE = 4 };

namespace Ble {
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static volatile bool connected = false;
static volatile int links = 0;
static volatile uint16_t peerHandle = BLE_HS_CONN_HANDLE_NONE;   // latest link; vendor frames go to it directly (see pumpVendor)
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
  // WebHID shares the keyboard's single BLE link, so stop advertising while connected to save radio power.
  void onConnect(NimBLEServer*, NimBLEConnInfo& ci) override { Serial.printf("BLE: connect (links now %d)\n", (int)links + 1); links++; peerHandle = ci.getConnHandle(); connected = true; Hid::linkUp = true; }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override {
    if (links > 0) links--;
    Serial.printf("BLE: disconnect (links now %d)\n", (int)links);
    connected = links > 0;
    if (!connected) { Hid::subs = 0; Hid::linkUp = false; peerHandle = BLE_HS_CONN_HANDLE_NONE; }
    pairUntil = 0;
    if (links == 0) NimBLEDevice::startAdvertising();
  }
  void onMTUChange(uint16_t m, NimBLEConnInfo&) override { mtu = m; Serial.printf("BLE: MTU %u\n", (unsigned)m); }
  // The peer (Windows) asks for the passkey: make a fresh random one and put it on the OLED (the main loop draws it).
  uint32_t onPassKeyDisplay() override { uint32_t c = esp_random() % 1000000UL; pairCode = c; pairUntil = millis() + 60000UL; Serial.println("BLE: pairing code shown on the screen"); return c; }
  void onAuthenticationComplete(NimBLEConnInfo& ci) override {
    pairUntil = 0;
    Serial.printf("BLE: pairing %s (encrypted %d, authenticated %d, bonded %d)\n", ci.isEncrypted() ? "ok" : "FAILED", (int)ci.isEncrypted(), (int)ci.isAuthenticated(), (int)ci.isBonded());
    if (ci.isEncrypted()) {
      if (NimBLEServer* srv = NimBLEDevice::getServer()) srv->updateConnParams(ci.getConnHandle(), 12, 24, 6, 400);
    }
  }
};

inline void configChunk(const uint8_t* d, size_t n) {
  // chunk: [index u8][total u8][payload...]; index 0 restarts assembly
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

inline void displayChunk(const uint8_t* d, size_t n) {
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

inline void animChunk(const uint8_t* d, size_t n) {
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

// ---- vendor HID channel ----
// Incoming (BLE task): the output report is parsed here and routed into the same queues the GATT characteristics use.
// Copies of what the GATT characteristics hold (read requests are answered from these by the main loop).
static uint8_t cfgCopy[kConfigMaxBytes]; static size_t cfgCopyLen = 0;
static uint8_t sceneCopy[kDispMax]; static size_t sceneCopyLen = 0;
static uint8_t animCopy[11]; static uint8_t stateCopy[16]; static size_t stateCopyLen = 0;
static volatile uint8_t readReq = 0;
// Numbers from the PC (channel 6: PC stats, YouTube): the BLE task parks the newest frame here, the main loop applies it.
static uint8_t dataBuf[64]; static volatile size_t dataLen = 0; static volatile bool dataReady = false;
inline void dataFrame(const uint8_t* p, size_t n) { if (n == 0 || n > sizeof dataBuf) return; portENTER_CRITICAL(&mux); if (!dataReady) { memcpy(dataBuf, p, n); dataLen = n; dataReady = true; } portEXIT_CRITICAL(&mux); }
/** Main loop: copies out a waiting data frame. Returns its length, 0 when none. */
inline size_t takeData(uint8_t* out) { size_t n = 0; portENTER_CRITICAL(&mux); if (dataReady) { n = dataLen; memcpy(out, dataBuf, n); dataReady = false; } portEXIT_CRITICAL(&mux); return n; }                       // set by the BLE task, taken by the main loop

class VendorCb : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    NimBLEAttValue v = c->getValue(); const uint8_t* d = v.data(); size_t n = v.length();
    if (n < 2) return;
    size_t len = d[1]; if (len > n - 2) len = n - 2;
    const uint8_t* p = d + 2;
    switch (d[0]) {
      case VO_CONFIG:  configChunk(p, len); break;
      case VO_COMMAND: if (!pushCommand(p, len)) Serial.println("HID vendor: command queue full"); break;
      case VO_DISPLAY: displayChunk(p, len); break;
      case VO_UPLOAD:  animChunk(p, len); break;
      case VO_READ:    if (len >= 1) readReq = p[0]; break;
      case VO_DATA:    dataFrame(p, len); break;
      default: Serial.printf("HID vendor: unknown channel %u\n", d[0]);
    }
  }
};
// Outgoing (main loop only): frames are queued and sent one at a time, spaced, because notifications sent back to back can be lost.
const int kVQ = 64;
static uint8_t vq[kVQ][Hid::kVendorReport]; static int vqHead = 0, vqTail = 0; static uint32_t vNextAt = 0;
inline void vendorQueue(uint8_t type, const uint8_t* b, size_t n) {
  if (!Hid::vendorReady()) return;
  if (n > Hid::kVendorReport - 2) { Serial.printf("HID vendor: frame of %u bytes is too long, dropped\n", (unsigned)n); return; }
  int next = (vqHead + 1) % kVQ; if (next == vqTail) { Serial.println("HID vendor: send queue full, dropped"); return; }
  uint8_t* f = vq[vqHead]; memset(f, 0, Hid::kVendorReport); f[0] = type; f[1] = (uint8_t)n; memcpy(f + 2, b, n); vqHead = next;
}
inline int vendorFree() { return kVQ - 1 - ((vqHead - vqTail + kVQ) % kVQ); }
// Events longer than one report are split: [idx][total][part of the event]; the PC puts them back together.
inline void vendorEvent(const uint8_t* b, size_t n) {
  const size_t maxP = Hid::kVendorReport - 2;
  if (n <= maxP) { vendorQueue(VI_EVENT, b, n); return; }
  const size_t part = maxP - 2, total = (n + part - 1) / part;
  if (!Hid::vendorReady() || (size_t)vendorFree() < total) { if (Hid::vendorReady()) Serial.println("HID vendor: no room for a long event, dropped"); return; }
  for (size_t i = 0; i < total; i++) { uint8_t f[Hid::kVendorReport]; size_t l = n - i * part < part ? n - i * part : part; f[0] = (uint8_t)i; f[1] = (uint8_t)total; memcpy(f + 2, b + i * part, l); vendorQueue(VI_FRAG, f, l + 2); }
}
// Read requests: the reply is streamed as frames [what][idx][total][data], a few at a time so the queue never overflows.
static struct { bool active; uint8_t what; size_t off, total; } rj = {false, 0, 0, 0};
inline const uint8_t* readSource(uint8_t what, size_t* n) {
  switch (what) {
    case RD_CONFIG: *n = cfgCopyLen; return cfgCopy;
    case RD_SCENE:  *n = sceneCopyLen; return sceneCopy;
    case RD_ANIM:   *n = sizeof animCopy; return animCopy;
    case RD_STATE:  *n = stateCopyLen; return stateCopy;
  }
  *n = 0; return nullptr;
}
inline void feedReadJob() {
  uint8_t req = readReq; if (req) { readReq = 0; rj.active = true; rj.what = req; rj.off = 0; size_t n; readSource(req, &n); const size_t part = Hid::kVendorReport - 5; rj.total = n ? (n + part - 1) / part : 1; if (rj.total > 255) rj.active = false; }
  if (!rj.active) return;
  if (!Hid::vendorReady()) { rj.active = false; return; }
  while (rj.active && vendorFree() > kVQ - 4) {
    size_t n; const uint8_t* src = readSource(rj.what, &n); const size_t part = Hid::kVendorReport - 5;
    size_t idx = rj.off / part, l = n > rj.off ? (n - rj.off < part ? n - rj.off : part) : 0;
    uint8_t f[Hid::kVendorReport]; f[0] = rj.what; f[1] = (uint8_t)idx; f[2] = (uint8_t)rj.total; if (l) memcpy(f + 3, src + rj.off, l);
    vendorQueue(VI_READ, f, l + 3); rj.off += part; if (idx + 1 >= rj.total) rj.active = false;
  }
}
inline void pumpVendor() {
  feedReadJob();
  if (vqHead == vqTail || (int32_t)(millis() - vNextAt) < 0) return;
  if (!Hid::vendorReady() || !Hid::vIn) { vqHead = vqTail = 0; return; }
  // Windows does not always re-enable the vendor report's notifications after the board was switched off and on (the keyboard and media
  // reports come back, this one does not). Notify the connected peer directly, which does not depend on that subscription.
  if (peerHandle != BLE_HS_CONN_HANDLE_NONE) Hid::vIn->notify(vq[vqTail], Hid::kVendorReport, peerHandle);
  else { Hid::vIn->setValue(vq[vqTail], Hid::kVendorReport); Hid::vIn->notify(); }
  vqTail = (vqTail + 1) % kVQ; vNextAt = millis() + 12;
}

inline void begin(const uint8_t* cfgBytes, size_t cfgLen, const uint8_t* sceneBytes, size_t sceneLen, const uint8_t* animInfo, const char* devName) {
  NimBLEDevice::init(devName);
  NimBLEDevice::setPower(3);                                            // +3 dBm: plenty for desk range, cuts peak TX current
  NimBLEDevice::setMTU(247);
  NimBLEDevice::setSecurityAuth(true, kRequirePairing, true);            // bonding, secure connections; MITM = passkey shown on the OLED
  NimBLEDevice::setSecurityIOCap(kRequirePairing ? BLE_HS_IO_DISPLAY_ONLY : BLE_HS_IO_NO_INPUT_OUTPUT);
  NimBLEServer* srv = NimBLEDevice::createServer();
  srv->setCallbacks(new ServerCb());
  memcpy(animCopy, animInfo, 11);
  if (sceneLen <= sizeof sceneCopy) { memcpy(sceneCopy, sceneBytes, sceneLen); sceneCopyLen = sceneLen; }
  if (cfgLen <= sizeof cfgCopy) { memcpy(cfgCopy, cfgBytes, cfgLen); cfgCopyLen = cfgLen; }
  Hid::begin(srv);                                            // Bluetooth keyboard (HID service 0x1812) + vendor collection
  Hid::vOut->setCallbacks(new VendorCb());
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  // Main packet (31 bytes max): flags 3 + HID service 4 + name (2 + up to 20 chars). The keyboard appearance and the complete name go in the scan response.
  NimBLEAdvertisementData ad, sr;
  ad.setFlags(0x06);
  ad.setCompleteServices16({NimBLEUUID((uint16_t)0x1812)});
  std::string nm(devName);
  ad.setName(nm.substr(0, 20), nm.size() <= 20);
  sr.setAppearance(0x03C1);
  sr.setName(devName);
  bool okAd = adv->setAdvertisementData(ad), okSr = adv->setScanResponseData(sr);
  adv->setMinInterval(160); adv->setMaxInterval(320);                    // 100-200 ms advertising interval saves radio power while idle
  Serial.printf("BLE: advertising data %s, scan response %s\n", okAd ? "ok" : "REJECTED", okSr ? "ok" : "REJECTED");
  adv->start();
}
// Called from loop(): the stack stops advertising while a link is being set up, and a restart from inside the connect callback can be refused.
// Only advertise when disconnected (WebHID uses the single PC link).
inline void keepAdvertising() {
  static uint32_t last = 0;
  if (millis() - last < 1000) return;
  last = millis();
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  if (!adv->isAdvertising() && links == 0) { bool ok = adv->start(); Serial.printf("BLE: advertising had stopped, restarted: %s\n", ok ? "ok" : "FAILED"); }
}
inline void stopForSleep() {
  NimBLEDevice::getAdvertising()->stop();
  if (NimBLEServer* srv = NimBLEDevice::getServer()) {
    if (peerHandle != BLE_HS_CONN_HANDLE_NONE) srv->disconnect(peerHandle);
  }
  delay(40);
}
inline void setConfigValue(const uint8_t* b, size_t n) { if (n <= sizeof cfgCopy) { memcpy(cfgCopy, b, n); cfgCopyLen = n; } }
inline void setAnimInfo(const uint8_t* b) { memcpy(animCopy, b, 11); }
inline void setSceneValue(const uint8_t* b, size_t n) { if (n <= sizeof sceneCopy) { memcpy(sceneCopy, b, n); sceneCopyLen = n; } }
inline void event(const uint8_t* b, size_t n) { vendorEvent(b, n); }
inline void event2(uint8_t t, uint8_t a) { uint8_t b[2] = {t, a}; event(b, 2); }
// The PC channel gets a state frame only when something other than the battery millivolts (bytes 7-8, which jitter) changed, or every 5 s.
inline void vendorState(const uint8_t* b, size_t n) {
  static uint8_t last[16]; static size_t lastN = 0; static uint32_t lastAt = 0;
  bool changed = n != lastN || n > sizeof last;
  for (size_t i = 0; !changed && i < n; i++) if (i != 7 && i != 8 && b[i] != last[i]) changed = true;
  if (!changed && millis() - lastAt < 5000) return;
  if (n <= sizeof last) { memcpy(last, b, n); lastN = n; } lastAt = millis();
  vendorQueue(VI_STATE, b, n);
}
inline void setState(const uint8_t* b, size_t n, bool notify) { if (n <= sizeof stateCopy) { memcpy(stateCopy, b, n); stateCopyLen = n; } if (notify) vendorState(b, n); }
}  // namespace Ble
