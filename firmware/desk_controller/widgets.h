// Widgets: full-screen info views that a key can show (clock & date, countdown timer, next prayer, connection, system info).
// Pure logic (time, date, prayer, timer) is kept separate from drawing so the self-test can check it on the board. Docs: docs/widgets.md.
#pragma once
#include <Arduino.h>
#include <U8g2lib.h>
#include "esp_timer.h"
#include <sys/time.h>
#include "snake.h"

namespace Widgets {
enum Id : uint8_t { W_NONE = 0, W_CLOCK = 1, W_TIMER = 2, W_PRAYER = 3, W_CONNECTION = 4, W_SYSTEM = 5, W_PCSTATS = 6, W_YOUTUBE = 7, W_SNAKE = 8 };
const int kNumWidgets = 8, kNumPrayers = 5;
const uint16_t kPrayerOff = 0xFFFF;                         // "this prayer is not shown"
const char* const kPrayerNames[kNumPrayers] = {"Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"};
const char* const kWidgetNames[kNumWidgets + 1] = {"", "Clock", "Timer", "Prayer", "Connection", "System", "PC stats", "YouTube", "Snake"};

inline uint64_t nowMs() { return (uint64_t)esp_timer_get_time() / 1000ULL; }

// ---- wall clock: the web app sends the local time (seconds since 1970 in the computer's own time zone) when it connects ----
// It is kept in the chip's system clock, which runs from the RTC and so keeps counting through a restart (update, crash, reset).
// A real power loss wipes it; then the last saved time (written to flash every few minutes) is shown, marked approximate, until the web app syncs again.
const uint32_t kMinValidTime = 1577836800UL;                 // 2020-01-01: anything earlier is "not set"
static bool timeSet = false, timeSynced = false;             // timeSynced false = restored from the last save, so it can be hours or days behind
inline uint32_t localNow() { struct timeval tv; gettimeofday(&tv, nullptr); return (uint32_t)tv.tv_sec; }
inline void setLocalTime(uint32_t localSec) { struct timeval tv; tv.tv_sec = (time_t)localSec; tv.tv_usec = 0; settimeofday(&tv, nullptr); timeSet = true; timeSynced = true; }
/** At boot. Returns 1 = the clock kept running through a restart (exact), 2 = restored from the last saved time (approximate), 0 = not set. */
inline int restoreTime(uint32_t savedLocal) {
  if (localNow() >= kMinValidTime) { timeSet = true; timeSynced = true; return 1; }
  if (savedLocal >= kMinValidTime) { struct timeval tv; tv.tv_sec = (time_t)savedLocal; tv.tv_usec = 0; settimeofday(&tv, nullptr); timeSet = true; timeSynced = false; return 2; }
  return 0;
}

struct Date { int y, m, d, wd; };                             // wd: 0 = Sunday
inline Date civil(uint32_t localSec) {                        // days since 1970-01-01 -> calendar date (Howard Hinnant's algorithm)
  int32_t z = (int32_t)(localSec / 86400UL);
  Date r; r.wd = (z + 4) % 7;
  z += 719468; int32_t era = z / 146097; int32_t doe = z - era * 146097;
  int32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; int32_t y = yoe + era * 400;
  int32_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100); int32_t mp = (5 * doy + 2) / 153;
  r.d = doy - (153 * mp + 2) / 5 + 1; r.m = mp < 10 ? mp + 3 : mp - 9; r.y = y + (r.m <= 2);
  return r;
}
const char* const kDays[7] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"};
const char* const kMonths[12] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};

