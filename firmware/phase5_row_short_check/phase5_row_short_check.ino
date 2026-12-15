// Row-short check. KEEP HANDS OFF THE KEYS. Prints once a second.
// Drive one row LOW, everything else pull-up input, and report what follows it.
//  - "other row" going LOW  => the two row wires are joined
//  - a column going LOW     => that column is connected to the driven row with no key pressed
//                              (shorted diode / key / wire)
const int rowPins[2] = {6, 7};
const int colPins[4] = {8, 9, 1, 2};
void setup() {
  Serial.begin(115200);
  uint32_t t = millis(); while (!Serial && millis() - t < 3000) delay(10);
  Serial.println("\nRow-short check - hands off the keys");
}
void loop() {
  for (int d = 0; d < 2; d++) {
    for (int i = 0; i < 2; i++) pinMode(rowPins[i], INPUT_PULLUP);
    for (int i = 0; i < 4; i++) pinMode(colPins[i], INPUT_PULLUP);
    pinMode(rowPins[d], OUTPUT); digitalWrite(rowPins[d], LOW);
    delay(5);
    Serial.printf("drive row GPIO %d LOW -> other row:%d  cols(8,9,1,2):", rowPins[d], digitalRead(rowPins[1 - d]));
    for (int i = 0; i < 4; i++) Serial.printf(" %d", digitalRead(colPins[i]));
    Serial.println("   (1 = high = good, 0 = follows the row)");
  }
  for (int i = 0; i < 2; i++) pinMode(rowPins[i], INPUT_PULLUP);
  Serial.println();
  delay(1000);
}
