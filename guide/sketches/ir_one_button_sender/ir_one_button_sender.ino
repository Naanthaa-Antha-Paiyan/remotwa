#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRsend.h>

const int kButtonPin = 6;                  // button between GPIO 6 and GND
const uint16_t kIrLedPin = 5;              // GPIO 5 drives the transistor
const uint32_t kMyCode = 0xCF8976;         // <-- paste YOUR code here (from the receiver step)

IRsend irsend(kIrLedPin);

void setup() {
  pinMode(kButtonPin, INPUT_PULLUP);       // button pressed = LOW
  irsend.begin();
}

void loop() {
  if (digitalRead(kButtonPin) == LOW) {    // button pressed
    irsend.sendNEC(kMyCode, 32);           // send the code (NEC protocol, 32 bits)
    delay(400);                            // wait so one press = one send
  }
}