// "2h 13m", "13m 05s", "45s"
inline void fmtDuration(uint32_t s, char* out, size_t n) {
  if (s >= 3600) snprintf(out, n, "%luh %02lum", (unsigned long)(s / 3600), (unsigned long)((s % 3600) / 60));
  else if (s >= 60) snprintf(out, n, "%lum %02lus", (unsigned long)(s / 60), (unsigned long)(s % 60));
  else snprintf(out, n, "%lus", (unsigned long)s);
}
// HH:MM in 24 h, or h:MM with a separate am/pm flag
inline void fmtClock(uint16_t minutesOfDay, bool h24, char* out, size_t n, const char** ampm) {
  int h = minutesOfDay / 60, m = minutesOfDay % 60;
  if (ampm) *ampm = "";
  if (h24) { snprintf(out, n, "%02d:%02d", h, m); return; }
  if (ampm) *ampm = h >= 12 ? "PM" : "AM";
  int h12 = h % 12; if (h12 == 0) h12 = 12;
  snprintf(out, n, "%d:%02d", h12, m);
}

// ---- next prayer: the first enabled time after now, otherwise the first one tomorrow. Returns the index or -1 if none is enabled ----
inline int nextPrayer(const uint16_t* t, uint32_t secOfDay, uint32_t* secondsUntil) {
  int best = -1; uint32_t bestWait = 0xFFFFFFFFUL;
  for (int i = 0; i < kNumPrayers; i++) {
    if (t[i] == kPrayerOff || t[i] > 1439) continue;
    uint32_t at = (uint32_t)t[i] * 60UL; uint32_t wait = at > secOfDay ? at - secOfDay : at + 86400UL - secOfDay;   // equal to now counts as tomorrow
    if (wait < bestWait) { bestWait = wait; best = i; }
  }
  if (best >= 0 && secondsUntil) *secondsUntil = bestWait;
  return best;
}

// ---- countdown timer (one, shared by every key that starts it) ----
namespace Timer {
enum State : uint8_t { IDLE, RUNNING, PAUSED, DONE };
static State st = IDLE; static uint32_t totalMs = 5UL * 60000UL, leftMs = 0; static uint64_t endAt = 0; static bool doneAnnounced = false;
inline uint32_t remainingMs() {
  if (st == RUNNING) { uint64_t n = nowMs(); return n >= endAt ? 0 : (uint32_t)(endAt - n); }
  if (st == PAUSED) return leftMs;
  return st == DONE ? 0 : totalMs;
}
// start / pause / resume. A new run starts with `minutes` when idle or finished.
inline void press(uint16_t minutes) {
  if (st == RUNNING) { leftMs = remainingMs(); st = PAUSED; }
  else if (st == PAUSED) { endAt = nowMs() + leftMs; st = RUNNING; }
  else { totalMs = (uint32_t)minutes * 60000UL; endAt = nowMs() + totalMs; st = RUNNING; doneAnnounced = false; }
}
inline void reset() { st = IDLE; doneAnnounced = false; }
inline uint16_t minutes() { uint32_t m = totalMs / 60000UL; return m < 1 ? 5 : (uint16_t)m; }
// Knob while the timer is showing: sets the length (1-9 by 1, then by 5 up to 60, then by 15 up to 180). Ignored while it is running.
inline bool adjust(int dir) {
  if (st == RUNNING) return false;
  int m = minutes(); int ref = dir > 0 ? m : m - 1; int step = ref < 10 ? 1 : ref < 60 ? 5 : 15;
  m += dir > 0 ? step : -step; if (m < 1) m = 1; if (m > 180) m = 180;
  totalMs = (uint32_t)m * 60000UL; st = IDLE; doneAnnounced = false; return true;
}
// Knob push while the timer is showing: start / pause / resume with the current length.
inline void pressCurrent() { press(minutes()); }
// true exactly once when the countdown reaches zero
inline bool justFinished() {
  if (st == RUNNING && nowMs() >= endAt) { st = DONE; }
  if (st == DONE && !doneAnnounced) { doneAnnounced = true; return true; }
  return false;
}
}  // namespace Timer

