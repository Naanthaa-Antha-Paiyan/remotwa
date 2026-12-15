// Phase 6 - desk controller: Row 1 keys send IR commands, OLED shows status. Runs from battery.
//
//   Row 1, Col 1  fan   on/off           (NEC 0xCF8976)
//   Row 1, Col 2  AC    on (cool 27 C, fan auto) / off   (Samsung AC)
//   Row 1, Col 3  light on/off           (NEC 0x1FE807F)
//   every other key (incl. Row 1, Col 4): shows "not assigned yet" on the OLED
//
// The remotes are one-way toggles, so on/off states on screen are what we ASSUME the
// appliance is doing after our last command. If an appliance gets out of step, press its key once.
//
// Wiring: matrix rows GPIO 7 (Row 1) / 6 (Row 2) driven low, columns GPIO 1, 2, 8, 9 read with pull-ups.
//         red key GPIO 13, battery divider GPIO 3, IR driver GPIO 5, OLED SDA 43 / SCL 44.
//         Optional charge wire: TP4056 CHRG pad -> 10k resistor -> GPIO 4 (see kChargeWired).
#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>
#include <ir_Samsung.h>

// ---- pins ------------------------------------------------------------------
const int kRows = 2, kCols = 4;
const int rowPins[kRows] = {7, 6};
const int colPins[kCols] = {1, 2, 8, 9};
const int kRedKey = 13;
const int kBatPin = 3;
const uint16_t kIrLedPin = 5;
const int kChargePin = 4;
const bool kChargeWired = false;      // set true after wiring TP4056 CHRG -> 10k -> GPIO 4

// ---- IR codes --------------------------------------------------------------
const uint32_t kFanPower = 0xCF8976, kLightPower = 0x1FE807F;
IRsend irsend(kIrLedPin);
IRSamsungAc ac(kIrLedPin);
bool fanOn = false, acOn = false, lightOn = false;

// ---- battery ---------------------------------------------------------------
const float kDividerRatio = 2.0f, kCal = 1.00f, kNoBatteryV = 2.5f;
struct Pt { float v; int pct; };
const Pt kCurve[] = {{4.20f,100},{4.11,90},{4.02,80},{3.95,70},{3.87,60},{3.84,50},
                     {3.80,40},{3.77,30},{3.73,20},{3.69,10},{3.61,5},{3.50,0}};
const int kCurveN = sizeof(kCurve) / sizeof(kCurve[0]);
float gVolts = 0; int gPct = 0; bool gCharging = false;

int percentFromVolts(float v) {
  if (v >= kCurve[0].v) return 100;
  if (v <= kCurve[kCurveN - 1].v) return 0;
  for (int i = 0; i < kCurveN - 1; i++)
    if (v <= kCurve[i].v && v > kCurve[i + 1].v) {
      float t = (v - kCurve[i + 1].v) / (kCurve[i].v - kCurve[i + 1].v);
      return (int)(kCurve[i + 1].pct + t * (kCurve[i].pct - kCurve[i + 1].pct) + 0.5f);
    }
  return 0;
}
float readBatteryVolts() {
  uint32_t sum = 0;
  for (int i = 0; i < 32; i++) { sum += analogReadMilliVolts(kBatPin); delayMicroseconds(200); }
  return (sum / 32.0f) / 1000.0f * kDividerRatio * kCal;
}

// ---- OLED ------------------------------------------------------------------
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE);
bool haveOled = false;
char bannerTitle[20] = "", bannerSub[28] = "";
uint32_t bannerUntil = 0;

void showBanner(const char* t, const char* s) {
  snprintf(bannerTitle, sizeof bannerTitle, "%s", t);
  snprintf(bannerSub, sizeof bannerSub, "%s", s);
  bannerUntil = millis() + 1500;
}

void draw() {
  if (!haveOled) return;
  oled.clearBuffer();
  char buf[32];
  if ((int32_t)(bannerUntil - millis()) > 0) {
    oled.drawBox(0, 0, 128, 64);
    oled.setDrawColor(0);
    oled.setFont(u8g2_font_10x20_tf);
    oled.drawStr((128 - (int)strlen(bannerTitle) * 10) / 2, 30, bannerTitle);
    oled.setFont(u8g2_font_6x10_tf);
    oled.drawStr((128 - (int)strlen(bannerSub) * 6) / 2, 50, bannerSub);
    oled.setDrawColor(1);
    oled.sendBuffer();
    return;
  }
  // battery line
  oled.setFont(u8g2_font_6x10_tf);
  if (gVolts < kNoBatteryV) snprintf(buf, sizeof buf, "USB / no battery");
  else snprintf(buf, sizeof buf, "%.2fV %d%%%s", gVolts, gPct, gCharging ? " CHG" : "");
  oled.drawStr(0, 9, buf);
  if (gVolts >= kNoBatteryV) {
    oled.drawFrame(92, 1, 32, 9);
    oled.drawBox(124, 3, 3, 5);
    int fill = (28 * gPct) / 100;
    if (gCharging && ((millis() / 500) & 1)) fill = 28;      // pulse while charging
    oled.drawBox(94, 3, fill, 5);
  }
  // appliance status
  snprintf(buf, sizeof buf, "Fan   %s", !fanOn ? "off" : "on");
  oled.drawStr(0, 24, buf);
  snprintf(buf, sizeof buf, "AC    %s", acOn ? "on  27C cool" : "off");
  oled.drawStr(0, 36, buf);
  snprintf(buf, sizeof buf, "Light %s", lightOn ? "on" : "off");
  oled.drawStr(0, 48, buf);
  oled.setFont(u8g2_font_5x7_tf);
  oled.drawStr(0, 62, "1 fan   2 AC   3 light");
  oled.sendBuffer();
}

