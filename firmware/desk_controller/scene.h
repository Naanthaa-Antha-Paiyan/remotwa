// Display scene engine: validates and renders a compiled display program (see docs/display-format.md).
// The expression machine mirrors web/src/display/expr.ts exactly (same results, same int32 wrap-around, same 47-char string limit);
// the self-test in desk_controller.ino checks both against shared vectors.
#pragma once
#include <Arduino.h>
#include <U8g2lib.h>
#include "config_codec.h"      // crc16, CodecError
#include "display_assets.h"    // kDefaultScene, kIcons

namespace Scene {
const uint8_t kMagic = 0xD5, kFormat = 1;
const size_t kMaxBytes = 2048;
const int kMaxPages = 8, kMaxWidgets = 32, kMaxStrings = 64, kStack = 8, kNumVars = 16, kNumFonts = 8, kNumIcons = 6;
const int kValueLen = 47;

enum : uint8_t { OP_PUSH_I16 = 0x01, OP_PUSH_STR = 0x02, OP_VAR = 0x03, OP_ADD = 0x10, OP_SUB = 0x11, OP_MUL = 0x12, OP_DIV = 0x13, OP_NEG = 0x15, OP_NOT = 0x16,
  OP_EQ = 0x20, OP_NE = 0x21, OP_LT = 0x22, OP_LE = 0x23, OP_GT = 0x24, OP_GE = 0x25, OP_AND = 0x26, OP_OR = 0x27,
  OP_SELECT = 0x30, OP_MIN = 0x31, OP_MAX = 0x32, OP_ABS = 0x33, OP_PAD = 0x34, OP_LEN = 0x35, OP_CLAMP = 0x37 };
enum : uint8_t { W_TEXT = 1, W_BAR, W_RECT, W_LINE, W_ICON, W_BITMAP };
enum : uint8_t { F_ALIGN = 0x03, F_CENTER = 1, F_RIGHT = 2, F_INVERT = 0x04, F_FILL = 0x08, F_NUB = 0x10, F_ROUND = 0x20 };

// values the expressions can read (filled by the main program every frame)
struct Vars { int fanOn, fanSpeed, acOn, acTemp, lightOn, target, batteryPct, batteryMv; float batteryV; int ble, pc; const char* last; int sinceMs; int uptimeS; const char* targetName; int banner; };

static const uint8_t* const kFonts[kNumFonts] = { u8g2_font_5x7_tf, u8g2_font_6x10_tf, u8g2_font_6x13_tf, u8g2_font_7x13B_tf, u8g2_font_9x15_tf, u8g2_font_10x20_tf, u8g2_font_logisoso20_tf, u8g2_font_logisoso32_tf };

inline int opArity(uint8_t op) {
  switch (op) {
    case OP_ADD: case OP_SUB: case OP_MUL: case OP_DIV: case OP_EQ: case OP_NE: case OP_LT: case OP_LE: case OP_GT: case OP_GE:
    case OP_AND: case OP_OR: case OP_MIN: case OP_MAX: case OP_PAD: return 2;
    case OP_NEG: case OP_NOT: case OP_ABS: case OP_LEN: return 1;
    case OP_SELECT: case OP_CLAMP: return 3;
    default: return 0;
  }
}

// Checks one expression: balanced, indices in range, stack never above kStack. Returns false when malformed.
inline bool checkCode(const uint8_t* c, int n, int nStr) {
  int d = 0;
  for (int i = 0; i < n;) {
    uint8_t op = c[i];
    if (op == OP_PUSH_I16) { if (i + 3 > n) return false; i += 3; d++; }
    else if (op == OP_PUSH_STR) { if (i + 2 > n || c[i + 1] >= nStr) return false; i += 2; d++; }
    else if (op == OP_VAR) { if (i + 2 > n || c[i + 1] >= kNumVars) return false; i += 2; d++; }
    else { int a = opArity(op); if (!a || d < a) return false; d -= a - 1; i++; }
    if (d > kStack) return false;
  }
  return d == 1;
}

// ---- validator: mirrors decodeProgram() in web/src/display/scene.ts. Returns a CodecError value (0 = ok). ----
inline uint8_t validate(const uint8_t* b, size_t len) {
  if (len < 6) return CODEC_LENGTH;
  if (len > kMaxBytes) return CODEC_TOO_LONG;
  if (crc16(b, len - 2) != (uint16_t)(b[len - 2] | (b[len - 1] << 8))) return CODEC_CRC;
  if (b[0] != kMagic || b[1] != kFormat) return CODEC_FORMAT;
  const size_t end = len - 2; size_t i = 4;
  int nPages = b[2], nStr = b[3];
  if (nPages < 1 || nPages > kMaxPages || nStr > kMaxStrings) return CODEC_INVALID;
  auto need = [&](size_t n) { return i + n <= end; };
  for (int s = 0; s < nStr; s++) { if (!need(1)) return CODEC_INVALID; size_t n = b[i++]; if (!need(n)) return CODEC_INVALID; i += n; }
  auto code = [&](bool optional) -> bool {                      // [len][bytecode]; len 0 allowed when optional
    if (!need(1)) return false; int n = b[i++]; if (!need(n)) return false;
    if (n == 0) { return optional; }
    bool ok = checkCode(b + i, n, nStr); i += n; return ok;
  };
  for (int p = 0; p < nPages; p++) {
    if (!need(1)) return CODEC_INVALID; int nW = b[i++]; if (nW > kMaxWidgets) return CODEC_INVALID;
    if (!code(true)) return CODEC_INVALID;                       // when
    for (int w = 0; w < nW; w++) {
      if (!need(2)) return CODEC_INVALID; uint8_t type = b[i++], flags = b[i++];
      if (!code(true)) return CODEC_INVALID;                     // show
      switch (type) {
        case W_TEXT: {
          if (!need(4)) return CODEC_INVALID; i += 2; uint8_t font = b[i++]; int np = b[i++];
          if (font >= kNumFonts || np > 15) return CODEC_INVALID;
          for (int k = 0; k < np; k++) {
            if (!need(1)) return CODEC_INVALID; uint8_t kind = b[i++];
            if (kind == 0) { if (!need(1) || b[i] >= nStr) return CODEC_INVALID; i++; }
            else if (kind == 1) { if (!code(false)) return CODEC_INVALID; }
            else return CODEC_INVALID;
          }
          break;
        }
        case W_BAR: if (!need(4)) return CODEC_INVALID; i += 4; if (flags & F_ROUND) { if (!need(1)) return CODEC_INVALID; i++; } if (!code(false)) return CODEC_INVALID; break;
        case W_RECT: if (!need(4)) return CODEC_INVALID; i += 4; if ((flags & F_ROUND) && !need(1)) return CODEC_INVALID; if (flags & F_ROUND) i++; break;
        case W_LINE: if (!need(4)) return CODEC_INVALID; i += 4; break;
        case W_ICON: if (!need(3) || b[i + 2] >= kNumIcons) return CODEC_INVALID; i += 3; break;
        case W_BITMAP: {
          if (!need(4)) return CODEC_INVALID; int w2 = b[i + 2], h2 = b[i + 3]; i += 4;
          if (w2 < 1 || w2 > 128 || h2 < 1 || h2 > 64) return CODEC_INVALID;
          size_t n = (size_t)((w2 + 7) / 8) * h2; if (!need(n)) return CODEC_INVALID; i += n; break;
        }
        default: return CODEC_INVALID;
      }
    }
  }
  return i == end ? CODEC_OK : CODEC_LENGTH;
}

// ---- expression machine ----
struct Val { bool s; int32_t n; const char* p; uint8_t len; };
struct Ctx {
  const uint8_t* b; size_t strOff[kMaxStrings]; int nStr; const Vars* v;
  char scr[32][72]; int scrN;
  void (*onText)(const char*);                       // optional hook used by the self-test
  char* alloc() { return scr[scrN < 32 ? scrN++ : 31]; }
};
inline Val mkInt(int32_t n) { return {false, n, nullptr, 0}; }
inline Val mkStr(const char* p, size_t len) { return {true, 0, p, (uint8_t)len}; }

inline int32_t toNum(const Val& v) {
  if (!v.s) return v.n;
  size_t i = 0; bool neg = false;
  if (i < v.len && v.p[i] == '-') { neg = true; i++; }
  size_t d0 = i; uint32_t r = 0;
  while (i < v.len && v.p[i] >= '0' && v.p[i] <= '9') { r = r * 10u + (uint32_t)(v.p[i] - '0'); i++; }
  if (i == d0) return 0;
  return (int32_t)(neg ? 0u - r : r);
}
inline bool truthy(const Val& v) { return v.s ? v.len > 0 : v.n != 0; }
// string form of a value (numbers are formatted into tmp)
inline const char* strOf(const Val& v, char* tmp, size_t* n) {
  if (v.s) { *n = v.len; return v.p; }
  int k = snprintf(tmp, 12, "%ld", (long)v.n); *n = (size_t)k; return tmp;
}

inline Val getVar(Ctx& c, int id) {
  const Vars& v = *c.v;
  switch (id) {
    case 0: return mkInt(v.fanOn); case 1: return mkInt(v.fanSpeed); case 2: return mkInt(v.acOn); case 3: return mkInt(v.acTemp);
    case 4: return mkInt(v.lightOn); case 5: return mkInt(v.target);
    case 6: return mkStr(v.targetName, strlen(v.targetName));
    case 7: return mkInt(v.batteryPct); case 8: return mkInt(v.batteryMv);
    case 9: { char* o = c.alloc(); int k = snprintf(o, 72, "%.2f", v.batteryV); return mkStr(o, (size_t)k); }
    case 10: return mkInt(v.ble); case 11: return mkInt(v.pc);
    case 12: return mkStr(v.last, strlen(v.last));
    case 13: return mkInt(v.sinceMs); case 14: return mkInt(v.uptimeS); case 15: return mkInt(v.banner);
  }
  return mkInt(0);
}

inline Val run(Ctx& c, const uint8_t* code, int n) {
  Val st[kStack]; int sp = 0; char t0[12], t1[12];
  for (int i = 0; i < n;) {
    uint8_t op = code[i++];
    if (op == OP_PUSH_I16) { int16_t x = (int16_t)(code[i] | (code[i + 1] << 8)); i += 2; st[sp++] = mkInt(x); continue; }
    if (op == OP_PUSH_STR) { uint8_t idx = code[i++]; const uint8_t* s = c.b + c.strOff[idx]; st[sp++] = mkStr((const char*)s + 1, s[0]); continue; }
    if (op == OP_VAR) { st[sp++] = getVar(c, code[i++]); continue; }
    int ar = opArity(op); if (!ar || sp < ar) return mkInt(0);
    Val* a = &st[sp - ar]; Val r = mkInt(0);
    switch (op) {
      case OP_ADD:
        if (a[0].s || a[1].s) {
          size_t n0, n1; const char* s0 = strOf(a[0], t0, &n0); const char* s1 = strOf(a[1], t1, &n1);
          char* o = c.alloc(); size_t k = n0 > kValueLen ? kValueLen : n0; memcpy(o, s0, k);
          size_t m = n1; if (k + m > kValueLen) m = kValueLen - k; memcpy(o + k, s1, m); r = mkStr(o, k + m);
        } else r = mkInt((int32_t)((uint32_t)a[0].n + (uint32_t)a[1].n));
        break;
      case OP_SUB: r = mkInt((int32_t)((uint32_t)toNum(a[0]) - (uint32_t)toNum(a[1]))); break;
      case OP_MUL: r = mkInt((int32_t)((uint32_t)toNum(a[0]) * (uint32_t)toNum(a[1]))); break;
      case OP_DIV: { int32_t x = toNum(a[0]), y = toNum(a[1]); r = mkInt(y == 0 ? 0 : (x == INT32_MIN && y == -1) ? INT32_MIN : x / y); break; }
      case OP_NEG: r = mkInt((int32_t)(0u - (uint32_t)toNum(a[0]))); break;
      case OP_NOT: r = mkInt(truthy(a[0]) ? 0 : 1); break;
      case OP_EQ: case OP_NE: {
        bool eq;
        if (a[0].s || a[1].s) { size_t n0, n1; const char* s0 = strOf(a[0], t0, &n0); const char* s1 = strOf(a[1], t1, &n1); eq = n0 == n1 && memcmp(s0, s1, n0) == 0; }
        else eq = a[0].n == a[1].n;
        r = mkInt((op == OP_EQ) == eq ? 1 : 0); break;
      }
      case OP_LT: r = mkInt(toNum(a[0]) < toNum(a[1])); break;
      case OP_LE: r = mkInt(toNum(a[0]) <= toNum(a[1])); break;
      case OP_GT: r = mkInt(toNum(a[0]) > toNum(a[1])); break;
      case OP_GE: r = mkInt(toNum(a[0]) >= toNum(a[1])); break;
      case OP_AND: r = mkInt(truthy(a[0]) && truthy(a[1])); break;
      case OP_OR: r = mkInt(truthy(a[0]) || truthy(a[1])); break;
      case OP_SELECT: r = truthy(a[0]) ? a[1] : a[2]; break;
      case OP_MIN: r = mkInt(min(toNum(a[0]), toNum(a[1]))); break;
      case OP_MAX: r = mkInt(max(toNum(a[0]), toNum(a[1]))); break;
      case OP_ABS: { int32_t x = toNum(a[0]); r = mkInt(x < 0 ? (int32_t)(0u - (uint32_t)x) : x); break; }
      case OP_PAD: {
        int32_t w = toNum(a[1]); if (w < 0) w = 0; if (w > kValueLen) w = kValueLen;
        size_t n0; const char* s0 = strOf(a[0], t0, &n0); char* o = c.alloc(); size_t sp2 = (size_t)w > n0 ? (size_t)w - n0 : 0;
        memset(o, ' ', sp2); memcpy(o + sp2, s0, n0); r = mkStr(o, sp2 + n0); break;
      }
      case OP_LEN: { size_t n0; strOf(a[0], t0, &n0); r = mkInt((int32_t)n0); break; }
      case OP_CLAMP: { int32_t lo = toNum(a[1]), hi = toNum(a[2]), x = toNum(a[0]); r = mkInt(max(lo, min(hi, x))); break; }
    }
    sp -= ar; st[sp++] = r;
  }
  return sp == 1 ? st[0] : mkInt(0);
}

// ---- renderer ----
inline void ctxInit(Ctx& c, const uint8_t* b, const Vars& v) {
  c.b = b; c.v = &v; c.scrN = 0; c.onText = nullptr; c.nStr = b[3];
  size_t i = 4; for (int s = 0; s < c.nStr; s++) { c.strOff[s] = i; i += 1 + b[i]; }
}

// Draws the first page whose `when` is true onto `d`'s buffer (does not clear or send). `blob` must have passed validate().
// Returns the page index, or -1 when no page matched.
inline int render(U8G2& d, const uint8_t* blob, const Vars& vars, void (*onText)(const char*) = nullptr) {
  static Ctx c;                                        // static: keeps ~2.8 KB off the loop task's stack (render is only called from loop())
  ctxInit(c, blob, vars); c.onText = onText;
  size_t i = 4; for (int s = 0; s < c.nStr; s++) i += 1 + blob[i];
  int nPages = blob[2]; int shown = -1;
  for (int p = 0; p < nPages; p++) {
    int nW = blob[i++]; int wl = blob[i++]; c.scrN = 0;
    bool match = false;
    if (wl == 0) match = true; else { match = truthy(run(c, blob + i, wl)); i += wl; }
    bool draw = match && shown < 0;
    if (draw) shown = p;
    for (int w = 0; w < nW; w++) {
      uint8_t type = blob[i++], flags = blob[i++]; int sl = blob[i++]; bool vis = draw;
      if (sl) { c.scrN = 0; if (vis && !truthy(run(c, blob + i, sl))) vis = false; i += sl; }
      d.setDrawColor((flags & F_INVERT) ? 0 : 1);
      switch (type) {
        case W_TEXT: {
          int x = blob[i], y = blob[i + 1], font = blob[i + 2], np = blob[i + 3]; i += 4;
          char out[256]; size_t n = 0;
          for (int k = 0; k < np; k++) {
            uint8_t kind = blob[i++];
            if (kind == 0) { const uint8_t* s = blob + c.strOff[blob[i++]]; size_t m = s[0]; if (vis) { if (n + m > 255) m = 255 - n; memcpy(out + n, s + 1, m); n += m; } }
            else { int cl = blob[i++]; if (vis) { c.scrN = 0; Val v = run(c, blob + i, cl); char tmp[12]; size_t m; const char* sp = strOf(v, tmp, &m); if (m > kValueLen) m = kValueLen; if (n + m > 255) m = 255 - n; memcpy(out + n, sp, m); n += m; } i += cl; }
          }
          if (!vis) break;
          out[n] = 0; if (onText) onText(out);
          d.setFont(kFonts[font]);
          int wpx = d.getStrWidth(out), left = x;
          if ((flags & F_ALIGN) == F_CENTER) { left = (2 * x - wpx) / 2; if (left < 0) left = 0; }
          else if ((flags & F_ALIGN) == F_RIGHT) { left = x - wpx; if (left < 0) left = 0; }
          d.drawStr(left, y, out);
          break;
        }
        case W_BAR: {
          int x = blob[i], y = blob[i + 1], w2 = blob[i + 2], h2 = blob[i + 3]; i += 4;
          int r = (flags & F_ROUND) ? blob[i++] : 0; int cl = blob[i++];
          if (vis) {
            c.scrN = 0; int pct = toNum(run(c, blob + i, cl)); if (pct < 0) pct = 0; if (pct > 100) pct = 100;
            int maxR = min(w2, h2) / 2; if (r > maxR) r = maxR;
            if (r > 0) {
              d.drawRFrame(x, y, w2, h2, r);
              if (w2 > 4 && h2 > 4) {
                int fw = ((w2 - 4) * pct) / 100, fh = h2 - 4, fr = max(0, r - 1);
                if (fw >= 2 * (fr + 1) && fh >= 2 * (fr + 1) && fr > 0) d.drawRBox(x + 2, y + 2, fw, fh, fr);
                else if (fw > 0) d.drawBox(x + 2, y + 2, fw, fh);
              }
              if ((flags & F_NUB) && h2 > 4) {
                int nh = h2 >= 8 ? h2 - 6 : h2 - 4;
                d.drawBox(x + w2, y + (h2 - nh) / 2, 2, nh);
              }
            } else {
              d.drawFrame(x, y, w2, h2);
              if (w2 > 4 && h2 > 4) d.drawBox(x + 2, y + 2, ((w2 - 4) * pct) / 100, h2 - 4);
              if ((flags & F_NUB) && h2 > 4) d.drawBox(x + w2, y + 2, 3, h2 - 4);
            }
          }
          i += cl; break;
        }
        case W_RECT: {
          int x = blob[i], y = blob[i + 1], w2 = blob[i + 2], h2 = blob[i + 3]; i += 4;
          int r = (flags & F_ROUND) ? blob[i++] : 0;
          if (vis) {
            int maxR = min(w2, h2) / 2; if (r > maxR) r = maxR;
            if (r > 0) { if (flags & F_FILL) d.drawRBox(x, y, w2, h2, r); else d.drawRFrame(x, y, w2, h2, r); }
            else { if (flags & F_FILL) d.drawBox(x, y, w2, h2); else d.drawFrame(x, y, w2, h2); }
          }
          break;
        }
        case W_LINE: { int x1 = blob[i], y1 = blob[i + 1], x2 = blob[i + 2], y2 = blob[i + 3]; i += 4; if (vis) d.drawLine(x1, y1, x2, y2); break; }
        case W_ICON: { int x = blob[i], y = blob[i + 1], id = blob[i + 2]; i += 3; if (vis) d.drawXBM(x, y, 16, 16, kIcons[id]); break; }
        case W_BITMAP: { int x = blob[i], y = blob[i + 1], w2 = blob[i + 2], h2 = blob[i + 3]; i += 4; size_t n = (size_t)((w2 + 7) / 8) * h2; if (vis) d.drawXBM(x, y, w2, h2, blob + i); i += n; break; }
      }
    }
    if (shown >= 0) { d.setDrawColor(1); return shown; }   // first match drawn: the remaining pages are never shown
  }
  d.setDrawColor(1);
  return shown;
}
}  // namespace Scene