// ---- numbers the PC sends (tray app, vendor HID channel 6): PC stats and YouTube ----
// Frame payload: [type][data]. Type 1 = PC stats [cpu%][ram%][disk%][gpu%] (255 = not available). Type 2 = YouTube [flags][subs u32][views u32][likes u32][title len][title]
// (flags bit 0 = subscriber count hidden, bit 1 = no video yet, bit 2 = likes hidden). Values live in RAM only: after a restart the widgets wait for the PC again.
namespace Data {
struct Pc { bool have; uint8_t cpu, ram, disk, gpu; uint32_t at; };
struct Yt { bool have; uint8_t flags; uint32_t subs, views, likes; char title[33]; uint32_t at; };
static Pc pc = {}; static Yt yt = {};
static uint32_t ytPendingSubs = 0; static uint32_t ytRejected = 0;      // a sudden jump in subscribers is held back until a second frame says the same; ytRejected counts frames thrown away
const uint32_t kPcFreshMs = 15000UL, kYtOldMs = 3600000UL;
inline uint32_t le32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
/** Returns true when the frame was understood and stored. `at` is millis() now. */
inline bool apply(const uint8_t* p, size_t n, uint32_t at) {
  if (n < 1) return false;
  if (p[0] == 1) { if (n < 5) return false; pc.cpu = p[1]; pc.ram = p[2]; pc.disk = p[3]; pc.gpu = p[4]; pc.have = true; pc.at = at; return true; }
  if (p[0] == 2) {
    if (n < 15) { ytRejected++; return false; }
    size_t tl = p[14];
    if (p[1] > 7 || tl > 32 || n != 15 + tl) { ytRejected++; return false; }           // a damaged frame: wrong flags, or the length does not fit the title
    uint32_t subs = le32(p + 2);
    if (yt.have && !(p[1] & 1) && subs > yt.subs * 5UL + 1000UL && subs != ytPendingSubs) { ytPendingSubs = subs; ytRejected++; return false; }   // a one-off jump (4,880 -> 1,000,000) is not shown until it is seen twice
    ytPendingSubs = 0;
    yt.flags = p[1]; yt.subs = subs; yt.views = le32(p + 6); yt.likes = le32(p + 10);
    for (size_t i = 0; i < tl; i++) yt.title[i] = (p[15 + i] >= 0x20 && p[15 + i] < 0x7f) ? (char)p[15 + i] : '?';
    yt.title[tl] = 0; yt.have = true; yt.at = at; return true;
  }
  return false;
}
// 999, 12.3K, 456K, 1.2M ... (what fits next to a label on a 128 pixel wide screen)
inline void fmtCount(uint32_t n, char* out, size_t sz) {
  if (n < 1000) snprintf(out, sz, "%lu", (unsigned long)n);
  else if (n < 100000UL) snprintf(out, sz, "%lu.%luK", (unsigned long)(n / 1000), (unsigned long)((n % 1000) / 100));
  else if (n < 1000000UL) snprintf(out, sz, "%luK", (unsigned long)(n / 1000));
  else if (n < 100000000UL) snprintf(out, sz, "%lu.%luM", (unsigned long)(n / 1000000UL), (unsigned long)((n % 1000000UL) / 100000UL));
  else snprintf(out, sz, "%luM", (unsigned long)(n / 1000000UL));
}
// Subscribers: the whole number up to 999999, then the short form (1.2M, 25M ...)
inline void fmtSubs(uint32_t n, char* out, size_t sz) { if (n <= 999999UL) snprintf(out, sz, "%lu", (unsigned long)n); else fmtCount(n, out, sz); }
}  // namespace Data

// ---- drawing ----
struct Ctx {
  bool clock24, clockSeconds; const uint16_t* prayer;
  uint32_t uptimeS; bool linked; uint32_t linkedS; int links; bool pcKeyboard;
  uint32_t heapFree, heapMin, sketchBytes, fsFree; const char* fw; const char* build; const char* reset;
};

