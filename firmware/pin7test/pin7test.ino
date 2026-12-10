// Pin 7 test: toggles GPIO 7 between HIGH and LOW every 5 seconds.
// Nothing else runs, so this shows whether the board can drive the pin at all.
// Measure EXT1 pin 7 (or the MOSFET driver's In pin) to GND with a multimeter:
//   HIGH should read about 3.3 V, LOW about 0 V.
// The motor will also switch on and off every 5 seconds if its driver is wired.
#define PUMP_PIN 21

void setup() {
  Serial.begin(115200);
  delay(2000);
  pinMode(PUMP_PIN, OUTPUT);
  Serial.println("Pin 7 test started");
}

void loop() {
  digitalWrite(PUMP_PIN, HIGH);
  Serial.println("GPIO 7 HIGH (expect ~3.3 V)");
  delay(5000);

  digitalWrite(PUMP_PIN, LOW);
  Serial.println("GPIO 7 LOW (expect ~0 V)");
  delay(5000);
}
