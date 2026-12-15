// Diagnostic: watch GPIO 6..13 (internal pull-ups) and print every change. Idle = HIGH, grounded = LOW.
const int pins[] = {6, 7, 8, 9, 10, 11, 12, 13};
const int N = sizeof(pins) / sizeof(pins[0]);
int last[N];
void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  for (int i = 0; i < N; i++) { pinMode(pins[i], INPUT_PULLUP); last[i] = digitalRead(pins[i]); }
  delay(1500);
  Serial.println("pin watch ready (GPIO 6-13). Idle should be HIGH.");
  for (int i = 0; i < N; i++) Serial.printf("GPIO%d = %s\n", pins[i], last[i] ? "HIGH" : "LOW");
}
void loop() {
  for (int i = 0; i < N; i++) {
    int v = digitalRead(pins[i]);
    if (v != last[i]) { delay(10); if (digitalRead(pins[i]) == v) { last[i] = v; Serial.printf("GPIO%d -> %s\n", pins[i], v ? "HIGH" : "LOW"); } }
  }
}