inline void centered(U8G2& d, int y, const char* s) { int w = d.getStrWidth(s); d.drawStr((128 - w) / 2, y, s); }
inline void notSet(U8G2& d) { d.setFont(u8g2_font_7x13B_tf); centered(d, 28, "Time not set"); d.setFont(u8g2_font_6x10_tf); centered(d, 44, "Connect the web app"); centered(d, 56, "to set the clock"); }
inline void title(U8G2& d, const char* s) { d.setFont(u8g2_font_6x10_tf); d.drawStr(0, 9, s); }

inline void drawClock(U8G2& d, const Ctx& c) {
  if (!timeSet) { notSet(d); return; }
  uint32_t t = localNow(); Date dt = civil(t); uint32_t sod = t % 86400UL; char buf[24]; const char* ap = "";
  fmtClock((uint16_t)(sod / 60), c.clock24, buf, sizeof buf, &ap);
  if (c.clockSeconds) { char b2[24]; snprintf(b2, sizeof b2, "%s:%02lu", buf, (unsigned long)(sod % 60)); d.setFont(u8g2_font_logisoso20_tf); centered(d, 34, b2); if (*ap) { d.setFont(u8g2_font_7x13B_tf); d.drawStr(112, 14, ap); } }
  else {
    d.setFont(u8g2_font_logisoso32_tf); int w = d.getStrWidth(buf); int x = (128 - w - (*ap ? 22 : 0)) / 2; d.drawStr(x, 40, buf);
    if (*ap) { d.setFont(u8g2_font_7x13B_tf); d.drawStr(x + w + 4, 40, ap); }
  }
  d.setFont(u8g2_font_7x13B_tf); snprintf(buf, sizeof buf, "%s %d %s %d", kDays[dt.wd], dt.d, kMonths[dt.m - 1], dt.y); centered(d, 61, buf);
  if (!timeSynced) { d.setFont(u8g2_font_6x10_tf); d.drawStr(0, 9, "~ approx. time"); }       // restored after a power loss: open the web app to correct it
}

inline void drawTimer(U8G2& d, const Ctx&) {
  using namespace Timer; uint32_t left = remainingMs(); char buf[16];
  uint32_t s = (left + 999) / 1000; unsigned h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
  if (st == DONE && ((millis() / 500) & 1)) { d.drawBox(0, 0, 128, 64); d.setDrawColor(0); }     // blink: inverted every half second
  title(d, "COUNTDOWN");
  d.setFont(u8g2_font_6x10_tf); const char* sn = st == RUNNING ? "running" : st == PAUSED ? "paused" : st == DONE ? "finished" : "ready"; d.drawStr(128 - d.getStrWidth(sn), 9, sn);
  if (h) snprintf(buf, sizeof buf, "%u:%02u:%02u", h, m, sec); else snprintf(buf, sizeof buf, "%02u:%02u", m, sec);
  d.setFont(h ? u8g2_font_logisoso20_tf : u8g2_font_logisoso32_tf); centered(d, h ? 40 : 46, buf);
  if (st == RUNNING) {                                        // progress bar while it runs, controls hint otherwise
    d.drawFrame(0, 54, 128, 10);
    if (totalMs) { uint32_t done = totalMs > left ? totalMs - left : 0; int w = (int)((uint64_t)124 * done / totalMs); if (w > 0) d.drawBox(2, 56, w, 6); }
  } else {
    d.setFont(u8g2_font_6x10_tf);
    centered(d, 62, st == PAUSED ? "push: resume  turn: new" : st == DONE ? "push: run again" : "turn: minutes  push: start");
  }
  d.setDrawColor(1);
}