bool probe(int sda, int scl) {
  Wire.end(); Wire.begin(sda, scl);
  Wire.beginTransmission(0x3C);
  return Wire.endTransmission() == 0;
}

// ---- actions ---------------------------------------------------------------
void doFan() {
  irsend.sendNEC(kFanPower, 32);
  fanOn = !fanOn;
  showBanner(fanOn ? "FAN ON" : "FAN OFF", "power command sent");
  Serial.println("SENT fan power");
}
void doAc() {
  if (!acOn) {
    ac.setPower(true); ac.setMode(kSamsungAcCool); ac.setTemp(27); ac.setFan(kSamsungAcFanAuto);
    ac.setSwing(false); ac.setSwingH(false); ac.send(); acOn = true;
    showBanner("AC ON", "cool 27C fan auto");
  } else {
    ac.setSwing(false); ac.setPower(false); ac.send(); acOn = false;
    showBanner("AC OFF", "power command sent");
  }
  Serial.printf("SENT AC %s\n", acOn ? "on" : "off");
}
void doLight() {
  irsend.sendNEC(kLightPower, 32);
  lightOn = !lightOn;
  showBanner(lightOn ? "LIGHT ON" : "LIGHT OFF", "power command sent");
  Serial.println("SENT light power");
}
const int kAppliances = 3;
void (*const kRow1Action[kAppliances])() = {doFan, doAc, doLight};

// ---- keys ------------------------------------------------------------------
const int kKeys = kRows * kCols + 1;          // 8 matrix keys + red key
bool rawK[kKeys], heldK[kKeys];
uint8_t stableK[kKeys];
uint32_t lockUntil = 0;

void scanRaw() {
  for (int r = 0; r < kRows; r++) {
    pinMode(rowPins[r], OUTPUT); digitalWrite(rowPins[r], LOW);
    delayMicroseconds(60);
    for (int c = 0; c < kCols; c++) rawK[r * kCols + c] = (digitalRead(colPins[c]) == LOW);
    pinMode(rowPins[r], INPUT);
  }
  rawK[kRows * kCols] = (digitalRead(kRedKey) == LOW);
}

void onPress(int i) {
  if ((int32_t)(millis() - lockUntil) < 0) return;
  if (i < kAppliances) {                 // Row 1: keys 1..3
    kRow1Action[i]();
    lockUntil = millis() + 400;
  } else if (i < kRows * kCols) {
    char t[20], s[28];
    snprintf(t, sizeof t, "KEY R%dC%d", (i / kCols) + 1, (i % kCols) + 1);
    snprintf(s, sizeof s, "not assigned yet");
    showBanner(t, s);
  } else {
    showBanner("RED KEY", "not assigned yet");
  }
  draw();
}

void updateKeys() {
  scanRaw();
  for (int i = 0; i < kKeys; i++) {
    if (rawK[i] == heldK[i]) { stableK[i] = 0; continue; }
    if (++stableK[i] < 4) continue;
    stableK[i] = 0; heldK[i] = rawK[i];
    if (heldK[i]) onPress(i);
  }
}

// ---- main ------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  delay(300);
  for (int r = 0; r < kRows; r++) pinMode(rowPins[r], INPUT);
  for (int c = 0; c < kCols; c++) pinMode(colPins[c], INPUT_PULLUP);
  pinMode(kRedKey, INPUT_PULLUP);
  if (kChargeWired) pinMode(kChargePin, INPUT_PULLUP);
  analogReadResolution(12);
  analogSetPinAttenuation(kBatPin, ADC_11db);
  irsend.begin(); ac.begin();
  pinMode(kIrLedPin, OUTPUT); digitalWrite(kIrLedPin, LOW);

  haveOled = probe(43, 44) || probe(44, 43);
  if (haveOled) { oled.setBusClock(400000); oled.begin(); }
  Serial.printf("desk controller ready. OLED %s\n", haveOled ? "found" : "NOT found");
  gVolts = readBatteryVolts(); gPct = percentFromVolts(gVolts);
  draw();
}

void loop() {
  static uint32_t lastBat = 0, lastDraw = 0;
  updateKeys();
  if (millis() - lastBat > 500) {
    lastBat = millis();
    float v = readBatteryVolts();
    gVolts = (gVolts == 0) ? v : gVolts * 0.7f + v * 0.3f;
    gPct = percentFromVolts(gVolts);
    gCharging = kChargeWired && digitalRead(kChargePin) == LOW;   // TP4056 CHRG is pulled low while charging
  }
  if (millis() - lastDraw > 200) { lastDraw = millis(); draw(); }
  delay(3);
}
