// Configuration data model for the desk controller (M1: compiled-in defaults, no BLE yet).
// Everything the user can customise later (keys, macros, knob behaviour) lives in this struct;
// the engine (engine.h) only ever reads it. M2 will load/save the same struct over BLE + NVS.
#pragma once
#include <stdint.h>
#include <string.h>

enum ActionType : uint8_t {
  A_NONE = 0,
  A_FAN_POWER,        // toggle fan power (one-way remote: state is assumed)
  A_FAN_SPEED,        // param = speed 1..5 (absolute, also turns the fan on)
  A_FAN_BOOST,
  A_FAN_OFF_IF_ON,    // fan power toggle only if we believe the fan is on
  A_AC_TOGGLE,        // AC on (cool, default temp, fan auto) / off
  A_AC_ON,            // param = fan: 0 auto, 1 low
  A_AC_OFF,
  A_AC_SWING_PULSE,   // vertical swing on, then off after swingMs
  A_LIGHT_POWER,
  A_LIGHT_CT,         // colour temperature change
  A_MACRO,            // param = macro index
  A_KEY_COMBO,        // param = (modifiers<<8)|HID key usage: PC shortcut over the Bluetooth keyboard
  A_MEDIA,            // param = 1 play/pause, 2 next, 3 prev, 4 stop, 5 vol up, 6 vol down, 7 mute
  A_OPEN_APP,         // param = text slot: Win key, type the text, Enter (opens it via Start search)
  A_TYPE_TEXT,        // param = text slot: types the text
  A_SHOW_MESSAGE,     // param = (seconds<<8)|text slot: shows the text on the OLED banner for N seconds (1..30)
  A_PLAY_ANIMATION,   // param = seconds 0..60 (0 = until the next key press or knob turn): plays the animation stored on the board
  A_SHOW_WIDGET,      // param = (seconds<<8)|widget id (1 clock, 2 timer, 3 prayer, 4 connection, 5 system): shows it for N seconds (0 = until the next input)
  A_CYCLE_WIDGETS,    // param = seconds 0..60: each press shows the next of the 3 chosen widgets, then back to the normal screen
  A_COUNTDOWN,        // param = minutes 1..180: start / pause / resume the countdown timer; 0 = reset it
  A_FAN_TOGGLE,       // param = speed 1..5: if the fan is assumed ON send the power code (off), otherwise set that speed (which turns it on)
  A_TYPE_SECRET,      // param = text slot: types the text like A_TYPE_TEXT, but it is a password: never printed to serial or shown on the OLED; the web app hides it
  A_SET_TARGET,       // param = 0 next (fan > AC > light > fan), 1 fan, 2 AC, 3 light: sets which appliance the knob controls (when the knob follows the last key)
};

struct Action { ActionType type; int16_t param; };

const int kMaxMacroSteps = 4;
struct Macro { Action steps[kMaxMacroSteps]; uint8_t n; };

struct KeyBinding { Action press; Action hold; };   // hold.type == A_NONE: press fires immediately

enum KnobTurn : uint8_t { K_NONE = 0, K_FAN_SPEED, K_AC_TEMP, K_LIGHT_BRIGHT };
struct KnobCtx { KnobTurn turn; int8_t step; Action push; };

enum Target : uint8_t { T_NONE = 0, T_FAN, T_AC, T_LIGHT };

// Physical key ids: 0-3 = TOP row left to right, 4-7 = BOTTOM row left to right, 8 = the big hero key.
const int kNumKeys = 9;
const int kNumMacros = 4;
const int kNumTexts = 8, kTextMax = 24;      // text slots used by Open app / Type text (printable ASCII)
struct TextSlot { uint8_t len; char s[kTextMax]; };

struct Config {
  uint8_t version;
  KeyBinding keys[kNumKeys];
  Macro macros[kNumMacros];
  KnobCtx knob[3];               // contexts: fan, AC, light
  uint16_t holdMs;               // long-press threshold
  uint16_t swingMs;
  uint8_t acDefaultTemp, acMinTemp, acMaxTemp;
  uint16_t sleepSec;             // display timeout; 0 = never
  TextSlot texts[kNumTexts];
  uint8_t contrast;              // OLED contrast 0..255 (format 4)
  uint8_t rotate180;             // 1 = screen rotated 180 degrees (format 4)
  uint8_t knobMode;              // 0 = follows the last-pressed appliance, 1-3 = locked to fan / AC / light, 4 = fixed actions (format 5)
  Action knobCw, knobCcw, knobPush;   // used when knobMode == 4: one action per click clockwise / counter-clockwise, and on push
  uint8_t widget[3];             // the widgets the cycle key steps through (0 = empty slot), format 6
  uint8_t clock24, clockSeconds; // clock widget: 24 h format, show seconds (format 6)
  uint16_t prayer[5];            // Fajr, Dhuhr, Asr, Maghrib, Isha as minutes after midnight; 0xFFFF = not shown (format 6)
};

inline Config defaultConfig() {
  Config c = {};
  c.version = 1;
  c.holdMs = 800; c.swingMs = 6000;
  c.acDefaultTemp = 27; c.acMinTemp = 16; c.acMaxTemp = 30;
  c.sleepSec = 30;
  c.widget[0] = 1; c.widget[1] = 4; c.widget[2] = 5; c.clock24 = 1; c.clockSeconds = 0;
  for (int i = 0; i < 5; i++) c.prayer[i] = 0xFFFF;
  c.contrast = 207; c.rotate180 = 0;     // 207 = the driver's default contrast, i.e. what the screen used before this was configurable
  // bottom row: fan, AC, light, room macro (short = enter, hold = leave)
  c.keys[4].press = {A_FAN_POWER, 0};
  c.keys[5].press = {A_AC_TOGGLE, 0};
  c.keys[6].press = {A_LIGHT_POWER, 0};
  c.keys[7].press = {A_MACRO, 0};
  c.keys[7].hold  = {A_MACRO, 1};
  // macro 0 = entering the room: fan speed 2 + AC on (cool, 27 C, fan low)
  c.macros[0].steps[0] = {A_FAN_SPEED, 2};
  c.macros[0].steps[1] = {A_AC_ON, 1};
  c.macros[0].n = 2;
  // macro 1 = leaving: fan off (only if believed on) + AC off
  c.macros[1].steps[0] = {A_FAN_OFF_IF_ON, 0};
  c.macros[1].steps[1] = {A_AC_OFF, 0};
  c.macros[1].n = 2;
  // knob: turn controls whichever appliance was used last; push = boost / swing / colour temperature
  c.knob[0] = {K_FAN_SPEED, 1, {A_FAN_BOOST, 0}};
  c.knob[1] = {K_AC_TEMP, 1, {A_AC_SWING_PULSE, 0}};
  c.knob[2] = {K_LIGHT_BRIGHT, 1, {A_LIGHT_CT, 0}};
  return c;
}
