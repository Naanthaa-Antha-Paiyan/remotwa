// Diagnostic: find which GPIO the TSOP OUT wire is really on.
// All pins 1-13 are set as inputs with an internal pull-DOWN (so unconnected pins read 0).
// A powered TSOP idles HIGH, so its pin should read 1.
const int pins[] = {1,2,3,4,5,6,7,8,9,10,11,12,13};
void setup() {
  Serial.begin(115200);
  delay(1500);
  for (int p : pins) pinMode(p, INPUT_PULLDOWN);
  Serial.println("pin scan ready");
}
void loop() {
  Serial.print("HIGH pins:");
  bool any = false;
  for (int p : pins) if (digitalRead(p)) { Serial.printf(" %d", p); any = true; }
  if (!any) Serial.print(" none");
  Serial.println();
  delay(1000);
}
