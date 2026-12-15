// Phase 5: IR LED bench test. Boots in GLOW mode: GPIO5 steady 1 s ON / 1 s OFF (phone-camera check of both LEDs).
// Press a button to leave glow mode and send a real code (codes from phase3_ir_send / phase4_desk_controller):
//   B1 (GPIO6) fan On/Off      (NEC 0xCF8976)
//   B2 (GPIO7) AC on / off     (Samsung AC full state; on = Cool, 27 C, fan auto)
//   B3 (GPIO8) light On/Off    (NEC 0x1FE807F)
// Serial (115200): g = back to glow mode, 1 / 2 / 3 = same as the buttons.
// Needs libraries: IRremoteESP8266 and U8g2. The OLED (SDA GPIO12, SCL GPIO11, bench wiring) is optional: if it is missing the test still runs.
// Wiring: GPIO5 -> 2.2k -> 2N2222A base; emitter -> GND; collector -> both IR LED cathodes; each LED anode -> its own 100R -> 3V3.
#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>
#include <ir_Samsung.h>

const uint16_t kIrLedPin = 5;
const int kBtnPin[3] = {6, 7, 8};
const int kSda = 12, kScl = 11;
const uint8_t kOledAddr = 0x3C;
const uint32_t kDebounceMs = 25, kLockoutMs = 400;

const uint32_t kFanPower = 0xCF8976, kLightPower = 0x1FE807F;

IRsend irsend(kIrLedPin);
IRSamsungAc ac(kIrLedPin);
U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0, U8X8_PIN_NONE);

bool oledOk = false, glowMode = true, glowOn = false, acIsOn = false, fanOn = false, lightOn = false;
uint32_t glowAt = 0, lockUntil = 0;
char lastAction[28] = "glow mode (no sending)";
struct Btn { bool stable, last; uint32_t changedAt; } btn[3];

void draw() {
  if (!oledOk) return;
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tr);
  u8g2.drawStr(0, 9, "IR LED SEND TEST");
  u8g2.drawStr(0, 22, glowMode ? "mode: GLOW (1 s on/off)" : "mode: SENDING on press");
  u8g2.drawStr(0, 36, "B1 fan  B2 AC  B3 light");
  u8g2.drawStr(0, 50, "last:");
  u8g2.drawStr(30, 50, lastAction);
  char s[32]; snprintf(s, sizeof s, "fan %s  ac %s  light %s", fanOn ? "on" : "off", acIsOn ? "on" : "off", lightOn ? "on" : "off");
  u8g2.setFont(u8g2_font_5x8_tr);
  u8g2.drawStr(0, 62, s);
  u8g2.sendBuffer();
}

void leaveGlow() {
  if (glowMode) { glowMode = false; digitalWrite(kIrLedPin, LOW); glowOn = false; Serial.println("-> SEND mode (glow stopped)"); }
}
void setAction(const char* a) { snprintf(lastAction, sizeof lastAction, "%s", a); Serial.printf("SENT: %s\n", a); draw(); }

void doFan()   { leaveGlow(); irsend.sendNEC(kFanPower, 32);   fanOn = !fanOn;     setAction("fan On/Off"); }
void doLight() { leaveGlow(); irsend.sendNEC(kLightPower, 32); lightOn = !lightOn; setAction("light On/Off"); }
void doAc() {
  leaveGlow();
  if (!acIsOn) {
    ac.setPower(true); ac.setMode(kSamsungAcCool); ac.setTemp(27); ac.setFan(kSamsungAcFanAuto); ac.setSwing(false); ac.setSwingH(false);
    ac.send(); acIsOn = true; setAction("AC ON 27C cool");
  } else {
    ac.setSwing(false); ac.setPower(false); ac.send(); acIsOn = false; setAction("AC OFF");
  }
}
void (*const kAction[3])() = {doFan, doAc, doLight};

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 3; i++) { pinMode(kBtnPin[i], INPUT_PULLUP); btn[i] = {HIGH, HIGH, 0}; }
  irsend.begin(); ac.begin();
  pinMode(kIrLedPin, OUTPUT); digitalWrite(kIrLedPin, LOW);
  Wire.setPins(kSda, kScl);
  u8g2.setI2CAddress(kOledAddr * 2);
  u8g2.begin();
  Wire.beginTransmission(kOledAddr); oledOk = (Wire.endTransmission() == 0);
  delay(1500);
  Serial.printf("\nphase5 IR LED test. OLED %s. GLOW mode: GPIO5 1 s ON / 1 s OFF. Press B1 fan, B2 AC, B3 light (g = glow again)\n", oledOk ? "found" : "not found");
  draw();
}

void loop() {
  uint32_t now = millis();
  if (glowMode && now - glowAt >= 1000) {
    glowAt = now; glowOn = !glowOn; digitalWrite(kIrLedPin, glowOn);
    Serial.println(glowOn ? "GPIO5 HIGH (LEDs should be ON)" : "GPIO5 LOW  (LEDs should be OFF)");
  }
  for (int i = 0; i < 3; i++) {
    bool r = digitalRead(kBtnPin[i]);
    if (r != btn[i].last) { btn[i].changedAt = now; btn[i].last = r; }
    if (now - btn[i].changedAt > kDebounceMs && r != btn[i].stable) {
      btn[i].stable = r;
      if (r == LOW && (int32_t)(now - lockUntil) >= 0) { Serial.printf("press B%d (GPIO%d)\n", i + 1, kBtnPin[i]); kAction[i](); lockUntil = millis() + kLockoutMs; }
    }
  }
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'g') { glowMode = true; glowAt = 0; snprintf(lastAction, sizeof lastAction, "glow mode"); Serial.println("-> GLOW mode"); draw(); }
    else if (c >= '1' && c <= '3') kAction[c - '1']();
  }
}
