// Binary encoding of Config for storage (NVS) and BLE transfer. Little-endian, explicit field order (not a struct dump),
// versioned and CRC-protected. Format spec: docs/ble-protocol.md. No Arduino dependencies.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include "config.h"

const uint8_t kFormatVersion = 6;           // 2 added 4 text slots, 3 has 8, 4 adds contrast + rotate, 5 adds the knob override, 6 adds widgets; formats 1-5 are still accepted
const size_t kConfigBytesV1 = 2 + 2 + 2 + 3 + 2 + kNumKeys * 6 + kNumMacros * (1 + kMaxMacroSteps * 3) + 3 * 5 + 2;   // = 134
const size_t kConfigBytesV2 = kConfigBytesV1 + 4 * (1 + kTextMax);                                              // = 234
const size_t kConfigBytesV3 = kConfigBytesV1 + kNumTexts * (1 + kTextMax);                                      // = 334
const size_t kConfigBytesV4 = kConfigBytesV3 + 2;                                                               // = 336
const size_t kConfigBytesV5 = kConfigBytesV4 + 1 + 3 * 3;                                                       // = 346
const size_t kConfigBytes = kConfigBytesV5 + 3 + 2 + 5 * 2;                                                     // = 361
const size_t kConfigMaxBytes = 512;

enum CodecError : uint8_t { CODEC_OK = 0, CODEC_CRC = 1, CODEC_SEQUENCE = 2, CODEC_TOO_LONG = 3, CODEC_INVALID = 4, CODEC_FORMAT = 5, CODEC_LENGTH = 6 };

inline uint16_t crc16(const uint8_t* d, size_t n) {          // CRC-16/CCITT-FALSE
  uint16_t c = 0xFFFF;
  for (size_t i = 0; i < n; i++) { c ^= (uint16_t)d[i] << 8; for (int b = 0; b < 8; b++) c = (c & 0x8000) ? (c << 1) ^ 0x1021 : (c << 1); }
  return c;
}

struct Writer { uint8_t* p; size_t n = 0;
  void u8(uint8_t v) { p[n++] = v; }
  void u16(uint16_t v) { p[n++] = v & 0xFF; p[n++] = v >> 8; }
  void act(const Action& a) { u8(a.type); u16((uint16_t)a.param); } };
struct Reader { const uint8_t* p; size_t n = 0;
  uint8_t u8() { return p[n++]; }
  uint16_t u16() { uint16_t v = p[n] | (p[n + 1] << 8); n += 2; return v; }
  Action act() { Action a; a.type = (ActionType)u8(); a.param = (int16_t)u16(); return a; } };

inline size_t encodeConfig(const Config& c, uint8_t* out) {
  Writer w{out};
  w.u8(kFormatVersion); w.u8(c.version);
  w.u16(c.holdMs); w.u16(c.swingMs);
  w.u8(c.acDefaultTemp); w.u8(c.acMinTemp); w.u8(c.acMaxTemp);
  w.u16(c.sleepSec);
  for (int i = 0; i < kNumKeys; i++) { w.act(c.keys[i].press); w.act(c.keys[i].hold); }
  for (int m = 0; m < kNumMacros; m++) { w.u8(c.macros[m].n); for (int s = 0; s < kMaxMacroSteps; s++) w.act(c.macros[m].steps[s]); }
  for (int k = 0; k < 3; k++) { w.u8(c.knob[k].turn); w.u8((uint8_t)c.knob[k].step); w.act(c.knob[k].push); }
  for (int t = 0; t < kNumTexts; t++) { w.u8(c.texts[t].len); for (int i = 0; i < kTextMax; i++) w.u8((uint8_t)c.texts[t].s[i]); }
  w.u8(c.contrast); w.u8(c.rotate180);
  w.u8(c.knobMode); w.act(c.knobCw); w.act(c.knobCcw); w.act(c.knobPush);
  for (int i = 0; i < 3; i++) w.u8(c.widget[i]);
  w.u8(c.clock24); w.u8(c.clockSeconds);
  for (int i = 0; i < 5; i++) w.u16(c.prayer[i]);
  w.u16(crc16(out, w.n));
  return w.n;
}