inline void drawPrayer(U8G2& d, const Ctx& c) {
  title(d, "NEXT PRAYER");
  if (!timeSet) { d.setFont(u8g2_font_7x13B_tf); centered(d, 36, "Time not set"); return; }
  uint32_t t = localNow(), wait = 0; int i = nextPrayer(c.prayer, t % 86400UL, &wait);
  if (i < 0) { d.setFont(u8g2_font_7x13B_tf); centered(d, 32, "No prayer times"); d.setFont(u8g2_font_6x10_tf); centered(d, 46, "Set them in the web app"); return; }
  char name[16]; snprintf(name, sizeof name, "%s%s", timeSynced ? "" : "~", kPrayerNames[i]);       // the name sits on the right of the title; "~" = the clock is approximate
  d.setFont(u8g2_font_6x10_tf); d.drawStr(128 - d.getStrWidth(name), 9, name);
  char tm[12], rem[20]; const char* ap = ""; fmtClock(c.prayer[i], c.clock24, tm, sizeof tm, &ap);
  d.setFont(u8g2_font_logisoso20_tf); int w = d.getStrWidth(tm); int apw = *ap ? 18 : 0; int x = (128 - w - apw) / 2; d.drawStr(x, 37, tm);   // the prayer time, big
  if (*ap) { d.setFont(u8g2_font_7x13B_tf); d.drawStr(x + w + 4, 37, ap); }
  if (wait >= 3600) snprintf(rem, sizeof rem, "in %luh %02lum", (unsigned long)(wait / 3600), (unsigned long)((wait % 3600) / 60));
  else if (wait >= 60) snprintf(rem, sizeof rem, "in %lum", (unsigned long)(wait / 60));
  else snprintf(rem, sizeof rem, "in <1m");
  d.setFont(u8g2_font_logisoso20_tf); if (d.getStrWidth(rem) > 126) memmove(rem, rem + 3, strlen(rem) - 2);   // 10 hours or more: drop the word "in" so it still fits
  centered(d, 62, rem);                                                                                      // how long to wait, big
}

inline void drawConnection(U8G2& d, const Ctx& c) {
  title(d, "CONNECTION"); char v[20], line[32];
  d.setFont(u8g2_font_7x13B_tf);
  fmtDuration(c.uptimeS, v, sizeof v); snprintf(line, sizeof line, "Uptime  %s", v); d.drawStr(0, 28, line);
  if (c.linked) { fmtDuration(c.linkedS, v, sizeof v); snprintf(line, sizeof line, "Linked  %s", v); } else snprintf(line, sizeof line, "Linked  no");
  d.drawStr(0, 43, line);
  d.setFont(u8g2_font_6x10_tf); snprintf(line, sizeof line, "%d link%s, PC keys %s", c.links, c.links == 1 ? "" : "s", c.pcKeyboard ? "ok" : "off"); d.drawStr(0, 59, line);
}

inline void drawSystem(U8G2& d, const Ctx& c) {
  char line[32]; d.setFont(u8g2_font_6x10_tf);
  snprintf(line, sizeof line, "remotwa fw %s", c.fw); d.drawStr(0, 9, line);
  d.drawStr(0, 19, c.build);                                  // "Dec 14 2026 15:04" = when this firmware was built
  snprintf(line, sizeof line, "heap %luK min %luK", (unsigned long)(c.heapFree / 1024), (unsigned long)(c.heapMin / 1024)); d.drawStr(0, 32, line);
  snprintf(line, sizeof line, "app %luK  files %luK", (unsigned long)(c.sketchBytes / 1024), (unsigned long)(c.fsFree / 1024)); d.drawStr(0, 42, line);
  snprintf(line, sizeof line, "last start: %s", c.reset); d.drawStr(0, 52, line);   // why the board last (re)started: power on, brownout, crash, watchdog...
  snprintf(line, sizeof line, "up %lus", (unsigned long)c.uptimeS); d.drawStr(0, 62, line);
}

