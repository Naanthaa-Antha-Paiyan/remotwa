// Snake: a small game shown as widget 8. Pure game rules (no hardware) so the self-test can check them on the board.
// Controls (set in desk_controller.ino): Top 3 = up (W), Bottom 2 = left (A), Bottom 3 = down (S), Bottom 4 = right (D),
// Hero key = close, knob push = new game. Docs: docs/widgets.md.
#pragma once
#include <Arduino.h>
#include <U8g2lib.h>

namespace Snake {
const int kW = 30, kH = 12, kMax = kW * kH, kCell = 4, kX0 = 4, kY0 = 13;   // playfield 120 x 48 px under a score line
enum Dir : uint8_t { UP = 0, LEFT = 1, DOWN = 2, RIGHT = 3 };
enum Phase : uint8_t { READY, PLAYING, OVER };

uint8_t bx[kMax], by[kMax];        // body, head at index 0
int len = 1;
Dir dir = RIGHT; Dir queued[2]; int nq = 0;
uint8_t fx = 0, fy = 0;
uint16_t score = 0, best = 0;      // best = since power-up
Phase phase = READY; bool won = false; bool dirty = true;     // dirty = the picture changed, draw it
uint32_t lastStep = 0, lastInput = 0, rng = 2463534242UL;

inline uint32_t rnd() { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return rng; }
inline uint16_t stepMs() { int v = 220 - (int)score * 6; return (uint16_t)(v < 90 ? 90 : v); }
inline bool onSnake(int x, int y, int skipTail = 0) { for (int i = 0; i < len - skipTail; i++) if (bx[i] == x && by[i] == y) return true; return false; }

inline void placeFood() {
  if (len >= kMax) return;
  for (;;) { int x = rnd() % kW, y = rnd() % kH; if (!onSnake(x, y)) { fx = (uint8_t)x; fy = (uint8_t)y; return; } }
}
inline void reset(uint32_t now, uint32_t seed = 0) {
  if (seed) rng = seed | 1; else rng ^= now * 2654435761UL | 1;
  dirty = true; len = 1; dir = RIGHT; nq = 0; score = 0; won = false; phase = READY; lastStep = now; lastInput = now;
  bx[0] = (uint8_t)(kW / 2); by[0] = kH / 2;                    // it starts as one block, so the first key press can send it any way
  placeFood();
}
// a turn: the first key press starts the game in that direction; later ones are ignored when they go straight back into the snake
inline void turn(Dir d, uint32_t now) {
  lastInput = now;
  dirty = true;
  if (phase == OVER) return;
  if (phase == READY) { dir = d; phase = PLAYING; lastStep = now; return; }
  Dir last = nq ? queued[nq - 1] : dir;
  if (d == last || (len > 1 && (((int)d + 2) & 3) == (int)last)) return;
  if (nq < 2) queued[nq++] = d;
}
inline void finish() { dirty = true; phase = OVER; if (score > best) best = score; }
// one move forward
inline void stepOnce() {
  dirty = true;
  if (nq) { dir = queued[0]; queued[0] = queued[1]; nq--; }
  int nx = bx[0], ny = by[0];
  if (dir == UP) ny--; else if (dir == DOWN) ny++; else if (dir == LEFT) nx--; else nx++;
  if (nx < 0 || ny < 0 || nx >= kW || ny >= kH) { finish(); return; }
  bool eat = (nx == fx && ny == fy);
  if (onSnake(nx, ny, eat ? 0 : 1)) { finish(); return; }          // the tail cell is free again unless the snake grows
  if (eat) { if (len < kMax) len++; score++; }
  for (int i = len - 1; i > 0; i--) { bx[i] = bx[i - 1]; by[i] = by[i - 1]; }
  bx[0] = (uint8_t)nx; by[0] = (uint8_t)ny;
  if (eat) { if (len >= kMax) { won = true; finish(); } else placeFood(); }
}
inline void tick(uint32_t now) {
  if (phase != PLAYING) return;
  while ((int32_t)(now - lastStep) >= (int32_t)stepMs() && phase == PLAYING) { lastStep += stepMs(); stepOnce(); }
  if (phase == PLAYING && (int32_t)(now - lastStep) > 1000) lastStep = now;
}

inline void centeredText(U8G2& d, int y, const char* s) { int w = d.getStrWidth(s); d.drawStr((128 - w) / 2, y, s); }
inline void draw(U8G2& d) {
  char b[24];
  d.setFont(u8g2_font_6x10_tf);
  snprintf(b, sizeof b, "SNAKE  %u", (unsigned)score); d.drawStr(0, 9, b);
  snprintf(b, sizeof b, "best %u", (unsigned)best); d.drawStr(128 - d.getStrWidth(b), 9, b);
  d.drawFrame(kX0 - 1, kY0 - 1, kW * kCell + 2, kH * kCell + 2);
  d.drawBox(kX0 + fx * kCell + 1, kY0 + fy * kCell + 1, kCell - 2, kCell - 2);                 // food: a small block
  for (int i = 0; i < len; i++) d.drawBox(kX0 + bx[i] * kCell, kY0 + by[i] * kCell, kCell - (i ? 1 : 0), kCell - (i ? 1 : 0));
  if (phase == READY || phase == OVER) {
    d.setDrawColor(0); d.drawBox(14, 20, 100, 32); d.setDrawColor(1); d.drawFrame(14, 20, 100, 32);
    if (phase == READY) { centeredText(d, 33, "W A S D to play"); centeredText(d, 46, "Hero key closes"); }
    else { centeredText(d, 33, won ? "YOU WIN" : "GAME OVER"); centeredText(d, 46, "Knob: again"); }
  }
}
}  // namespace Snake