// Parameter ranges per action type; also rejects unknown action types.
inline bool actionValid(const Action& a) {
  switch (a.type) {
    case A_NONE: case A_FAN_POWER: case A_FAN_BOOST: case A_FAN_OFF_IF_ON: case A_AC_TOGGLE: case A_AC_OFF:
    case A_AC_SWING_PULSE: case A_LIGHT_POWER: case A_LIGHT_CT: return true;
    case A_FAN_SPEED: return a.param >= 1 && a.param <= 5;
    case A_AC_ON:     return a.param == 0 || a.param == 1;
    case A_MACRO:     return a.param >= 0 && a.param < kNumMacros;
    case A_KEY_COMBO: { int key = a.param & 0xFF, mod = (a.param >> 8) & 0xFF; return key >= 0x04 && key <= 0x73 && mod <= 0x0F; }
    case A_MEDIA:     return a.param >= 1 && a.param <= 7;
    case A_OPEN_APP: case A_TYPE_TEXT: case A_TYPE_SECRET: return a.param >= 0 && a.param < kNumTexts;
    case A_SHOW_WIDGET: { int id = a.param & 0xFF, sec = (a.param >> 8) & 0xFF; return a.param >= 0 && id >= 1 && id <= 8 && sec <= 60; }
    case A_CYCLE_WIDGETS: return a.param >= 0 && a.param <= 60;
    case A_COUNTDOWN: return a.param >= 0 && a.param <= 180;
    case A_FAN_TOGGLE: return a.param >= 1 && a.param <= 5;
    case A_SET_TARGET: return a.param >= 0 && a.param <= 3;
    case A_PLAY_ANIMATION: return a.param >= 0 && a.param <= 60;
    case A_SHOW_MESSAGE: { int slot = a.param & 0xFF, sec = (a.param >> 8) & 0xFF; return slot < kNumTexts && sec >= 1 && sec <= 30; }
    default: return false;
  }
}

inline CodecError validateConfig(const Config& c) {
  if (c.holdMs < 200 || c.holdMs > 5000) return CODEC_INVALID;
  if (c.swingMs > 60000) return CODEC_INVALID;
  if (c.acMinTemp < 16 || c.acMaxTemp > 30 || c.acMinTemp > c.acMaxTemp) return CODEC_INVALID;
  if (c.acDefaultTemp < c.acMinTemp || c.acDefaultTemp > c.acMaxTemp) return CODEC_INVALID;
  if (c.sleepSec > 3600) return CODEC_INVALID;
  if (c.rotate180 > 1) return CODEC_INVALID;
  for (int i = 0; i < 3; i++) if (c.widget[i] > 8) return CODEC_INVALID;
  if (c.clock24 > 1 || c.clockSeconds > 1) return CODEC_INVALID;
  for (int i = 0; i < 5; i++) if (c.prayer[i] != 0xFFFF && c.prayer[i] > 1439) return CODEC_INVALID;
  if (c.knobMode > 4 || !actionValid(c.knobCw) || !actionValid(c.knobCcw) || !actionValid(c.knobPush)) return CODEC_INVALID;
  for (int i = 0; i < kNumKeys; i++) if (!actionValid(c.keys[i].press) || !actionValid(c.keys[i].hold)) return CODEC_INVALID;
  for (int m = 0; m < kNumMacros; m++) {
    if (c.macros[m].n > kMaxMacroSteps) return CODEC_INVALID;
    for (int s = 0; s < kMaxMacroSteps; s++) if (!actionValid(c.macros[m].steps[s])) return CODEC_INVALID;
  }
  for (int t = 0; t < kNumTexts; t++) {
    if (c.texts[t].len > kTextMax) return CODEC_INVALID;
    for (int i = 0; i < c.texts[t].len; i++) if (c.texts[t].s[i] < 0x20 || c.texts[t].s[i] > 0x7E) return CODEC_INVALID;
    for (int i = c.texts[t].len; i < kTextMax; i++) if (c.texts[t].s[i] != 0) return CODEC_INVALID;   // canonical: unused bytes are zero
  }
  for (int k = 0; k < 3; k++) {
    if (c.knob[k].turn > K_LIGHT_BRIGHT) return CODEC_INVALID;
    if (c.knob[k].step == 0 || c.knob[k].step < -5 || c.knob[k].step > 5) return CODEC_INVALID;
    if (!actionValid(c.knob[k].push)) return CODEC_INVALID;
  }
  return CODEC_OK;
}

