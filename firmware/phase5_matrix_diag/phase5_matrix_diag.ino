// Raw matrix diagnostic. Prints only when something changes.
// Test A: all columns driven LOW, rows read with pull-up. Pressing a key should pull ITS ROW low
//         (works only if the diode stripe faces the column).
// Test B: both rows driven LOW, columns read with pull-up. Pressing a key should pull ITS COLUMN low
//         (works only if the diode is the other way round).
// Also each row/col is checked at idle: a pin stuck LOW at idle = shorted to GND.
const int rowPins[2] = {6, 7};
const int colPins[4] = {8, 9, 1, 2};
String last = "";
void setup() {
  Serial.begin(115200);
  uint32_t t = millis(); while (!Serial && millis() - t < 3000) delay(10);
  Serial.println("\nMatrix diag ready. Press keys one at a time.");
}
void loop() {
  // idle levels (everything as pull-up input)
  for (int i = 0; i < 2; i++) pinMode(rowPins[i], INPUT_PULLUP);
  for (int i = 0; i < 4; i++) pinMode(colPins[i], INPUT_PULLUP);
  delayMicroseconds(200);
  String idle = "idle rows:";
  for (int i = 0; i < 2; i++) idle += String(" ") + digitalRead(rowPins[i]);
  idle += " cols:";
  for (int i = 0; i < 4; i++) idle += String(" ") + digitalRead(colPins[i]);

  // Test A
  for (int i = 0; i < 4; i++) { pinMode(colPins[i], OUTPUT); digitalWrite(colPins[i], LOW); }
  for (int i = 0; i < 2; i++) pinMode(rowPins[i], INPUT_PULLUP);
  delayMicroseconds(200);
  String a = " | A(cols LOW) rows:";
  for (int i = 0; i < 2; i++) a += String(" ") + digitalRead(rowPins[i]);

  // Test B
  for (int i = 0; i < 4; i++) pinMode(colPins[i], INPUT_PULLUP);
  for (int i = 0; i < 2; i++) { pinMode(rowPins[i], OUTPUT); digitalWrite(rowPins[i], LOW); }
  delayMicroseconds(200);
  String b = " | B(rows LOW) cols:";
  for (int i = 0; i < 4; i++) b += String(" ") + digitalRead(colPins[i]);

  String s = idle + a + b;
  if (s != last) { Serial.println(s); last = s; }
  delay(20);
}
