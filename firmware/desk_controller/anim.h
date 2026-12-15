// Animation storage and playback (LittleFS, file /anim.bin). Format: web/src/display/anim.ts and docs/animations.md.
// An upload goes to /anim.tmp first and replaces /anim.bin only after the whole file passed validation, so a failed or interrupted
// upload never leaves a broken animation (the previous one is kept).
#pragma once
#include <Arduino.h>
#include <LittleFS.h>
#include <Preferences.h>
#include "config_codec.h"      // crc16

namespace Anim {
const uint8_t kMagic0 = 0xDA, kMagic1 = 0x01;
const size_t kMaxFile = 600UL * 1024, kHeader = 6, kFrame = 1024, kMaxPayload = 2200;
const int kMaxFrames = 600, kFpsMin = 1, kFpsMax = 20;
enum Mode : uint8_t { M_OFF = 0, M_IDLE = 1, M_ALWAYS = 2 };
enum Status : uint8_t { ST_OK = 0, ST_CRC = 1, ST_SEQ = 2, ST_TOO_BIG = 3, ST_INVALID = 4, ST_FLASH = 5 };
const char* kFile = "/anim.bin"; const char* kTmp = "/anim.tmp";

struct Info { bool present; uint16_t frames; uint8_t fps; uint8_t mode; uint16_t idleSec; uint32_t bytes; };
static Info info = {false, 0, 10, M_OFF, 10, 0};
static bool mounted = false;
static File play; static bool playing = false; static uint16_t frameIdx = 0; static uint32_t nextAt = 0;
static uint8_t frameBuf[kFrame]; static uint8_t payloadBuf[kMaxPayload];

inline uint16_t crcStep(uint16_t c, const uint8_t* d, size_t n) {          // CRC-16/CCITT-FALSE, incremental
  for (size_t i = 0; i < n; i++) { c ^= (uint16_t)d[i] << 8; for (int b = 0; b < 8; b++) c = (c & 0x8000) ? (c << 1) ^ 0x1021 : (c << 1); }
  return c;
}
// Applies one frame payload to `buf` (XOR-delta, zero runs). False if it is malformed or does not cover exactly 1024 bytes.
inline bool applyFrame(const uint8_t* p, size_t n, uint8_t* buf) {
  size_t pos = 0;
  for (size_t i = 0; i < n; i++) {
    uint8_t b = p[i];
    if (b == 0) { if (i + 1 >= n) return false; uint8_t run = p[++i]; if (run == 0) return false; pos += run; }
    else { if (pos >= kFrame) return false; buf[pos++] ^= b; }
    if (pos > kFrame) return false;
  }
  return pos == kFrame;
}
inline uint8_t validateFile(const char* path, uint16_t* framesOut, uint8_t* fpsOut, uint32_t* bytesOut) {
  File f = LittleFS.open(path, "r"); if (!f) return ST_FLASH;
  size_t size = f.size();
  if (size < kHeader + 2 || size > kMaxFile) { f.close(); return size > kMaxFile ? ST_TOO_BIG : ST_INVALID; }
  uint16_t c = 0xFFFF; uint8_t chunk[256]; size_t left = size - 2;
  while (left) { size_t n = f.read(chunk, left < sizeof chunk ? left : sizeof chunk); if (n == 0) { f.close(); return ST_FLASH; } c = crcStep(c, chunk, n); left -= n; }
  uint8_t tail[2]; if (f.read(tail, 2) != 2) { f.close(); return ST_FLASH; }
  if (c != (uint16_t)(tail[0] | (tail[1] << 8))) { f.close(); return ST_CRC; }
  f.seek(0); uint8_t h[kHeader]; if (f.read(h, kHeader) != kHeader) { f.close(); return ST_FLASH; }
  uint16_t n = h[2] | (h[3] << 8); uint8_t fps = h[4];
  if (h[0] != kMagic0 || h[1] != kMagic1 || n < 1 || n > kMaxFrames || fps < kFpsMin || fps > kFpsMax) { f.close(); return ST_INVALID; }
  static uint8_t scratch[kFrame]; memset(scratch, 0, sizeof scratch);
  size_t pos = kHeader;
  for (uint16_t k = 0; k < n; k++) {
    uint8_t lb[2]; if (pos + 2 > size - 2 || f.read(lb, 2) != 2) { f.close(); return ST_INVALID; }
    size_t len = lb[0] | (lb[1] << 8); pos += 2;
    if (len < 2 || len > kMaxPayload || pos + len > size - 2) { f.close(); return ST_INVALID; }
    if (f.read(payloadBuf, len) != len) { f.close(); return ST_FLASH; }
    if (!applyFrame(payloadBuf, len, scratch)) { f.close(); return ST_INVALID; }
    pos += len;
  }
  f.close();
  if (pos != size - 2) return ST_INVALID;
  *framesOut = n; *fpsOut = fps; *bytesOut = (uint32_t)size; return ST_OK;
}

inline void stopPlay() { if (playing) { play.close(); playing = false; } }
inline void saveSettings() { Preferences p; p.begin("deck", false); uint8_t b[3] = {info.mode, (uint8_t)(info.idleSec & 0xFF), (uint8_t)(info.idleSec >> 8)}; p.putBytes("animcfg", b, 3); p.end(); }
inline void loadSettings() {
  Preferences p; p.begin("deck", true); uint8_t b[3]; size_t n = p.getBytes("animcfg", b, 3); p.end();
  if (n == 3 && b[0] <= M_ALWAYS) { uint16_t idle = b[1] | (b[2] << 8); if (idle >= 3 && idle <= 3600) { info.mode = b[0]; info.idleSec = idle; } }
}
inline bool begin() {
  mounted = LittleFS.begin(true);
  if (!mounted) { Serial.println("animation: flash file system failed to start"); return false; }
  LittleFS.remove(kTmp);
  loadSettings();
  info.present = false;
  if (LittleFS.exists(kFile)) {
    uint8_t st = validateFile(kFile, &info.frames, &info.fps, &info.bytes);
    if (st == ST_OK) info.present = true; else { Serial.printf("animation: stored file rejected (%d), removed\n", st); LittleFS.remove(kFile); }
  }
  return true;
}
// Fills the 11-byte info record read by the web app.
inline void infoBytes(uint8_t* b) {
  b[0] = info.present; b[1] = info.frames & 0xFF; b[2] = info.frames >> 8; b[3] = info.fps; b[4] = info.mode; b[5] = info.idleSec & 0xFF; b[6] = info.idleSec >> 8;
  b[7] = info.bytes & 0xFF; b[8] = (info.bytes >> 8) & 0xFF; b[9] = (info.bytes >> 16) & 0xFF; b[10] = info.bytes >> 24;
}
// Replaces /anim.bin with /anim.tmp if it validates. Returns a Status.
inline uint8_t commitTmp() {
  uint16_t fr; uint8_t fps; uint32_t bytes;
  uint8_t st = validateFile(kTmp, &fr, &fps, &bytes);
  if (st != ST_OK) { LittleFS.remove(kTmp); return st; }
  stopPlay(); LittleFS.remove(kFile);
  if (!LittleFS.rename(kTmp, kFile)) return ST_FLASH;
  info.present = true; info.frames = fr; info.fps = fps; info.bytes = bytes; return ST_OK;
}
inline void remove() { stopPlay(); LittleFS.remove(kFile); info.present = false; info.frames = 0; info.bytes = 0; }

// ---- playback ----
inline bool startPlay() {
  play = LittleFS.open(kFile, "r"); if (!play) return false;
  play.seek(kHeader); memset(frameBuf, 0, sizeof frameBuf); frameIdx = 0; playing = true; nextAt = 0; return true;
}
// Decodes the next frame into frameBuf (looping). False on a read problem (playback stops).
inline bool nextFrame() {
  if (frameIdx >= info.frames) { play.seek(kHeader); memset(frameBuf, 0, sizeof frameBuf); frameIdx = 0; }
  uint8_t lb[2]; if (play.read(lb, 2) != 2) return false;
  size_t len = lb[0] | (lb[1] << 8); if (len < 2 || len > kMaxPayload) return false;
  if (play.read(payloadBuf, len) != len) return false;
  if (!applyFrame(payloadBuf, len, frameBuf)) return false;
  frameIdx++; return true;
}
}  // namespace Anim
