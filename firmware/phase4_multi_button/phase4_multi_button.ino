// Phase 4, step 3: several tactile switches, each wired GPIO -> switch -> GND (internal pull-ups).
// Each button has a pin and an action in the table below. Add a button = add one line.
// IR LED driver on GPIO5. Codes captured in docs/ir-captures.md.
#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>
#include <ir_Samsung.h>

const uint16_t kIrLedPin = 5;
const uint32_t kDebounceMs = 25;
IRsend irsend(kIrLedPin);
IRSamsungAc ac(kIrLedPin);   // Samsung AC: sends the full state (power, mode, temp, fan, swing)
bool acIsOn = false;         // what we last sent. Assumes the AC is OFF when the board starts.
const uint8_t kAcTemp = 27;  // fixed target temperature

// ---- device codes (NEC, 32-bit) ----
const uint32_t kFanPower = 0xCF8976;
const uint32_t kFanSpeed[5] = {0xCFD12E, 0xCF09F6, 0xCF51AE, 0xCFC936, 0xCF11EE};  // speeds 1..5
const uint32_t kLightPower = 0x1FE807F;
int fanSpeedIndex = 1;  // 0..4 = speed 1..5. Assumes the fan starts at speed 2; adjust if needed.

void sendNec(uint32_t data, const char* label) {
  irsend.sendNEC(data, 32);
  Serial.printf("sent: %s (0x%lX)\n", label, (unsigned long)data);
}

// ---- actions ----
void fanPower()     { sendNec(kFanPower, "fan On/Off"); }
void lightPower()   { sendNec(kLightPower, "light On/Off"); }
void acToggle() {
  acIsOn = !acIsOn;
  ac.setPower(acIsOn);
  ac.setMode(kSamsungAcCool);
  ac.setTemp(kAcTemp);
  ac.setFan(kSamsungAcFanAuto);
  ac.setSwing(false);
  ac.setSwingH(false);
  ac.send();                    // the library sends the longer "extended" message when power changes
  Serial.printf("sent AC: %s\n", ac.toString().c_str());
}
void fanSpeedUp() {
  if (fanSpeedIndex < 4) fanSpeedIndex++;
  char label[24]; snprintf(label, sizeof label, "fan speed %d", fanSpeedIndex + 1);
  sendNec(kFanSpeed[fanSpeedIndex], label);
}
void fanSpeedDown() {
  if (fanSpeedIndex > 0) fanSpeedIndex--;
  char label[24]; snprintf(label, sizeof label, "fan speed %d", fanSpeedIndex + 1);
  sendNec(kFanSpeed[fanSpeedIndex], label);
}

// ---- button table ----
struct Button {
  int pin;
  void (*onPress)();
  const char* name;
  bool stable;       // HIGH = released, LOW = pressed
  bool last;
  uint32_t changedAt;
};
Button buttons[] = {
  {6, fanPower,     "fan On/Off",     HIGH, HIGH, 0},
  {7, fanSpeedUp,   "fan speed up",   HIGH, HIGH, 0},
  {8, fanSpeedDown, "fan speed down", HIGH, HIGH, 0},
  {9, acToggle,     "AC On/Off 27C",  HIGH, HIGH, 0},
};
const int kNumButtons = sizeof(buttons) / sizeof(buttons[0]);

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);   // never block waiting for a USB host
  for (int i = 0; i < kNumButtons; i++) pinMode(buttons[i].pin, INPUT_PULLUP);
  irsend.begin();
  ac.begin();
  delay(1500);
  Serial.println("multi-button controller ready");
  for (int i = 0; i < kNumButtons; i++) Serial.printf("  GPIO%d -> %s\n", buttons[i].pin, buttons[i].name);
}

void loop() {
  for (int i = 0; i < kNumButtons; i++) {
    Button& b = buttons[i];
    bool reading = digitalRead(b.pin);
    if (reading != b.last) { b.changedAt = millis(); b.last = reading; }
    if ((millis() - b.changedAt) > kDebounceMs && reading != b.stable) {
      b.stable = reading;
      if (b.stable == LOW) { Serial.printf("PRESSED: %s\n", b.name); b.onPress(); }
    }
  }
}
