// Bluetooth (HID-over-GATT) keyboard + media keys, so keys can send PC shortcuts and open apps.
// Typing assumes a US keyboard layout on the PC. Reports are queued and sent from loop() only (never from the BLE task).
#pragma once
#include <Arduino.h>
#include <NimBLEDevice.h>
#include <NimBLEHIDDevice.h>

namespace Hid {
// modifier bits (left side): 1 Ctrl, 2 Shift, 4 Alt, 8 Win
const uint8_t kCtrl = 1, kShift = 2, kAlt = 4, kGui = 8;
const uint8_t kKeyEnter = 0x28;
// media index (A_MEDIA param) -> HID consumer usage
inline uint16_t mediaUsage(int idx) {
  switch (idx) { case 1: return 0x00CD; case 2: return 0x00B5; case 3: return 0x00B6; case 4: return 0x00B7;
                 case 5: return 0x00E9; case 6: return 0x00EA; case 7: return 0x00E2; default: return 0; }
}
const char* const kMediaNames[8] = {"", "play/pause", "next track", "prev track", "stop", "volume up", "volume down", "mute"};

// US layout: ASCII -> (modifier, usage). Returns false for characters we cannot type.
inline bool asciiToKey(char ch, uint8_t* mod, uint8_t* key) {
  *mod = 0;
  if (ch >= 'a' && ch <= 'z') { *key = 0x04 + (ch - 'a'); return true; }
  if (ch >= 'A' && ch <= 'Z') { *mod = kShift; *key = 0x04 + (ch - 'A'); return true; }
  if (ch >= '1' && ch <= '9') { *key = 0x1E + (ch - '1'); return true; }
  if (ch == '0') { *key = 0x27; return true; }
  static const char shifted[] = ")!@#$%^&*(";          // shift+0..9
  for (int i = 0; i < 10; i++) if (ch == shifted[i]) { *mod = kShift; *key = i == 0 ? 0x27 : 0x1E + (i - 1); return true; }
  switch (ch) {
    case ' ': *key = 0x2C; return true;
    case '-': *key = 0x2D; return true;  case '_': *mod = kShift; *key = 0x2D; return true;
    case '=': *key = 0x2E; return true;  case '+': *mod = kShift; *key = 0x2E; return true;
    case '[': *key = 0x2F; return true;  case '{': *mod = kShift; *key = 0x2F; return true;
    case ']': *key = 0x30; return true;  case '}': *mod = kShift; *key = 0x30; return true;
    case '\\': *key = 0x31; return true; case '|': *mod = kShift; *key = 0x31; return true;
    case ';': *key = 0x33; return true;  case ':': *mod = kShift; *key = 0x33; return true;
    case '\'': *key = 0x34; return true; case '"': *mod = kShift; *key = 0x34; return true;
    case '`': *key = 0x35; return true;  case '~': *mod = kShift; *key = 0x35; return true;
    case ',': *key = 0x36; return true;  case '<': *mod = kShift; *key = 0x36; return true;
    case '.': *key = 0x37; return true;  case '>': *mod = kShift; *key = 0x37; return true;
    case '/': *key = 0x38; return true;  case '?': *mod = kShift; *key = 0x38; return true;
  }
  return false;
}

static const uint8_t reportMap[] = {
  0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x85, 0x01,                 // keyboard, report id 1
  0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,   // modifiers
  0x95, 0x01, 0x75, 0x08, 0x81, 0x01,                             // reserved
  0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x73, 0x05, 0x07, 0x19, 0x00, 0x29, 0x73, 0x81, 0x00, // 6 keys
  0xC0,
  0x05, 0x0C, 0x09, 0x01, 0xA1, 0x01, 0x85, 0x02,                 // consumer control, report id 2
  0x15, 0x00, 0x26, 0xFF, 0x03, 0x19, 0x00, 0x2A, 0xFF, 0x03, 0x75, 0x10, 0x95, 0x01, 0x81, 0x00,
  0xC0,
  // remotwa vendor collection (usage page 0xFF42, usage 1): the settings/command channel for the PC app and the web app (WebHID).
  // Input report 3 = board to PC, output report 4 = PC to board, both kVendorReport bytes (fixed size, zero padded).
  0x06, 0x42, 0xFF, 0x09, 0x01, 0xA1, 0x01,
  0x85, 0x03, 0x09, 0x02, 0x15, 0x00, 0x26, 0xFF, 0x00, 0x75, 0x08, 0x95, 0x3F, 0x81, 0x02,
  0x85, 0x04, 0x09, 0x03, 0x15, 0x00, 0x26, 0xFF, 0x00, 0x75, 0x08, 0x95, 0x3F, 0x91, 0x02,
  0xC0 };
const size_t kVendorReport = 63;                       // must match the Report Count (0x3F) above

static NimBLECharacteristic *kbIn = nullptr, *ccIn = nullptr, *vIn = nullptr, *vOut = nullptr;
static volatile uint8_t subs = 0;                     // bit0 keyboard report subscribed, bit1 consumer, bit2 vendor (set by BLE task)
inline bool ready() { return (subs & 1) != 0; }
inline bool mediaReady() { return (subs & 2) != 0; }
static volatile bool linkUp = false;                  // a central is connected (set by the server callbacks)
// The PC channel is used whenever a link is up: a bonded host can keep its notification setting from an earlier connection without telling us again.
inline bool vendorReady() { return (subs & 4) != 0 || linkUp; }

class SubCb : public NimBLECharacteristicCallbacks {
  void onSubscribe(NimBLECharacteristic* c, NimBLEConnInfo&, uint16_t v) override {
    uint8_t bit = (c == kbIn) ? 1 : (c == ccIn) ? 2 : 4;
    if (v) subs |= bit; else subs &= ~bit;
    Serial.printf("HID: %s report %s (value %u)\n", bit == 1 ? "keyboard" : bit == 2 ? "media" : "vendor", v ? "subscribed" : "unsubscribed", v);
  }
};

// ---- report queue (loop only) ----
struct Step { bool consumer; uint8_t mod; uint8_t key; uint16_t usage; uint16_t afterMs; };
const int kQ = 160;
static Step q[kQ]; static int qh = 0, qt = 0; static uint32_t nextAt = 0;
inline int pending() { return (qt - qh + kQ) % kQ; }
inline bool push(const Step& s) { int n = (qt + 1) % kQ; if (n == qh) return false; q[qt] = s; qt = n; return true; }
inline bool tap(uint8_t mod, uint8_t key, uint16_t gapMs = 25) { return pending() + 2 < kQ && push({false, mod, key, 0, 15}) && push({false, 0, 0, 0, gapMs}); }
inline bool media(int idx) { uint16_t u = mediaUsage(idx); return u && pending() + 2 < kQ && push({true, 0, 0, u, 15}) && push({true, 0, 0, 0, 25}); }
inline bool text(const char* s, size_t n) {
  if (pending() + (int)n * 2 + 1 >= kQ) return false;
  for (size_t i = 0; i < n; i++) { uint8_t m, k; if (asciiToKey(s[i], &m, &k)) tap(m, k, 12); }
  return true;
}
inline void wait(uint16_t ms) { push({false, 0, 0, 0, ms}); }          // pure delay (key 0, no mod = release report)

inline void pump() {
  if (qh == qt || (int32_t)(millis() - nextAt) < 0) return;
  Step s = q[qh]; qh = (qh + 1) % kQ;
  if (s.consumer) { if (ccIn) { uint8_t r[2] = {(uint8_t)(s.usage & 0xFF), (uint8_t)(s.usage >> 8)}; ccIn->setValue(r, 2); ccIn->notify(); } }
  else if (kbIn) { uint8_t r[8] = {s.mod, 0, s.key, 0, 0, 0, 0, 0}; kbIn->setValue(r, 8); kbIn->notify(); }
  nextAt = millis() + s.afterMs;
}
inline void clear() { qh = qt = 0; }

inline void begin(NimBLEServer* srv) {
  NimBLEHIDDevice* hid = new NimBLEHIDDevice(srv);
  hid->setManufacturer("remotwa");
  hid->getDeviceInfoService()->createCharacteristic((uint16_t)0x2A24, NIMBLE_PROPERTY::READ)->setValue("remotwa");     // model number: gives Windows/Chrome a product name
  hid->setPnp(0x02, 0x303A, 0x8001, 0x0100);
  hid->setHidInfo(0x00, 0x01);
  hid->setReportMap((uint8_t*)reportMap, sizeof reportMap);
  kbIn = hid->getInputReport(1); ccIn = hid->getInputReport(2);
  kbIn->setCallbacks(new SubCb()); ccIn->setCallbacks(new SubCb());
  vIn = hid->getInputReport(3); vOut = hid->getOutputReport(4);
  vIn->setCallbacks(new SubCb());
}
}  // namespace Hid