inline CodecError decodeConfig(const uint8_t* in, size_t len, Config* out) {
  if (len != kConfigBytes && len != kConfigBytesV5 && len != kConfigBytesV4 && len != kConfigBytesV3 && len != kConfigBytesV2 && len != kConfigBytesV1) return CODEC_LENGTH;
  uint16_t want = (uint16_t)(in[len - 2] | (in[len - 1] << 8));
  if (crc16(in, len - 2) != want) return CODEC_CRC;
  Reader r{in};
  uint8_t fv = r.u8();
  if (fv < 1 || fv > kFormatVersion) return CODEC_FORMAT;
  size_t want_len = fv == 1 ? kConfigBytesV1 : fv == 2 ? kConfigBytesV2 : fv == 3 ? kConfigBytesV3 : fv == 4 ? kConfigBytesV4 : fv == 5 ? kConfigBytesV5 : kConfigBytes;
  if (len != want_len) return CODEC_LENGTH;
  int nText = fv == 1 ? 0 : fv == 2 ? 4 : kNumTexts;
  Config c = {};
  c.contrast = 207; c.rotate180 = 0;             // formats 1-3 have no display settings
  c.widget[0] = 1; c.widget[1] = 4; c.widget[2] = 5; c.clock24 = 1; c.clockSeconds = 0;   // formats 1-5 have no widgets: same defaults as defaultConfig()
  for (int i = 0; i < 5; i++) c.prayer[i] = 0xFFFF;
  c.knobMode = 0; c.knobCw = c.knobCcw = c.knobPush = {A_NONE, 0};   // formats 1-4 have no knob override
  c.version = r.u8();
  c.holdMs = r.u16(); c.swingMs = r.u16();
  c.acDefaultTemp = r.u8(); c.acMinTemp = r.u8(); c.acMaxTemp = r.u8();
  c.sleepSec = r.u16();
  for (int i = 0; i < kNumKeys; i++) { c.keys[i].press = r.act(); c.keys[i].hold = r.act(); }
  for (int m = 0; m < kNumMacros; m++) { c.macros[m].n = r.u8(); for (int s = 0; s < kMaxMacroSteps; s++) c.macros[m].steps[s] = r.act(); }
  for (int k = 0; k < 3; k++) { c.knob[k].turn = (KnobTurn)r.u8(); c.knob[k].step = (int8_t)r.u8(); c.knob[k].push = r.act(); }
  for (int t = 0; t < nText; t++) { c.texts[t].len = r.u8(); for (int i = 0; i < kTextMax; i++) c.texts[t].s[i] = (char)r.u8(); }
  if (fv >= 4) { c.contrast = r.u8(); c.rotate180 = r.u8(); }
  if (fv >= 5) { c.knobMode = r.u8(); c.knobCw = r.act(); c.knobCcw = r.act(); c.knobPush = r.act(); }
  if (fv >= 6) { for (int i = 0; i < 3; i++) c.widget[i] = r.u8(); c.clock24 = r.u8(); c.clockSeconds = r.u8(); for (int i = 0; i < 5; i++) c.prayer[i] = r.u16(); }
  CodecError e = validateConfig(c);
  if (e != CODEC_OK) return e;
  *out = c;
  return CODEC_OK;
}