inline void drawPcStats(U8G2& d, const Ctx&) {
  title(d, "PC STATS"); uint32_t age = millis() - Data::pc.at;
  if (!Data::pc.have || age > Data::kPcFreshMs) {
    d.setFont(u8g2_font_7x13B_tf); centered(d, 34, Data::pc.have ? "PC not sending" : "Waiting for PC"); d.setFont(u8g2_font_6x10_tf); centered(d, 50, "Keep the remotwa app"); centered(d, 61, "running on the PC"); return;
  }
  const char* names[4] = {"CPU", "RAM", "DISK", "GPU"}; uint8_t v[4] = {Data::pc.cpu, Data::pc.ram, Data::pc.disk, Data::pc.gpu};
  int rows = 0; int idx[4]; for (int i = 0; i < 4; i++) if (v[i] <= 100) idx[rows++] = i;
  if (rows == 0) { d.setFont(u8g2_font_6x10_tf); centered(d, 36, "No numbers yet"); return; }
  int h = 50 / rows;
  for (int r = 0; r < rows; r++) {
    int i = idx[r], y = 14 + r * h; char pct[8]; snprintf(pct, sizeof pct, "%u%%", v[i]);
    d.setFont(u8g2_font_6x10_tf); d.drawStr(0, y + h - 5, names[i]); d.drawStr(128 - d.getStrWidth(pct), y + h - 5, pct);
    d.drawFrame(32, y + 1, 66, h - 4); int w = (int)((uint32_t)62 * v[i] / 100); if (w > 0) d.drawBox(34, y + 3, w, h - 8);
  }
}

inline void drawYoutube(U8G2& d, const Ctx&) {
  title(d, "YOUTUBE");
  if (!Data::yt.have) {
    d.setFont(u8g2_font_7x13B_tf); centered(d, 34, "Waiting for PC"); d.setFont(u8g2_font_6x10_tf); centered(d, 50, "Set the channel in the"); centered(d, 61, "remotwa app on the PC"); return;
  }
  const Data::Yt& y = Data::yt; char a[16], b[16], line[32];
  if (millis() - y.at > Data::kYtOldMs) { d.setFont(u8g2_font_6x10_tf); d.drawStr(128 - d.getStrWidth("(old)"), 9, "(old)"); }
  if (y.flags & 1) snprintf(a, sizeof a, "hidden"); else Data::fmtSubs(y.subs, a, sizeof a);
  d.setFont(u8g2_font_logisoso20_tf); centered(d, 34, a);
  d.setFont(u8g2_font_6x10_tf); centered(d, 44, "subscribers");
  if (y.flags & 2) { centered(d, 56, "no video yet"); return; }
  Data::fmtCount(y.views, a, sizeof a); if (y.flags & 4) snprintf(b, sizeof b, "-"); else Data::fmtCount(y.likes, b, sizeof b);
  // views (eye) and likes (thumbs up) as icons, so both numbers fit on the 128 pixel line (text labels did not and got cut off at the start)
  int wa = d.getStrWidth(a), wb = d.getStrWidth(b), g1 = 13 + 4 + wa, g2 = 11 + 4 + wb, x = (128 - (g1 + 14 + g2)) / 2; if (x < 0) x = 0;
  d.drawEllipse(x + 6, 50, 6, 3); d.drawDisc(x + 6, 50, 2); d.drawStr(x + 17, 55, a);        // eye
  int lx = x + g1 + 14;
  d.drawBox(lx + 4, 45, 3, 4); d.drawBox(lx + 4, 49, 7, 6); d.drawBox(lx, 49, 3, 6); d.drawStr(lx + 15, 55, b);   // thumb, hand, cuff
  (void)line;
  if (y.title[0]) { char t[22]; snprintf(t, sizeof t, "%.21s", y.title); centered(d, 63, t); }
}

inline void draw(U8G2& d, uint8_t id, const Ctx& c) {
  d.setDrawColor(1);
  switch (id) { case W_CLOCK: drawClock(d, c); break; case W_TIMER: drawTimer(d, c); break; case W_PRAYER: drawPrayer(d, c); break;
                case W_CONNECTION: drawConnection(d, c); break; case W_SYSTEM: drawSystem(d, c); break;
                case W_PCSTATS: drawPcStats(d, c); break; case W_YOUTUBE: drawYoutube(d, c); break; case W_SNAKE: Snake::draw(d); break; default: break; }
  d.setDrawColor(1);
}
}  // namespace Widgets
